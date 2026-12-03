# GHN staging

Project này hỗ trợ hai chế độ tạo vận đơn trong trang quản trị.

- GHN_MODE=mock tạo mã giả lập và không gọi hãng vận chuyển.
- GHN_MODE=staging gọi GHN staging, nhận mã vận đơn thử nghiệm và không gửi đơn giao thật.

## Cấu hình

Trong file .env ở thư mục gốc project, đặt:

~~~env
GHN_MODE=staging
GHN_TOKEN=<token staging của GHN>
GHN_SHOP_ID=<shop id staging của GHN>
GHN_REQUIRED_NOTE=KHONGCHOXEMHANG
~~~

Khởi động lại API sau khi sửa .env.

Token được gửi từ backend qua header Token. Không đưa token vào frontend, commit vào Git hoặc ghi vào log.

## Cách chạy thử

1. Chạy API và web như bình thường.
2. Đăng nhập trang quản trị.
3. Mở một đơn demo ở trạng thái Đang đóng gói.
4. Bấm Tạo mã thử GHN.
5. API lấy danh mục tỉnh/phường hiện hành của GHN, kiểm tra kích thước sản phẩm rồi gọi GHN staging.
6. Mã trả về được lưu trong shipment với provider=GHN.

Sản phẩm phải có weightG, packLengthMm, packWidthMm và packHeightMm. Nếu thiếu dữ liệu đóng gói, API trả lỗi để tránh gửi request không hợp lệ.

## API liên quan

- GET /api/v1/admin/shipping/config xem app đang ở mock hay staging.
- POST /api/v1/admin/orders/:orderId/shipment tạo vận đơn.

Endpoint GHN dùng trong staging là https://dev-online-gateway.ghn.vn/shiip/public-api.
