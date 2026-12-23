import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
from chunk_analyzer import analyze, obfuscate_chunk, score_chunk, update_peaks  # noqa: E402


class TestChunkAnalyzer(unittest.TestCase):
    def test_underground_base_is_flagged(self):
        chunk = {
            "x": 1, "z": 0,
            "tile_entities": {"chest": 18, "hopper": 6, "barrel": 10},
            "blocks": {"stone": 7000, "deepslate_bricks": 220},
            "storage_below_y0": 14, "has_tunnel": True,
            "tags": ["underground_base"],
        }
        r = score_chunk(chunk)
        self.assertGreaterEqual(r["score"], 50)
        self.assertGreater(r["breakdown"]["storage"], 0)

    def test_natural_cave_not_flagged(self):
        r = score_chunk({"x": 0, "z": 0, "blocks": {"stone": 9000, "coal_ore": 14}})
        self.assertLess(r["score"], 50)

    def test_trial_chamber_filtered(self):
        chunk = {
            "x": -4, "z": 2,
            "tile_entities": {"chest": 4, "barrel": 3},
            "blocks": {"oak_planks": 400, "tuff_bricks": 500},
            "tags": ["trial_chamber"],
        }
        r = score_chunk(chunk)
        self.assertIn("trial_chamber", r["rejected_as"])
        self.assertLess(r["score"], 50)

    def test_shulker_variants_counted(self):
        r = score_chunk({"x": 0, "z": 0, "tile_entities": {"red_shulker_box": 2, "blue_shulker_box": 1}})
        self.assertEqual(r["breakdown"]["storage"], 54)  # 3 x 18

    def test_no_double_count_block_and_tile(self):
        # blocks.chest=5 và tile_entities.chest=5 là CÙNG 5 cái rương -> tính 5, không tính 10
        r = score_chunk({"blocks": {"chest": 5}, "tile_entities": {"chest": 5}})
        self.assertEqual(r["breakdown"]["storage"], 60)

    def test_clustering_adjacent_chunks(self):
        chunks = [
            {"x": 1, "z": 0, "tile_entities": {"chest": 10}},
            {"x": 2, "z": 0, "tile_entities": {"chest": 10}},
            {"x": 9, "z": 9, "tile_entities": {"chest": 10}},
        ]
        report = analyze(chunks, threshold=50)
        self.assertEqual(report["flagged_count"], 3)
        sizes = sorted(c["size"] for c in report["clusters"])
        self.assertEqual(sizes, [1, 2])

    def test_peak_memory_keeps_highest(self):
        peaks = {}
        update_peaks(peaks, [score_chunk({"x": 3, "z": 3, "tile_entities": {"chest": 2}})])
        update_peaks(peaks, [score_chunk({"x": 3, "z": 3, "tile_entities": {"chest": 9}})])
        update_peaks(peaks, [score_chunk({"x": 3, "z": 3, "tile_entities": {"chest": 1}})])
        self.assertEqual(peaks["3,3"]["peak_score"], 108)  # 9 chest x 12, giữ đỉnh cao nhất


    def test_obfuscation_simulation_hides_underground_base(self):
        chunk = {
            "x": 1, "z": 0,
            "tile_entities": {"chest": 18, "hopper": 6, "shulker_box": 3},
            "blocks": {"stone": 7000, "deepslate_bricks": 220},
            "entities": {"armor_stand": 4},
            "storage_below_y0": 14, "has_tunnel": True,
            "tags": ["underground_base"],
        }
        raw = score_chunk(chunk)["score"]
        sim1 = score_chunk(obfuscate_chunk(chunk, "mode1"))["score"]
        sim2 = score_chunk(obfuscate_chunk(chunk, "mode2"))["score"]
        self.assertGreaterEqual(raw, 50)          # chưa obfuscate: lộ sạch
        self.assertLess(sim1, 50)                  # mode1: storage ngầm bị giấu
        self.assertLess(sim2, 50)                  # mode2: tương tự
        self.assertEqual(chunk["tile_entities"]["chest"], 18)  # không sửa dữ liệu gốc


if __name__ == "__main__":
    unittest.main()
