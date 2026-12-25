# Cấu hình đăng nhập Google

Chỉ chủ ứng dụng làm, một lần. Chưa làm thì MafiKO vẫn chạy bình thường không cần đăng nhập.

**Không bao giờ** đưa *Client secret* của Google hay *secret key* của Supabase vào repo, chat hoặc ảnh chụp.

## 1. Google Cloud
1. Mở <https://console.cloud.google.com/auth/clients>, chọn hoặc tạo project.
2. Nếu được hỏi, điền tên ứng dụng và email. Mục **Audience** chọn *External*, rồi thêm email của những người sẽ thử vào *Test users*.
3. **Create client** → loại **Web application**.
4. Mục **Authorized redirect URIs**, thêm đúng dòng này:

       https://kjozktagtbuihizvpell.supabase.co/auth/v1/callback

5. Bấm **Create**, giữ lại *Client ID* và *Client secret* cho bước 2.

## 2. Supabase
1. Mở <https://supabase.com/dashboard/project/kjozktagtbuihizvpell/auth/providers>, bật **Google**, dán *Client ID* và *Client secret*, lưu.
2. Mở <https://supabase.com/dashboard/project/kjozktagtbuihizvpell/auth/url-configuration>, thêm vào **Redirect URLs**:

       http://127.0.0.1:8000/welcome.html
       http://127.0.0.1:8000/welcome.html\?state=*

3. Mở **Project Settings → API Keys**, sao chép khóa bắt đầu bằng `sb_publishable_`. Khóa này được phép công khai.

## 3. MafiKO
1. Khóa của dự án KUVKO đã có sẵn trong `cloud.config.json`. Chỉ sửa file này khi đổi khóa hoặc dùng dự án Supabase khác.
2. Chạy lại `Start-MafiKO.bat`. Dòng `Google sign-in: https://…` trong cửa sổ đen là đã bật.
3. Đóng hết cửa sổ MafiKO rồi mở lại.

## 4. Thử trước khi dùng thật
Dùng hai tài khoản Google và dữ liệu giả:

- Mỗi tài khoản chỉ thấy sổ của mình.
- Đăng nhập cùng tài khoản ở trình duyệt thứ hai, nhập mật khẩu mở sổ, sổ hiện đúng.
- Sửa ở một bên, bấm **Đồng bộ ngay** ở cả hai, bên kia thấy.

## 5. Dùng trên điện thoại
**App Android và iPhone** ([Module 40](MODULE-40-PHONE-APPS.md)): thêm vào **Redirect URLs** của Supabase, rồi build lại app:

    vn.kuvko.mafiko://signin
    vn.kuvko.mafiko://signin\?state=*

**Bản web trên điện thoại** cần một địa chỉ HTTPS. Làm theo mục 1 của [Module 38](MODULE-38-HOSTED-ACCEPTANCE.md) để đưa bản tĩnh lên Cloudflare miễn phí, rồi thêm vào **Redirect URLs** của Supabase:

    https://DIA-CHI-CUA-BAN/welcome.html
    https://DIA-CHI-CUA-BAN/welcome.html\?state=*

## Nếu có lỗi
- **Google báo `redirect_uri_mismatch`:** địa chỉ ở bước 1.4 chưa khớp từng ký tự.
- **Đăng nhập xong lại về trang khác:** thiếu địa chỉ ở bước 2.2.
- **Vẫn báo chưa cấu hình:** xem dòng `Google sign-in` trong cửa sổ đen, rồi đóng hết cửa sổ MafiKO và mở lại.
