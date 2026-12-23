# sv — Anti-Xray Tester cho server Minecraft của mày

Bộ công cụ test phía **phòng thủ**: giúp chủ server/dev tự kiểm tra server của mình
(local/staging) có bị lộ dữ liệu công trình ngầm xuống client hay không — đúng thứ
mà các finder kiểu "Sus Chunk" đang lợi dụng trên những server cấu hình yếu.

> ⚠️ Chỉ dùng trên server/world mày sở hữu hoặc được phép test. Tool này không kết nối
> tới bất kỳ server nào, không gửi packet, không bypass anti-cheat/anti-xray của ai cả —
> nó chỉ chấm điểm dữ liệu JSON mày tự export từ test server của mày.

## Có gì trong repo

| Path | Mô tả |
|------|-------|
| `tools/chunk_analyzer.py` | Analyzer chấm điểm chunk (storage, độ sâu, entity, cấu trúc xây dựng, tunnel, filter false-positive), gom cụm chunk kề nhau, lưu peak-score qua nhiều lần relog |
| `sample_data/chunks.json` | Dữ liệu mẫu: hang tự nhiên, base ngầm, dungeon, trial chamber |
| `tests/test_chunk_analyzer.py` | Unit test cho analyzer |
| `docs/TEST_PLAN.md` | Checklist test anti-xray từng bước cho dev server |
| `server-config/paper-antixray-example.yml` | Mẫu cấu hình Paper anti-xray (engine-mode 2) để dán vào test server |

## Chạy thử ngay

```bash
# Dữ liệu mẫu có sẵn trong code
python3 tools/chunk_analyzer.py --demo

# Dữ liệu của mày (JSON theo format trong sample_data/chunks.json)
python3 tools/chunk_analyzer.py sample_data/chunks.json --threshold 50 --peak-file peaks.json --out report.json

# Đo hiệu quả anti-xray: mô phỏng engine-mode 1/2 của Paper trên cùng dữ liệu
# (storage/entity ngầm bị thay bằng block giả trước khi chấm điểm lại)
python3 tools/chunk_analyzer.py --demo --simulate mode1
python3 tools/chunk_analyzer.py --demo --simulate mode2

# Test
python3 -m unittest discover -s tests -v
```

## Cách analyzer chấm điểm

- **Storage (mạnh nhất)**: chest ×12, shulker ×18, barrel ×10, hopper ×9, dispenser/dropper ×6...
- **Storage sâu**: mỗi storage ở y < 0 cộng thêm, cap 30 điểm.
- **Entity người chơi đặt**: armor stand ×4, chest minecart ×8, item frame ×3...
- **Block xây dựng**: tính có cap (tối đa 25) để công trình lớn không đội điểm vô hạn.
- **Tunnel**: chỉ cộng khi đã có tín hiệu khác — tránh flag mọi cái hang.
- **Filter false-positive**: trial chamber −65, mineshaft/dungeon −25, buried treasure −40...

Chunk đạt từ `--threshold` (mặc định 50) là bị flag. Các chunk flag kề nhau được gom thành
cụm (base thật thường chiếm nhiều chunk liên tiếp). `--peak-file` lưu điểm cao nhất từng
thấy của mỗi chunk — dùng để test kiểu "relog nhiều lần xem có lần nào lộ dữ liệu không".

## Ý nghĩa kết quả cho dev

- Base ngầm mẫu của mày vẫn bị flag khi anti-xray bật → server đang gửi block thật xuống client → xem mục vá trong `docs/TEST_PLAN.md`.
- Hang/dungeon/trial chamber bị flag → filter yếu, người chơi legit sẽ bị soi nhầm (và finder của kẻ gian cũng nhiễu, nhưng đó không phải mục tiêu chính).
- Điểm trồi lên ở một lần relog nào đó → lỗ hổng lúc chunk load, cần vá trước khi lên production.
