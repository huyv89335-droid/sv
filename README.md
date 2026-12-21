# 👑 KingMC Bot Panel

Web treo bot Minecraft **1.21.11** cho server **KingMC** (`sgp.kingmc.vn:25565`). Bot chạy trên máy chủ (máy bạn hoặc cloud), bạn mở web bằng điện thoại/máy tính để điều khiển:

- 🔐 **Tự đăng nhập `/dn`** — KingMC dùng `/dn` thay vì `/login`; panel tự gửi kèm mật khẩu acc. Acc mới thì tự `/dk` đăng ký.
- 💬 **Khung chat in-game luôn hiển thị** — chat/nghe người chơi trong game ngay trên web.
- 💰 **Auto Sell khi đầy túi** — KingMC không có `/sellall`, chỉ có `/sell`. Bot tự nhận diện túi đồ đầy (mặc định ≥34/36 ô) rồi tự `/sell`.
- 🍗 **Tự động ăn** — đói bụng bot tự tìm đồ ăn trong túi (thịt chín, bánh mì, táo...) và ăn.
- 🎒 Túi đồ + chỉ số trực tiếp, điều khiển WASD, chống AFK, tự kết nối lại.

## 📱 Không có máy tính? Treo bot bằng điện thoại (deploy cloud)

Bot cần chạy 24/7 trên một máy chủ luôn online — điện thoại của bạn chỉ là nơi mở web điều khiển. Cách làm bằng điện thoại:

### Cách 1 — Render.com (miễn phí, dễ nhất)

1. Mở **render.com** trên điện thoại → Đăng ký/Đăng nhập bằng GitHub.
2. Bấm **New +** → **Blueprint** → chọn repo `huyv89335-droid/sv`, branch `arena/fae8b894-sv`.
3. Khi được hỏi biến môi trường `PANEL_PASSWORD`, đặt một mật khẩu bí mật (đây là mật khẩu mở panel web của bạn).
4. Bấm **Apply/Deploy** → chờ 2–3 phút, Render cấp link dạng `https://kingmc-bot-panel-xxx.onrender.com`.
5. Mở link đó, nhập mật khẩu panel, điền tên bot + mật khẩu `/dn`, bấm **▶ Kết nối bot**. Xong — treo máy bằng điện thoại.

> ⚠️ Gói free của Render tự ngủ sau ~15 phút không có lượt truy cập web. Bot sẽ tự kết nối lại khi bạn mở panel đánh thức server. Muốn chạy liên tục 24/7 không ngủ thì dùng gói trả rẻ nhất (~$7/tháng) hoặc Cách 2.

### Cách 2 — Railway.app (có credit dùng thử, không bị ngủ)

1. Mở **railway.app** → Đăng nhập bằng GitHub → **New Project** → **Deploy from GitHub repo**.
2. Chọn repo này, branch `arena/fae8b894-sv`.
3. Thêm biến môi trường `PANEL_PASSWORD` = mật khẩu panel của bạn.
4. Railway cấp domain → mở link, điền thông tin bot, bấm **Kết nối bot**.

### Chạy trên máy tính / VPS của bạn

Cần **Node.js ≥ 18**:

```bash
npm install
npm start
```

Mở `http://localhost:3000`. Treo 24/7 trên VPS bằng pm2:

```bash
npm install -g pm2
pm2 start server.js --name kingmc-bot
pm2 save && pm2 startup
```

## Cấu hình

Mọi cấu hình chỉnh trên web, lưu tại `data/config.json` (đã chặn commit qua `.gitignore`):

| Mục | Mặc định | Ghi chú |
|---|---|---|
| IP Server | `sgp.kingmc.vn` | Server Java (Bedrock PE: `hcm-1.kingmc.vn`) |
| Port | `25565` | |
| Phiên bản | `1.21.11` | |
| Đăng nhập | Offline (Crack) | Đổi Microsoft nếu dùng acc bản quyền |
| Mật khẩu `/dn` | trống | Bot tự gửi `/dn <mật khẩu>`; nhập trống khi lưu lại = giữ mật khẩu cũ |
| Lệnh đăng nhập | `/dn {password}` | Sửa nếu server đổi lệnh |
| Lệnh đăng ký | `/dk {password} {password}` | Chỉ dùng khi acc chưa đăng ký |

⚠️ Mật khẩu được lưu trong `data/config.json` trên máy chủ chạy bot — đừng commit file này. Trên Render/Railway gói free, file này bị xoá khi redeploy nên sau mỗi lần deploy lại bạn nhập lại mật khẩu `/dn` một lần trên panel.

## Auto Sell (chỉ có `/sell`)

- Bật **Auto Sell** + **tự bán khi túi đầy**. Bot kiểm tra túi đồ liên tục: đạt mức đã đặt (mặc định 34/36 ô) là tự gửi `/sell`.
- Lệnh bán mặc định `/sell`. Nếu `/sell` của server chỉ bán đồ trên tay, đổi thành `/sell {item}` — bot tự bán từng loại đồ trong túi.
- Bấm **💰 Bán ngay** để bán thủ công bất cứ lúc nào.

## Tự động ăn

- Bật **Tự động ăn**, đặt ngưỡng (mặc định đói ≤ 14/20 thì ăn — chỉnh trên web).
- Nhớ để sẵn đồ ăn trong túi đồ của bot. Bot ưu tiên: thịt chín → bánh mì/khoai/cà rốt → táo — táo vàng để dành cuối.
- Bấm **🍗 Ăn ngay** để ăn thủ công.

## Bảo mật panel

Khi deploy cloud, đặt biến môi trường `PANEL_PASSWORD` — ai mở web cũng phải nhập mật khẩu này mới điều khiển được bot. Không đặt thì panel mở tự do (chỉ an toàn khi chạy ở máy nhà/VPS riêng).

Bot chat được gửi cách nhau 400ms tự động để không bị server đá vì spam lệnh.
