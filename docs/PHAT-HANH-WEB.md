# Phát hành web MafiKO

Link: `https://mafiko.<tên miền con của bạn>.workers.dev`. Web chạy trên Cloudflare, không cần máy của bạn bật.

## Lần đầu
1. Đóng cửa sổ đen của `Start-MafiKO.bat` nếu đang mở.
2. Bấm đúp `Phat-hanh.bat`.
3. Trình duyệt mở trang Cloudflare: đăng nhập, so mã rồi đồng ý, trong vòng 5 phút.
4. Cửa sổ hiện link https ở cuối. Link mới có thể cần 5-15 phút mới mở được.
5. Mở [Supabase → URL Configuration](https://supabase.com/dashboard/project/kjozktagtbuihizvpell/auth/url-configuration), thêm vào **Redirect URLs** hai dòng mà cửa sổ vừa hiện. Thiếu bước này thì nút Google không quay về được web:

       https://mafiko.<tên miền con>.workers.dev/welcome.html
       https://mafiko.<tên miền con>.workers.dev/welcome.html\?state=*

## Những lần sau
1. `git pull`
2. Bấm đúp `Phat-hanh.bat`.

Người đang mở MafiKO đóng hết cửa sổ rồi mở lại để nhận bản mới.

## Cần biết
- **Trên web có:** toàn bộ sổ thu chi, MafiKO Mind, dùng khi mất mạng, đăng nhập Google và đồng bộ.
- **Chỉ có trên PC:** sổ SQLite, tài khoản mật khẩu cục bộ, AI trực tiếp.
- Người không đăng nhập có sổ riêng nằm trong trình duyệt của họ. Xóa dữ liệu trình duyệt là mất sổ, nên nhắc họ sao lưu.
- Đừng đổi `name` trong `wrangler.jsonc` sau khi đã có người dùng: link sẽ khác và sổ trong trình duyệt không đi theo.
- Supabase gói miễn phí tự tạm dừng nếu cả tuần gần như không có ai dùng. Khi đó đăng nhập và đồng bộ ngừng, sổ trên máy vẫn dùng được; vào Supabase bấm khôi phục.
- `Phat-hanh.bat --kiem-tra` dựng và kiểm tra mà không đưa gì lên mạng.
