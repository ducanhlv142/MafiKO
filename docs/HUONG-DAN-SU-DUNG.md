# Hướng dẫn sử dụng: dashboard mới và MafiKO Mind

## Trước khi cập nhật

Xuất một bản sao mã hóa của sổ (Tài khoản → Sao lưu). Bản cập nhật này không đổi cấu trúc dữ liệu tài chính, nhưng có bản sao vẫn an toàn hơn. Nếu MafiKO báo có bản mới, đóng hết cửa sổ MafiKO rồi mở lại.

## Dashboard

- **Tổng quan** cho biết hiện trạng: tài sản ròng, thu chi, mục tiêu, ngân sách, khoản đến hạn.
- **Phân tích** cho biết xu hướng, mức ổn định và một phép tính "nếu những tháng tới giống những tháng qua".
- **Nhận thức** cho biết cảm xúc, quyết định và giá trị bạn đã ghi.

Khung **Cần bạn để ý** gồm khoản quá hạn, sắp đến hạn trong 7 ngày và ngân sách vượt mức. Khung này không ẩn được.

Bấm **Tùy chỉnh** để kéo thả, đổi vị trí hoặc ẩn từng mục. Trên biểu đồ, rê chuột, chạm, hoặc dùng phím mũi tên để đọc từng tháng.

## Ghi thu chi

- Bấm **+ Giao dịch** ở bất kỳ trang nào, con trỏ nằm sẵn ở ô số tiền.
- Số tiền gõ kiểu nào cũng được: `45000`, `45.000`, `45k`, `1tr5`, `2 triệu`. Gõ `45` thì có sẵn nút 45.000, 450.000, 4.500.000.
- Nội dung không bắt buộc. Gõ lại nội dung cũ thì danh mục tự điền theo lần ghi trước. Danh mục hay dùng nằm ngay dưới ô chọn.
- Lưu xong, ví, loại và ngày vẫn giữ nguyên để ghi tiếp. Bấm nhầm thì có **Hoàn tác**.
- Thiếu danh mục thì gõ tên vào ô tìm rồi bấm **Tạo danh mục**, không phải rời trang.
- Bấm vào một dòng trong lịch sử để sửa, đổi sang ví khác, ghi lại cho hôm nay, hoàn tiền, chia danh mục hoặc xóa.
- Lịch sử gộp theo ngày, lọc được theo ví, loại, danh mục (gồm cả danh mục con), tháng và từ khóa. Khi lọc có tổng thu, tổng chi.

## Nhập từ sao kê hoặc file Excel cũ

Mở **Tài khoản → Nhập sao kê ngân hàng, Excel hoặc CSV**, hoặc bấm **Nhập từ sao kê, Excel** ở trang Thu chi.

1. Chọn file `.xlsx`, `.csv`, hoặc copy bảng từ Excel/Google Sheets rồi dán vào. Bảng chỉ cần có cột ngày và cột số tiền.
2. Chọn ví. MafiKO tự nhận ra các cột; nếu nhầm thì sửa ở **Cách đọc các cột**.
3. Xem lại từng dòng, bỏ chọn dòng không muốn ghi, chọn danh mục. Các dòng cùng nội dung nhận chung danh mục.
4. Bấm **Ghi … giao dịch vào sổ**. Nhầm thì bấm **Hoàn tác lần nhập này**.

- Dòng trùng ngày và số tiền với khoản đã có trong ví thì chưa được chọn sẵn.
- Dòng trước ngày bắt đầu của ví không ghi được, vì số dư đầu kỳ đã tính chúng.
- Chuyển tiền giữa hai ví của bạn hiện trong sao kê như một khoản thu hoặc chi. Hãy bỏ chọn dòng đó rồi ghi bằng **Chuyển**.
- File `.xls` kiểu cũ: mở bằng Excel, lưu lại thành `.xlsx`. PDF chưa đọc được.
- File được đọc ngay trên máy, không gửi đi đâu.

## Ngân sách

Ngân sách của danh mục lớn có thể **tính cả danh mục con**. Ngân sách tạo mới bật sẵn; ngân sách cũ giữ nguyên cách tính, thẻ sẽ cho biết danh mục con đã chi bao nhiêu và có nút bật. Sang tháng mới, bấm **Chép ngân sách từ tháng trước**.

## Thu chi định kỳ

Khi ghi một kỳ, có thể sửa số tiền của riêng kỳ đó, ví dụ tiền điện. Các kỳ sau không đổi.

## Ví và tài khoản

Mở **Tài khoản**, bấm **Quản lý** trên ví cần sửa.

