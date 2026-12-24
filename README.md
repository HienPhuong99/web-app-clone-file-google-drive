# Drive Clone

Web app miễn phí (Google Apps Script) để **copy tệp/thư mục được chia sẻ trên Google Drive vào Drive của bạn**:
dán link được share → (tuỳ chọn) dán link thư mục đích → bấm **Clone**.

**Link dùng app:** <https://hienphuong99.github.io/web-app-clone-file-google-drive/> (hoặc <https://tinyurl.com/driveclone-vn>; link gốc: <https://script.google.com/macros/s/AKfycbxy4A09uQ-kycGGfKQIlbmmvGTR3Fp7QSxKsYgImAwFvDNiM3mqBUDJIunLEE6WnFXeGA/exec>)

## Khi nào nên dùng app này?
| Bạn cần | Cách đơn giản nhất |
|---|---|
| Copy **1 tệp** hoặc vài tệp lẻ | Không cần app: mở link → **⋮ / chuột phải → Tạo bản sao (Make a copy)** |
| Copy **cả thư mục** (kèm thư mục con) | **Dùng app này**. Google Drive không có nút copy thư mục |
| Copy thẳng vào **một thư mục đích** chọn sẵn | **Dùng app này** |
| Copy **nhiều link** một lần | **Dùng app này** (mỗi dòng một link) |

## Hướng dẫn sử dụng
1. Mở link ở trên, đăng nhập Google.
2. Lần đầu sẽ hiện *"Google chưa xác minh ứng dụng này"* → **Nâng cao (Advanced)** → **Đi tới Drive Clone (không an toàn)** → **Cho phép (Allow)**.
   App chạy bằng tài khoản của chính bạn và chỉ copy vào Drive của bạn.
3. Dán link tệp/thư mục được chia sẻ (mỗi dòng một link), tuỳ chọn dán link thư mục đích → bấm **Clone**.

- Hỗ trợ tệp, Google Docs/Sheets/Slides, shortcut, và **cả thư mục** (copy đệ quy, tự chạy tiếp khi vượt giới hạn 6 phút của Apps Script).
- Nhiều link cùng lúc (mỗi dòng một link).
- Kiểm tra trước khi copy: thư mục/tệp cùng tên đã có ở đích được dùng lại/bỏ qua, nên chạy lại cùng link + cùng thư mục đích sẽ chỉ copy phần còn thiếu.
- Không cần server, không cần thẻ thanh toán. Mỗi người dùng copy vào Drive của chính họ.

## Nhật ký, chạy tiếp, kiểm tra thiếu
- **Nhật ký**: mỗi lần chạy được ghi vào Google Sheet **"Drive Clone – Nhật ký"** trong Drive của bạn (tự tạo lần đầu, có link "Nhật ký" ở đầu app).
  - Trang *Lần chạy*: giờ, link, thư mục đích, trạng thái (Đang chạy / Xong / Xong, có lỗi / Dừng / Bị gián đoạn), số tệp mới, bỏ qua, lỗi, thiếu.
  - Trang *Tệp lỗi - thiếu*: từng tệp kèm **đường dẫn**, loại lỗi (tạm thời / cố định / Drive đầy / hết hạn mức) và lý do.
- **Cúp điện, tắt máy, mất mạng giữa chừng**: phần đã copy vẫn còn trong Drive (Google copy trên máy chủ, không có tệp hỏng nửa chừng). Mở lại app → mục **Lần trước chưa xong** → **Tiếp tục**; tệp đã có tự bỏ qua.
- **Dừng**: nút Dừng hiện khi đang chạy; app dừng sau lượt hiện tại (khoảng 20 giây), bấm **Tiếp tục** để copy phần còn lại.
- Thư mục đích được phép nằm trong thư mục nguồn; bản sao không bị copy lồng vào chính nó.
- **Kiểm tra thiếu**: liệt kê tệp chưa có ở thư mục đích, không copy gì.
- Tự thử lại khi Google báo bận (3 lần); dừng sớm và báo rõ khi Drive đầy hoặc chạm hạn mức trong ngày.
- Không chạy trùng: cùng link + cùng thư mục đích đang copy ở tab/máy khác thì báo và chờ (tab cũ đóng thì khoảng 2 phút sau chạy được).
- Lối tắt (shortcut) tới thư mục nằm trong thư mục nguồn: copy cả thư mục đó.
- Kiểm thử logic offline: `node test/mock_test.js`.

## Dùng trên iPhone (Phím tắt)
App tự điền link khi mở bằng `…/web-app-clone-file-google-drive/?src=<link đã mã hoá>` (hoặc `…/exec?src=…`) (thêm `&dst=<link thư mục đích>` nếu muốn); bạn chỉ cần bấm **Clone**.
Tạo một lần trong app **Phím tắt** (khoảng 2 phút):
1. **＋** → đặt tên `Drive Clone` → **ⓘ Chi tiết** → bật **Trong Bảng chia sẻ** → **Xong**.
2. Ở dòng nhận đầu vào trên cùng: chỉ chọn **URL** và **Văn bản**; mục *nếu không có đầu vào* chọn **Lấy bảng tạm**.
3. Thêm tác vụ **Lấy URL từ đầu vào** → **Mã hoá URL** (chế độ *Mã hoá*) → **URL** với nội dung
   `https://hienphuong99.github.io/web-app-clone-file-google-drive/?src=` rồi chèn biến *URL đã mã hoá* ở cuối → **Mở URL**.
   (Không dùng tinyurl vì nó bỏ mất `?src=`. Muốn mở bằng Chrome: thay `https://` bằng `googlechromes://`.)
4. Tuỳ chọn: **Chi tiết → Thêm vào Màn hình chính**, chọn ảnh [icon](assets/icon-512.png) làm biểu tượng.

Cách dùng: trong Safari bấm **Chia sẻ → Drive Clone**; trong app Google Drive bấm **Sao chép đường liên kết** rồi chạm biểu tượng Drive Clone (phím tắt tự lấy link từ bảng tạm).
Không nên dùng Safari *Thêm vào MH chính* với **Mở dưới dạng ứng dụng web** bật: chế độ đó có cookie riêng nên hay bị lỗi đăng nhập Google. Đăng nhập nhiều tài khoản Google cùng lúc có thể làm Apps Script lỗi → dùng 1 tài khoản hoặc tab riêng tư.

## Deploy (~2 phút, miễn phí)
1. Mở <https://script.google.com> → **New project**.
2. Dán nội dung [`apps-script/Code.gs`](apps-script/Code.gs) vào tệp `Code.gs` (xoá nội dung mẫu).
3. Bấm **＋ → HTML**, đặt tên `Index`, dán nội dung [`apps-script/Index.html`](apps-script/Index.html). Bấm 💾.
4. **Deploy → New deployment** → ⚙ **Web app**:
   - Execute as: **User accessing the web app** (bắt buộc)
   - Who has access: **Anyone with Google account**
   → **Deploy** → **Authorize access** → *Advanced* → *Go to … (unsafe)* → **Allow**.
5. Copy **Web app URL** – đó là link dùng app.
6. Tuỳ chọn: thay `APP` trong [`index.html`](index.html) bằng Web app URL của bạn, bật GitHub Pages cho repo để có link `github.io` tự chuyển sang app.

## Giới hạn
- Chỉ copy được khi tài khoản của bạn **xem được** link đó và chủ sở hữu **không tắt** quyền tải xuống/sao chép.
- Bản copy tính vào dung lượng Drive của bạn. Google giới hạn ~750 GB copy/ngày/tài khoản.
