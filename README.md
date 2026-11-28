# FB Auto Like — chạy theo link (Chrome extension)

<p align="center"><img src="docs/screenshot.png" width="340" alt="FB Auto Like"></p>

Dán danh sách link bài Facebook, bấm chạy: extension chạy **ngay trên tab Facebook bạn đang mở** (không mở tab mới), lần lượt chuyển tab đó sang từng link, like bài, nghỉ, rồi sang link kế tiếp.
Tuỳ chọn: bình luận do Ollama (chạy trên máy bạn) viết.

## Cài đặt
1. Giải nén, mở `chrome://extensions`, bật **Developer mode**.
2. **Load unpacked** → chọn thư mục này. (Nếu đã cài bản cũ: bấm nút tải lại ↻ trên extension.)
3. Mở **một tab facebook.com đã đăng nhập** đúng tài khoản muốn dùng.

## Dùng
Trên trang Facebook có **nút 👍 nổi** (mặc định góc dưới phải). Kéo thả đặt ở bất kỳ vị trí nào dọc theo mép khung web (thả ra tự hít vào mép gần nhất), bấm để mở/đóng bảng điều khiển; nút xoay khi đang chạy. Bấm icon extension trên thanh Chrome vẫn mở được popup như cũ.
0. Đứng ở tab Facebook đó rồi bấm icon extension. Đầu popup ghi "🟦 Sẽ chạy trên tab: …": extension tự nhận tab Facebook đang xem (không có thì lấy tab Facebook khác đang mở; không có tab nào thì báo, không tự mở tab mới).
   - Trong lúc chạy tab đó bị dùng để chuyển qua các link, nên đừng thao tác trên chính tab đó. Bạn vẫn làm việc ở tab/cửa sổ khác bình thường (nên để tab Facebook trong một cửa sổ riêng cho ổn định).
   - Đóng tab đó giữa chừng thì extension dừng. Xong hoặc bấm Dừng thì tab được đưa về trang bạn đang xem trước khi chạy (bỏ tick "Xong thì đưa tab về…" nếu không muốn).
1. Dán link vào ô (mỗi dòng 1 link; dán liền nhau cũng tách được; **tối đa 200**; link trùng tự bỏ; phần `?mibextid=…` tự cắt).
2. Chọn Like (mặc định bật), Bình luận (mặc định tắt) và **% bình luận** (VD 80: mỗi link random, chỉ ~80% số link được bình luận; bài đã có bình luận của tài khoản này thì không bình luận thêm), khoảng nghỉ giữa các link (mặc định 20–45 giây; đặt từ 0 giây, 0 = không nghỉ; để trống = dùng mặc định). Lưu ý: mỗi link vẫn mất thêm khoảng 8–12 giây để tải trang và "đọc bài" trước khi bấm Thích.
3. Bấm **▶ Chạy theo link**. Có thể đóng popup, extension vẫn chạy ở nền; mở lại popup để xem nhật ký. **⏹ Dừng** bất cứ lúc nào.

## Cache link đã like
- Mỗi link like xong (hoặc đã like sẵn) được ghi vào cache, **tách riêng theo tài khoản Facebook** đang đăng nhập (đổi tài khoản thì cache của tài khoản kia không bị dùng nhầm).
- Lần chạy sau, link có trong cache bị **bỏ qua ngay** (không mở tab, không nghỉ). Link đã like nhưng chưa bình luận cũng bị bỏ qua (không mở lại để kiểm tra bình luận).
- Link lỗi (không xem được, không thấy nút Thích…) **không** được ghi vào cache nên lần sau vẫn thử lại.
- Bỏ tick **"Bỏ qua link đã like trước đó (cache)"** để chạy lại tất cả link. Bấm **🗑 Xóa cache** để xóa toàn bộ cache (có hỏi xác nhận). Cache lưu tối đa 5000 link, cũ nhất bị bỏ trước.
- Khi chạy, extension đọc tên tài khoản ngay trên tab hiện tại (nếu trang đó không hiện tên thì chuyển tab sang trang chủ Facebook để đọc, chưa like gì), rồi mới xử lý các link.

Mỗi link extension: chuyển tab hiện tại sang link → "đọc bài" 3–7 giây → bấm Thích (bỏ qua nếu đã like) → (nếu bật) nghỉ 4–8 giây rồi bình luận → nghỉ giữa các link → link kế tiếp. Link bài đã xoá/không xem được sẽ được bỏ qua và ghi vào nhật ký.

## Bình luận bằng Ollama (chỉ khi bật ô Bình luận)
```powershell
setx OLLAMA_ORIGINS "chrome-extension://*"
ollama pull qwen3.5:9b
```
Tắt hẳn Ollama và mở lại sau khi đặt biến. Nếu Ollama chưa chạy, extension báo trong nhật ký và chỉ like (không bình luận). Mở mục **Ollama** trong popup → "tải danh sách" để kiểm tra kết nối. Prompt mặc định viết giọng sinh viên ngắn, bạn sửa được.

## Lưu ý
- Facebook hay đổi giao diện. Nếu nhật ký báo "Không tìm thấy nút Thích", gửi đoạn nhật ký đó để sửa lại `content.js`.
- Like/bình luận tự động trái điều khoản Facebook; để khoảng nghỉ dài và ít link mỗi lần.
- Extension chỉ thao tác bằng tài khoản đang đăng nhập trên Chrome. Không dùng nó để tạo tương tác giả bằng nhiều tài khoản.
