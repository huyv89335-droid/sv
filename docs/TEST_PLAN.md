# Kế hoạch test anti-xray / chống Sus Chunk — cho dev server (bản của mày)

> Quy tắc chung: test trên **bản sao staging/local của server mày**, bằng tài khoản test.
> Không test bằng tool lạ trên server production đang có người chơi thật.

## 1. Vì sao Sus Chunk Finder hoạt động được (để mày biết mình cần chặn cái gì)

Client chỉ thấy dữ liệu server gửi xuống trong chunk packet. Finder kiểu Sus Chunk
không hack được server — nó chỉ **chấm điểm** dữ liệu client đã nhận:

1. Mật độ storage (chest, barrel, shulker, hopper...) — tín hiệu mạnh nhất.
2. Storage nằm sâu dưới lòng đất (y < 0).
3. Block đặc trưng người chơi xây (bê tông, terracotta, gạch...) — có cap.
4. Entity người chơi đặt (armor stand, item frame, minecart chứa đồ...).
5. Đường hầm + ánh sáng bất thường — tín hiệu yếu, chỉ cộng khi đã có tín hiệu khác.

Nên phía phòng thủ có 2 lớp cần test:

- **Lớp obfuscation**: server có gửi *block thật* của storage/công trình ngầm xuống client không?
  (Paper anti-xray engine-mode 1/2/3, hoặc plugin kiểu Orebfuscator.)
- **Lớp hành vi**: kể cả khi block bị obfuscate, dữ liệu phụ (tile entity list, light, entity)
  có còn lộ ra dấu hiệu không? — đây là chỗ nhiều server sơ hở nhất.

## 2. Checklist test từng bước

### Bước 0 — Dựng môi trường test
- [ ] Copy server ra staging (hoặc chạy Paper local với world test riêng).
- [ ] Áp cấu hình anti-xray mẫu trong `server-config/paper-antixray-example.yml`.
- [ ] **Restart** server (đừng `/reload` — config anti-xray không áp dụng khi reload).
- [ ] Tạo 1 tài khoản test **không có** quyền `paper.antixray.bypass`, và `use-permission: true`
      để acc dev/staff (có quyền bypass) thấy bản thật còn acc test thấy bản đã obfuscate.

### Bước 1 — Đặt các "base mẫu" trong world test
Đặt ít nhất 4 kịch bản, mỗi kịch bản cách nhau vài chunk:

| # | Kịch bản | Nội dung mẫu |
|---|----------|--------------|
| A | Base ngầm sâu | Phòng kín y ≈ -40, 15+ chest, hopper line, shulker, block gạch/deepslate bricks |
| B | Base bề mặt trong nhà | Nhà ở mặt đất, rương trong nhà — trường hợp này người chơi khác thấy được bằng mắt thường là BÌNH THƯỜNG, không tính là lộ |
| C | Cấu trúc tự nhiên | Dungeon, mineshaft, trial chamber gần đó (để đo false-positive) |
| D | Hang/terrain tự nhiên trống | Khu núi/hang không có công trình |

### Bước 2 — Đo dữ liệu client nhận được
Với mỗi kịch bản, đứng ở khoảng cách render-distance cho phép, ghi lại dữ liệu chunk
mà client test nhận (blocks/tile entities) thành JSON theo format ở
`sample_data/chunks.json`, rồi chạy:

```bash
python3 tools/chunk_analyzer.py du-lieu-test-cua-may.json --threshold 50 --peak-file peaks.json --out report.json
```

Kết quả mong muốn:

- **Kịch bản A**: điểm THẤP (dưới ngưỡng flag) khi anti-xray bật — vì storage đã bị
  thay bằng block giả. Nếu điểm vẫn cao → server đang gửi block thật xuống → cấu hình sai.
- **Kịch bản C/D**: điểm thấp → filter false-positive đang tốt, finder không báo nhầm hang tự nhiên.
- Chạy lại sau vài lần relog + `--peak-file` để kiểm tra "peak memory":
  nếu điểm trồi lên ở lần relog nào đó (chunk load lúc chưa obfuscate kịp) thì đó là lỗ hổng cần vá.

### Bước 3 — Test các đường lộ khác ngoài block
- [ ] **Tile entity**: vào chunk chứa rương ngầm bằng acc test — rương có xuất hiện trong
      danh sách tile entity client nhận không, dù block hiển thị đã là stone?
- [ ] **Entity**: armor stand/item frame/minecart đặt ngầm có bị gửi xuống khi chưa đào tới không?
- [ ] **Ánh sáng (light)**: phòng kín dưới đất có làm vùng sáng bất thường trên surface không?
- [ ] **Block update**: khi người chơi đào trúng 1 block cạnh phòng kín, server gửi thêm
      dữ liệu thật ở `update-radius` bao nhiêu? (Paper: 0/1/2 — 0 chỉ để test, đừng dùng ở production.)

### Bước 4 — So sánh trước/sau cấu hình
- [ ] Chạy lại toàn bộ Bước 2 với anti-xray tắt → ghi điểm của kịch bản A (mốc "lộ 100%").
- [ ] Bật engine-mode 1 → đo lại. Bật engine-mode 2 → đo lại.
- [ ] Chọn mode đạt điểm thấp nhất mà FPS/băng thông của người thật vẫn ổn
      (mode 2/3 trộn nhiều quặng giả hơn nên nặng hơn mode 1).

## 3. Nếu test ra điểm kịch bản A vẫn cao — vá theo thứ tự

1. Kiểm tra `enabled: true`, `max-block-height` đủ cao cho vùng base của người chơi
   (mặc định 64 tính từ đáy world — base ở trên y=64 sẽ không được obfuscate).
2. Mode 1 chỉ giấu block bị bọc kín hoàn toàn bởi block đặc; quặng/block hở ra hang thì không giấu được.
3. Mode 2/3: đưa `chest` vào `replacement-blocks` (tile entity không đặt vào `hidden-blocks` ở mode 2 được).
4. Kiểm tra acc test có vô tình dính quyền bypass không (`paper.antixray.bypass` / OP) —
   lỗi kinh điển làm dev tưởng anti-xray hỏng.
5. Vẫn còn lộ tile entity/entity → cân nhắc plugin obfuscation chuyên sâu hơn
   (vd Orebfuscator) với proximity-hide cho block/entity ngầm.
