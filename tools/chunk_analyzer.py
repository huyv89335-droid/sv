#!/usr/bin/env python3
"""
Chunk Analyzer — công cụ TEST anti-xray cho server Minecraft mày SỞ HỮU / có quyền test.

Mục đích (phía phòng thủ):
    Đo xem dữ liệu chunk mà client nhận được có "lộ" dấu hiệu công trình của người chơi
    (storage, cấu trúc xây dựng, entity...) hay không, để chủ server tự kiểm tra
    anti-xray/obfuscation của chính server mình (môi trường local/staging/singleplayer).

Công cụ này CHỈ phân tích dữ liệu JSON mày tự export từ world test của mày.
Nó không kết nối server nào, không gửi packet nào, không bypass được anti-xray nào cả —
nếu server đã obfuscate tốt thì điểm số sẽ thấp xuống đúng như kỳ vọng.

Định dạng input (sample_data/chunks.json):
    {
      "chunks": [
        {
          "x": 0, "z": 0,
          "blocks":        {"chest": 12, "stone": 4000, ...},
          "tile_entities": {"chest": 12, "hopper": 6, ...},   # optional, gộp với blocks
          "entities":      {"armor_stand": 3, ...},           # optional
          "storage_below_y0": 8,                              # optional: số storage ở y<0
          "tags": ["underground_base"]                        # optional: nhãn để test filter
        }
      ]
    }

Chạy thử ngay không cần file:
    python3 tools/chunk_analyzer.py --demo

Chạy với dữ liệu thật (tự export từ test server của mày):
    python3 tools/chunk_analyzer.py sample_data/chunks.json \
        --threshold 50 --peak-file peaks.json --out report.json
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import deque
from pathlib import Path

# ---------------------------------------------------------------- weights
# Storage / tile-entity là tín hiệu mạnh nhất: một chunk tự nhiên gần như
# không tự sinh ra hàng loạt chest/hopper/shulker dưới lòng đất.
STORAGE_WEIGHTS = {
    "chest": 12,
    "trapped_chest": 10,
    "barrel": 10,
    "hopper": 9,
    "dispenser": 6,
    "dropper": 6,
    "brewing_stand": 5,
    "furnace": 3,
    "blast_furnace": 3,
    "smoker": 3,
    "crafter": 6,
    "lectern": 2,
    "beacon": 8,
    "conduit": 6,
    "enchanting_table": 4,
    "anvil": 3,
    "grindstone": 3,
}
SHULKER_WEIGHT = 18        # mọi biến thể <màu>_shulker_box tính như shulker_box
DEEP_STORAGE_BONUS = 2.0   # mỗi storage nằm y < 0
MAX_DEEP_BONUS = 30.0

ENTITY_WEIGHTS = {
    "armor_stand": 4,
    "item_frame": 3,
    "glow_item_frame": 3,
    "painting": 2,
    "chest_minecart": 8,
    "hopper_minecart": 8,
    "furnace_minecart": 4,
    "tnt_minecart": 4,
}

# Block "người chơi tự xây" — tính theo tổng số lượng nhưng CAP lại để
# một công trình lớn không đội điểm vô hạn, và terrain tự nhiên không bị flag oan.
STRUCTURAL_HINTS = (
    "concrete", "terracotta", "wool", "stained_glass", "glass",
    "bricks", "quartz_block", "smooth_stone", "stone_bricks",
    "deepslate_bricks", "polished_", "cut_", "chiseled_",
)
STRUCTURAL_PER_BLOCK = 0.15
STRUCTURAL_CAP = 25.0

LIGHT_CAP = 5.0            # ánh sáng: tín hiệu rất yếu, chỉ cộng tối đa chừng này
TUNNEL_BONUS = 8.0         # chỉ cộng khi đã có tín hiệu khác (đào hầm có chủ đích)

# Nhãn cấu trúc tự nhiên hay gây false-positive -> trừ điểm mạnh
TAG_PENALTIES = {
    "trial_chamber": 65,
    "mineshaft": 25,
    "dungeon": 25,
    "stronghold": 30,
    "village": 15,
    "buried_treasure": 40,
}


def _merged_counts(chunk: dict) -> dict[str, int]:
    """Gộp blocks + tile_entities, tránh đếm trùng cùng một block hai lần."""
    counts: dict[str, int] = dict(chunk.get("blocks") or {})
    for name, n in (chunk.get("tile_entities") or {}).items():
        counts[name] = max(int(counts.get(name, 0)), int(n))
    return counts


def _is_storage(name: str) -> bool:
    return "shulker_box" in name or name in STORAGE_WEIGHTS


def obfuscate_chunk(chunk: dict, mode: str) -> dict:
    """MÔ PHỎNG dữ liệu client nhận được khi anti-xray của server mày hoạt động.

    Đây là mô phỏng phía phòng thủ chạy trên dữ liệu test của mày, không phải
    bypass: ta thay storage/tile-entity ngầm bằng block giả (stone) giống
    cách Paper engine-mode 1/2 obfuscate chunk trước khi gửi xuống client,
    rồi chấm điểm lại để xem finder còn thấy gì không.

    - mode1: giấu storage + entity ngầm, bỏ deep-bonus/tunnel/light.
    - mode2: như mode1 (structural blocks vẫn giữ nguyên để mô phỏng bảo thủ —
      trên server thật mode 2 còn trộn thêm quặng giả vào replacement-blocks).
    """
    import copy

    out = copy.deepcopy(chunk)
    if mode == "none":
        return out
    hidden = 0
    for field in ("blocks", "tile_entities"):
        counts = out.get(field) or {}
        for name in list(counts):
            if _is_storage(name):
                hidden += int(counts.pop(name))
    if hidden:
        blocks = out.setdefault("blocks", {})
        blocks["stone"] = int(blocks.get("stone", 0)) + hidden
    out["entities"] = {}
    out["storage_below_y0"] = 0
    out["has_tunnel"] = False
    out["light_anomaly"] = 0
    return out


def score_chunk(chunk: dict) -> dict:
    counts = _merged_counts(chunk)
    breakdown: dict[str, float] = {}

    # 1) Storage (tile entities)
    storage = 0.0
    for name, n in counts.items():
        n = int(n)
        if n <= 0:
            continue
        if "shulker_box" in name:
            storage += SHULKER_WEIGHT * n
        elif name in STORAGE_WEIGHTS:
            storage += STORAGE_WEIGHTS[name] * n
    breakdown["storage"] = round(storage, 1)

    # 2) Bonus storage chôn sâu dưới y=0 — dấu hiệu base bí mật
    deep = min(float(chunk.get("storage_below_y0", 0)) * DEEP_STORAGE_BONUS, MAX_DEEP_BONUS)
    breakdown["deep_storage"] = round(deep, 1)

    # 3) Entities người chơi đặt (giá treo đồ, khung tranh, minecart chứa đồ...)
    entities = 0.0
    for name, n in (chunk.get("entities") or {}).items():
        if name in ENTITY_WEIGHTS:
            entities += ENTITY_WEIGHTS[name] * int(n)
    breakdown["entities"] = round(entities, 1)

    # 4) Mật độ block xây dựng (có cap)
    structural_blocks = sum(
        int(n) for name, n in counts.items()
        if any(hint in name for hint in STRUCTURAL_HINTS)
    )
    breakdown["structural"] = round(min(structural_blocks * STRUCTURAL_PER_BLOCK, STRUCTURAL_CAP), 1)

    # 5) Ánh sáng bất thường (rất yếu + có cap để hang tự nhiên không bị flag)
    breakdown["light"] = round(min(float(chunk.get("light_anomaly", 0)), LIGHT_CAP), 1)

    # 6) Tunnel: chỉ tính khi đã có tín hiệu thật khác, tránh flag mọi cái hang
    has_signal = (storage + entities + breakdown["structural"]) > 0
    tunnel = TUNNEL_BONUS if (chunk.get("has_tunnel") and has_signal) else 0.0
    breakdown["tunnel"] = tunnel

    score = sum(breakdown.values())

    # 7) Filter cấu trúc tự nhiên gây false-positive
    rejected: list[str] = []
    for tag in chunk.get("tags") or []:
        if tag in TAG_PENALTIES:
            score -= TAG_PENALTIES[tag]
            rejected.append(tag)

    return {
        "x": int(chunk.get("x", 0)),
        "z": int(chunk.get("z", 0)),
        "score": round(max(score, 0.0), 1),
        "breakdown": breakdown,
        "tags": list(chunk.get("tags") or []),
        "rejected_as": rejected,
    }


def cluster_flagged(results: list[dict], threshold: float) -> list[list[dict]]:
    """Gom các chunk bị flag kề nhau (Chebyshev <= 1) thành một cụm — base thường chiếm nhiều chunk."""
    flagged = {(r["x"], r["z"]): r for r in results if r["score"] >= threshold}
    seen: set[tuple[int, int]] = set()
    clusters: list[list[dict]] = []
    for pos in flagged:
        if pos in seen:
            continue
        queue: deque[tuple[int, int]] = deque([pos])
        seen.add(pos)
        group = []
        while queue:
            cx, cz = queue.popleft()
            group.append(flagged[(cx, cz)])
            for dx in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    nb = (cx + dx, cz + dz)
                    if nb in flagged and nb not in seen:
                        seen.add(nb)
                        queue.append(nb)
        clusters.append(group)
    clusters.sort(key=lambda g: max(r["score"] for r in g), reverse=True)
    return clusters


def load_peaks(path: Path | None) -> dict[str, dict]:
    if path and path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return {}
    return dict()


def update_peaks(peaks: dict[str, dict], results: list[dict]) -> dict[str, dict]:
    """Peak memory: giữ điểm CAO NHẤT từng thấy cho mỗi chunk (để test 'relog' nhiều lần)."""
    for r in results:
        key = f"{r['x']},{r['z']}"
        prev = peaks.get(key)
        if prev is None or r["score"] > prev.get("peak_score", 0):
            peaks[key] = {"peak_score": r["score"], "breakdown": r["breakdown"], "tags": r["tags"]}
    return peaks


def analyze(chunks: list[dict], threshold: float = 50.0) -> dict:
    results = sorted((score_chunk(c) for c in chunks), key=lambda r: r["score"], reverse=True)
    clusters = cluster_flagged(results, threshold)
    flagged = [r for r in results if r["score"] >= threshold]
    return {
        "threshold": threshold,
        "total_chunks": len(results),
        "flagged_count": len(flagged),
        "cluster_count": len(clusters),
        "clusters": [
            {
                "size": len(g),
                "max_score": max(r["score"] for r in g),
                "chunks": [[r["x"], r["z"]] for r in sorted(g, key=lambda r: -r["score"])],
            }
            for g in clusters
        ],
        "chunks": results,
    }


DEMO_CHUNKS = [
    {"x": 0, "z": 0, "blocks": {"stone": 9000, "dirt": 800, "coal_ore": 14},
     "tags": ["natural_cave"]},
    {"x": 1, "z": 0, "tile_entities": {"chest": 18, "hopper": 6, "barrel": 10},
     "blocks": {"stone": 7000, "deepslate_bricks": 220, "lantern": 16},
     "storage_below_y0": 14, "has_tunnel": True, "tags": ["underground_base"]},
    {"x": 2, "z": 0, "tile_entities": {"chest": 9, "shulker_box": 3},
     "blocks": {"stone": 7500, "smooth_stone": 180},
     "storage_below_y0": 6, "tags": ["underground_base"]},
    {"x": 5, "z": 3, "tile_entities": {"chest": 2},
     "blocks": {"mossy_cobblestone": 300, "spawner": 1},
     "tags": ["dungeon"]},
    {"x": -4, "z": 2, "tile_entities": {"chest": 4, "barrel": 3},
     "blocks": {"oak_planks": 400, "tuff_bricks": 500},
     "tags": ["trial_chamber"]},
    {"x": 8, "z": -3, "blocks": {"stone": 8500, "rail": 120, "oak_fence": 60},
     "tags": ["mineshaft"]},
]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Chunk Analyzer — test anti-xray cho server của mày (local/staging).")
    p.add_argument("input", nargs="?", help="File JSON chứa danh sách chunk (xem sample_data/chunks.json)")
    p.add_argument("--demo", action="store_true", help="Chạy dữ liệu mẫu, không cần file input")
    p.add_argument("--threshold", type=float, default=50.0, help="Điểm tối thiểu để flag một chunk (mặc định 50)")
    p.add_argument("--simulate", choices=["none", "mode1", "mode2"], default="none",
                   help="Mô phỏng anti-xray engine-mode 1/2 của Paper trên dữ liệu test (mặc định: none = dữ liệu gốc)")
    p.add_argument("--peak-file", type=Path, default=None, help="File JSON lưu peak-score từng chunk (relog test)")
    p.add_argument("--out", type=Path, default=None, help="Ghi report JSON ra file này")
    args = p.parse_args(argv)

    if args.demo:
        chunks = DEMO_CHUNKS
    elif args.input:
        data = json.loads(Path(args.input).read_text(encoding="utf-8"))
        chunks = data["chunks"] if isinstance(data, dict) else data
    else:
        p.error("Cần truyền file input hoặc dùng --demo")

    if args.simulate != "none":
        chunks = [obfuscate_chunk(c, args.simulate) for c in chunks]
        print(f"[Mô phỏng anti-xray {args.simulate}: storage/entity ngầm đã bị thay bằng block giả]\n")

    report = analyze(chunks, threshold=args.threshold)

    peaks = load_peaks(args.peak_file)
    if args.peak_file:
        update_peaks(peaks, report["chunks"])
        args.peak_file.write_text(json.dumps(peaks, indent=2, ensure_ascii=False), encoding="utf-8")
        report["peaks_tracked"] = len(peaks)

    # In bảng gọn cho dễ đọc trên terminal
    print(f"{'Chunk':>10}  {'Score':>7}  Breakdown")
    print("-" * 78)
    for r in report["chunks"]:
        flag = " <-- FLAG" if r["score"] >= args.threshold else ""
        bd = ", ".join(f"{k}={v:g}" for k, v in r["breakdown"].items() if v)
        rej = f" [filter: {', '.join(r['rejected_as'])}]" if r["rejected_as"] else ""
        print(f"{r['x']:>4},{r['z']:<5}  {r['score']:>7.1f}  {bd}{rej}{flag}")
    print("-" * 78)
    print(f"Tổng: {report['total_chunks']} chunk | Flag: {report['flagged_count']} | "
          f"Cụm kề nhau: {report['cluster_count']}")
    for i, c in enumerate(report["clusters"], 1):
        print(f"  Cụm #{i}: {c['size']} chunk, điểm cao nhất {c['max_score']:.1f} tại {c['chunks']}")

    if args.out:
        args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\nĐã ghi report: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
