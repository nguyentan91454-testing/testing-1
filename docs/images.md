# Lưu trữ hình ảnh

## Nguyên nhân và cách sửa

- Seed gán ảnh tham khảo theo mã sản phẩm cho 55 mặt hàng demo. Hình được phục vụ từ thư mục `apps/web/public/images/catalog` của storefront.
- Bảy ảnh scene và banner nằm trong `apps/web/public/images/scenes`. Khi đặt `R2_PUBLIC_BASE_URL`, API và web dùng URL R2 cho ảnh scene. Các ảnh sản phẩm trong `/images/catalog/` dùng đường dẫn tương đối trên storefront.
- Ảnh Google có lúc trả HTTP 429. Trang hồ sơ, trang sửa hồ sơ và menu dùng chung CustomerAvatar: thử API nội bộ, sau đó thử URL Google không gửi referrer, cuối cùng hiện biểu tượng tài khoản nếu vẫn lỗi.
- Trang `/account/edit` nhận JPEG, PNG hoặc WebP tối đa 5 MB và kiểm tra chữ ký file. Khi API có đủ thông tin R2, ảnh tải lên được lưu vào bucket riêng tư. Nếu thiếu cấu hình, API dùng `apps/api/uploads/avatars` như trước.

`GET /api/v1/auth/avatar` yêu cầu đăng nhập. Với ảnh R2, endpoint trả redirect tới presigned URL có hạn 900 giây. Nếu R2 lỗi hoặc chưa có object, API thử bản local trước khi trả lỗi ảnh. Khi trình duyệt tải ảnh private thất bại, giao diện thử cấp lại URL một lần rồi hiện biểu tượng tài khoản. Đường dẫn Google tiếp tục dùng proxy ảnh hiện tại.

## Phạm vi ảnh catalog

Ảnh catalog minh họa đúng loại mặt hàng và các đặc điểm nhìn thấy trong mô tả demo. Nguồn và tình trạng giấy phép nằm trong `original-sources.json`, `additions-sources.json` và `fresh-sources.json` cạnh các file ảnh. Thông số, mã hàng và giá do catalog demo quy định.

Seed cập nhật ảnh không gian do seed cũ tạo ngay trên bản ghi ảnh hiện có. Sản phẩm có ảnh do quản trị viên gán giữ ảnh đó.

## Chuyển ảnh lên Cloudflare R2

- `konyappi-shop` là bucket public cho ảnh catalog. Bật **Public Development URL** và dùng URL thực có dạng `https://pub-....r2.dev`. Khi đưa vào production chính thức, có thể đổi sang Custom Domain bằng cách cập nhật `R2_PUBLIC_BASE_URL` rồi khởi động lại API và build lại web.
- `konyappi-shop-private` là bucket riêng tư cho ảnh đại diện. Giữ **Public Development URL** tắt và không gắn domain public cho bucket này.
- Cấu hình `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` và `R2_SECRET_ACCESS_KEY` phía API hoặc trong `.env` local, với token Object Read & Write cho hai bucket. Giữ Access Key và Secret Key trong biến môi trường/secret manager, không commit chúng hoặc đưa vào biến `VITE_*`.

1. Điền thông tin R2 trong `.env` ở thư mục gốc. Để trống `R2_PUBLIC_BASE_URL` trong lúc upload catalog lần đầu.

   ```powershell
   node scripts/upload-catalog-to-r2.mjs
   node scripts/migrate-avatars-to-r2.mjs
   ```

2. Sau khi upload catalog thành công, điền Public Development URL thực vào `R2_PUBLIC_BASE_URL` rồi chạy lại `node scripts/upload-catalog-to-r2.mjs`. Lần chạy này kiểm tra URL công khai và Content-Type từng ảnh bằng HEAD trước khi bạn bật cấu hình trên API và bản build web. Key catalog có dạng `scenes/<filename>` và cache một năm, nên dùng tên file mới nếu thay nội dung.
3. Khởi động lại API và Vite hoặc build lại web. Mở trang chủ, sản phẩm và giỏ hàng, kiểm tra request ảnh trả 200 từ Public Development URL. Đăng nhập, mở `/account/edit`, đổi rồi xóa ảnh thử. Trong Network, kiểm tra endpoint avatar trả redirect `no-store`, URL có hạn 900 giây, và ảnh xuất hiện trước khi xóa. Trong dashboard R2, kiểm tra object private đã bị xóa.

Hai script bỏ qua object đã có, báo lỗi nếu checksum đã lưu khác với file local, và giữ nguyên các file local. Script catalog đọc ảnh có trong `apps/web/public/images` và không tải lại ảnh ngoài đang được liên kết trong catalog. Script avatar giữ nguyên tên file UUID làm key và không sửa database. Đường dẫn catalog trong database vẫn có thể dùng với ảnh local khi bỏ cấu hình public.

## Công cụ

- Tải lại bộ ảnh không gian nếu thiếu file: node scripts/sync-demo-images.mjs.
- Cập nhật riêng ảnh cho các sản phẩm demo đã có trong database bằng `pnpm --filter @commerce/api exec tsx prisma/seed-images.ts`.
- `pnpm db:seed` bổ sung catalog, ảnh và dữ liệu demo. `pnpm dev` cũng chạy seed khi khởi động.
