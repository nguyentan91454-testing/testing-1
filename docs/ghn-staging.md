# GHN staging

Project dùng GHN staging để tạo vận đơn thử nghiệm. Không còn nhánh tạo mã giả lập.

## Cấu hình

Trong file .env ở thư mục gốc project, đặt:

~~~env
GHN_TOKEN=<token staging của GHN>
GHN_SHOP_ID=<shop id staging của GHN>
GHN_WEBHOOK_SECRET=<chuỗi bí mật tối thiểu 24 ký tự>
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
- POST /api/v1/admin/orders/:orderId/shipment/print cấp URL in A5 từ GHN.
- POST /api/v1/webhooks/ghn/order-status nhận trạng thái từ GHN. Cấu hình header X-GHN-Webhook-Secret trùng giá trị GHN_WEBHOOK_SECRET trong GHN Developer Portal.

Sau khi tạo vận đơn, đơn trong app giữ trạng thái Đang đóng gói và vận đơn là Chờ lấy hàng. Chỉ callback GHN xác nhận picked mới chuyển đơn sang Đang giao.

Endpoint GHN dùng trong staging là https://dev-online-gateway.ghn.vn/shiip/public-api.