| Tình huống | Chọn | Kết quả |
| --- | --- | --- |
| Đổi tên | Lưu tên | Lịch sử giữ nguyên |
| Số trong sổ lệch với tiền thật | Khớp số dư | Nhập số đúng, MafiKO ghi phần lệch thành một khoản thu hoặc chi tên "Khớp số dư" sau khi hỏi lại |
| Ngân hàng hoặc ví điện tử bị khóa, còn chờ xử lý | Tạm khóa | Tiền vẫn tính vào tài sản; không ghi mới được cho tới khi mở lại |
| Không dùng nữa | Đóng ví | Cần chuyển hết số dư và dừng lịch định kỳ trước. Lịch sử và báo cáo giữ nguyên |
| Mất hẳn số tiền trong ví | Ghi mất và đóng | Tạo một khoản chi bằng đúng số dư rồi đóng ví; tổng tài sản giảm đúng số đó |
| Tạo nhầm, chưa có giao dịch | Xóa ví | Khôi phục được ở trang Lịch sử |

Ví đã có giao dịch không xóa hẳn được, vì xóa sẽ làm sai lịch sử và báo cáo cũ. MafiKO chỉ ghi sổ: tạm khóa hay đóng ví ở đây không khóa tài khoản thật ở ngân hàng.

## Danh mục

Ô chọn danh mục chỉ hiện danh mục lớn. Bấm vào danh mục có số bên cạnh để mở danh mục con; muốn chọn chính danh mục lớn thì bấm dòng "Chọn …" ngay bên dưới. Có thể gõ để tìm, không cần dấu. Trang **Danh mục** cũng gập mở như vậy, kèm nút **Mở hết**.

## Chủ đề

Bấm **Giao diện**. Chọn một chủ đề để xem trước trên chính trang đang mở, rồi **Áp dụng** để lưu hoặc **Hủy** để quay lại. Sáng và tối chọn riêng. Có thể tắt hình trang trí và chuyển động. Chế độ tự động tính Tết theo âm lịch Việt Nam.

## Calm Mode

Bấm biểu tượng mặt trăng. Số dư được làm mờ, biểu đồ ngắn hạn tạm nghỉ, câu hướng tới lâu dài của bạn hiện ra. Nợ, hạn thanh toán và cảnh báo vẫn hiện đầy đủ.

## MafiKO Mind

| Mục | Dùng để |
| --- | --- |
| Hôm nay | Ghi cảm xúc trong một chạm, có thể liên kết một giao dịch |
| Quyết định | Ghi lý do, phương án, rủi ro; tự đặt thời gian suy nghĩ; sau này so với kết quả |
| Giá trị | Chọn điều bạn coi trọng và xem tiền có đi cùng hướng không |
| Sức bền | Thử kịch bản như giảm thu nhập hoặc nhận một khoản lớn |
| Phản tư | Viết theo câu hỏi hoặc viết tự do, nhìn lại từng tháng |
| Đồng hành AI | Tự chọn dữ liệu, đọc toàn bộ nội dung, rồi tự sao chép đi |
| Riêng tư | Mã hóa, xuất, nhập, xóa nhật ký |

Thời gian suy nghĩ chỉ là lời nhắc. MafiKO không khóa tiền và không chặn bạn.

### Điều cần biết về riêng tư

- Nhật ký nằm trong trình duyệt này, tách khỏi sổ tài chính, không đồng bộ.
- **Bản sao lưu của sổ không chứa nhật ký.** Muốn giữ nhật ký, hãy xuất riêng ở mục Riêng tư.
- Người dùng chung hồ sơ trình duyệt có thể đọc nhật ký, trừ khi bạn bật mã hóa.
- Quên mật khẩu nhật ký thì không lấy lại được.
- Khi đã mã hóa, mỗi lần tải lại hoặc chuyển trang cần nhập lại mật khẩu.

MafiKO Mind không chẩn đoán và không thay thế chuyên gia. Nếu chuyện tiền bạc khiến bạn thấy quá sức, hãy nói với một người bạn tin tưởng hoặc tìm hỗ trợ chuyên môn gần bạn.

## Tài khoản Google và đồng bộ

- Mỗi tài khoản Google có một sổ riêng. Nút tài khoản nằm ở góc phải đầu trang; chấm xanh là đã đồng bộ, chấm đỏ là cần bạn xem.
- **Mật khẩu mở sổ** khác mật khẩu Google. Sổ được khóa bằng nó trước khi rời máy. Quên mật khẩu này thì không ai mở lại được bản trên cloud, nên hãy cất kỹ và vẫn sao lưu thường xuyên.
- Mất mạng vẫn dùng bình thường; có mạng lại thì tự đồng bộ.
- Nếu hai máy sửa cùng một mục, MafiKO không ghi đè mà hỏi bạn giữ bản nào. Bản còn lại vẫn tải về được.
- Nhật ký MafiKO Mind không đồng bộ. Đăng xuất không xóa sổ khỏi máy, nên đừng đăng nhập trên máy lạ.
- Chưa thấy nút đăng nhập? Chủ ứng dụng cần làm theo [hướng dẫn cấu hình](CAU-HINH-GOOGLE.md).
