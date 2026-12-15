# So sánh bộ gợi ý hiện tại, XGBoost và LightGBM

Thí nghiệm xếp hạng sản phẩm dựa trên lịch sử mua để dự đoán các món xuất hiện trong đơn tiếp theo của khách đã có lịch sử. Nguồn dữ liệu là [UCI Online Retail](https://archive.ics.uci.edu/dataset/352/online+retail), DOI 10.24432/C5BW33.

## Chạy lại trên Windows

Dùng Python 3.12, Node.js và pnpm với các thư viện của project đã cài. Các lệnh dưới đây chạy từ thư mục gốc của project.

```powershell
Set-Location experiments/recommendation-ranking
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
New-Item -ItemType Directory -Force data | Out-Null
curl.exe -fL 'https://archive.ics.uci.edu/static/public/352/online+retail.zip' -o data/online-retail.zip
.\.venv\Scripts\python.exe compare.py
pwsh -File render-matrix.ps1
```

Trên máy đã có Python portable trong thư mục này, chạy `.\.runtime\python.exe compare.py`. Script ghi kết quả vào `results.json`. Có thể truyền `--data` để chọn tệp ZIP và `--output` để ghi vào tệp khác. Script PowerShell xuất ma trận `comparison-heatmap.png` trên Windows.

## Thiết kế thí nghiệm

- Sau khi bỏ các dòng thiếu mã khách, đơn hủy, số lượng hoặc giá không dương và các mã ngoài mẫu mã hàng đã chọn, còn 18.402 đơn của 4.334 khách.
- Chia theo ngày giao dịch, lấy mốc tại khoảng 80% số ngày có giao dịch. Mốc kiểm tra là 30/09/2011. Tập huấn luyện gồm 8.138 đơn của khách đã có lịch sử, có cả ứng viên xuất hiện và ứng viên vắng mặt trong đơn. Tập kiểm tra gồm 4.610 đơn của khách đã có lịch sử, kể cả đơn có toàn bộ sản phẩm nằm ngoài tập ứng viên.
- Mỗi đơn là một nhóm xếp hạng. Hai mô hình dùng chung ứng viên từ ba nguồn gồm sản phẩm phổ biến, sản phẩm khách từng mua và sản phẩm đồng xuất hiện với các món trong giỏ trước. Nhãn bằng 1 khi ứng viên có trong đơn mục tiêu. Các đặc trưng được tính từ những ngày trước ngày dự đoán. Khi sang ngày kiểm tra mới, các giao dịch đã qua được dùng để cập nhật đặc trưng, còn tham số của mô hình giữ cố định.
- XGBoost dùng `rank:ndcg` và LightGBM dùng `lambdarank`. Cả hai chạy 120 vòng, độ sâu tối đa 5, với cùng dữ liệu và đặc trưng. Kết quả phản ánh cấu hình đã chọn, với một lần chia dữ liệu.
- Hệ thống hiện tại gọi trực tiếp hàm `recommendProducts` của website để xếp hạng cùng danh sách ứng viên trên cùng 4.610 đơn. Tiến trình thực nghiệm cấp dữ liệu UCI thay cho các truy vấn database, dùng mô tả và giá đã quan sát trước ngày kiểm tra và gán tồn kho bằng nhau. UCI thiếu lượt xem, lượt thêm giỏ, danh mục, không gian và phong cách của website. Tín hiệu cá nhân vì vậy lấy từ tối đa 30 dòng sản phẩm đã mua trong 7 ngày trước đó. Bộ gợi ý vẫn áp dụng quy tắc loại sản phẩm dùng làm điểm tham chiếu.
- Điểm đồng xuất hiện của hệ thống hiện tại được tính từ phần dữ liệu trước mốc kiểm tra. Cột thời gian huấn luyện chỉ đo bước khớp mô hình cây và bỏ trống cho hệ thống hiện tại. Thời gian này chưa tính bước tạo đặc trưng hay tính quan hệ đồng xuất hiện.
- Hit@5 đo tỷ lệ đơn có ít nhất một sản phẩm đúng trong 5 gợi ý. Recall@5 là tỷ lệ sản phẩm trong đơn được tìm thấy, tính trung bình theo đơn. NDCG@5 cho điểm cao hơn khi sản phẩm đúng xuất hiện ở đầu danh sách. Độ bao phủ là tỷ lệ sản phẩm từng được đề xuất trong top 5 trên hợp tất cả ứng viên của tập kiểm tra.

Xem [ma trận kết quả UCI](comparison-heatmap.png) và [số liệu chi tiết](results.json). Kết quả dùng giao dịch của bộ UCI và chỉ xét khách đã có lịch sử. Chất lượng gợi ý trên khách hàng và danh mục của website cần được đo riêng.

## Thí nghiệm với Retailrocket

Tập Retailrocket bổ sung ba loại hành vi `view`, `addtocart` và `transaction`. Thực nghiệm dùng tệp sự kiện và hai tệp thuộc tính sản phẩm từ [bản sao công khai trên Hugging Face](https://huggingface.co/datasets/DanielKiani/RetailRocket-Recommender-Data/tree/8fd99d33aec35ddce7cbcf5f94d9e51f644be5ca) của [Retailrocket Recommender System Dataset](https://www.kaggle.com/datasets/retailrocket/ecommerce-dataset).

Từ thư mục thí nghiệm, sau khi cài các thư viện theo hướng dẫn trên, tải dữ liệu và chạy các lệnh sau.

```powershell
New-Item -ItemType Directory -Force data | Out-Null
$mirror = 'https://huggingface.co/datasets/DanielKiani/RetailRocket-Recommender-Data/resolve/8fd99d33aec35ddce7cbcf5f94d9e51f644be5ca/data/RetailRocket-Recommender-Data/data'
curl.exe -fL "$mirror/events.csv" -o data/retailrocket-events.csv
curl.exe -fL "$mirror/item_properties_part1.csv" -o data/retailrocket-properties-part1.csv
curl.exe -fL "$mirror/item_properties_part2.csv" -o data/retailrocket-properties-part2.csv
.\.venv\Scripts\python.exe compare-retailrocket.py
pwsh -File render-matrix.ps1 -Results results-retailrocket.json -Output comparison-retailrocket.png
```

Với Python portable trên máy này, dùng `\.runtime\python.exe` với lệnh sau.

```powershell
.\.runtime\python.exe -c "import runpy, sys; sys.path.insert(0, '.'); runpy.run_path('compare-retailrocket.py', run_name='__main__')"
```

- Mỗi truy vấn dự đoán các mặt hàng trong một giao dịch. Khoảng 80% số ngày có sự kiện đầu tiên dùng để huấn luyện. Các ngày còn lại dùng để kiểm tra. Mỗi truy vấn chỉ đọc sự kiện và thuộc tính đã xuất hiện trước ngày dự đoán theo UTC. Truy vấn có tối đa 30 sự kiện cá nhân trong 7 ngày, áp dụng trọng số 1 cho lượt xem, 3 cho thêm giỏ và 4 cho giao dịch.
- Cả ba phương pháp có chung tập ứng viên từ sản phẩm phổ biến, lịch sử cá nhân và sản phẩm đồng xuất hiện. Tập ứng viên loại sản phẩm tham chiếu và mặt hàng được ghi nhận là hết hàng. Các đơn kiểm tra có lịch sử và ứng viên được giữ cả khi tập ứng viên thiếu toàn bộ sản phẩm thực mua. Kết quả JSON ghi số đơn bị loại trong mỗi giai đoạn.
- Quan hệ đồng xuất hiện dùng cosine từ các phiên ở tập huấn luyện, tách theo ngày và ngắt khi khoảng cách giữa hai sự kiện quá 30 phút. Mỗi phiên dùng tối đa 20 mặt hàng. Trong lúc kiểm tra, các sự kiện ở ngày đã qua chỉ cập nhật hồ sơ cá nhân và độ phổ biến. Tham số của các mô hình cây và quan hệ đồng xuất hiện giữ cố định.
- Bộ xếp hạng hiện tại gọi trực tiếp `recommendProducts` với ba loại hành vi và danh mục Retailrocket. Do giá, mô tả, phong cách, không gian và số lượng tồn kho thực tế thiếu hoặc không thể diễn giải từ dữ liệu công khai, thí nghiệm dùng giá bằng 0, mô tả và thuộc tính bổ sung rỗng, cùng mức tồn kho giả định cho các ứng viên đủ điều kiện bán.

Xem [ma trận Retailrocket](comparison-retailrocket.png) và [kết quả Retailrocket](results-retailrocket.json).

## Kiểm thử mục “Gợi ý cho bạn” trên trang chủ

Lệnh này replay trực tiếp hàm `recommendProducts` của project. Nó dùng 160 phiên mô phỏng đầu để tính quan hệ đồng xuất hiện, sau đó kiểm tra lần lượt từng lượt xem tiếp theo trong 40 phiên còn lại. Ở mỗi thời điểm, bộ gợi ý chỉ nhận tối đa 30 sự kiện xảy ra trước đó trong 7 ngày, với trọng số lượt xem 1, thêm giỏ 3 và mua hàng 4. Mỗi lần trả tối đa 4 sản phẩm như trang chủ.

Kết quả được đối chiếu với danh sách phổ biến chung. Baseline này dùng cùng sản phẩm ứng viên, dùng dữ liệu 160 phiên huấn luyện và không nhận lịch sử cá nhân của phiên kiểm tra.

```powershell
$lab = (Get-Location).Path
pnpm --filter @commerce/api exec dotenv -e ../../.env -- tsx (Join-Path $lab 'export-project.ts') (Join-Path $lab 'data/project-snapshot.json')
& .\.runtime\python.exe -c "import sys,runpy;sys.path.insert(0,'.');runpy.run_path('evaluate-home-personalization.py',run_name='__main__')"
```

Xem [báo cáo replay](results-home-personalization.json). Các phiên được tạo tự động và chưa có customer ID, nên thử nghiệm này chỉ xác nhận cá nhân hóa theo phiên. Cần dữ liệu đã đăng nhập để kiểm tra riêng việc gom lịch sử theo tài khoản qua nhiều phiên và thiết bị.

## Thí nghiệm với dữ liệu project

Thí nghiệm dùng danh mục sản phẩm đang bán và các sự kiện đã gắn cờ `context.demo` của phiên `simulation:` trong database project. Lệnh xuất chỉ đọc dữ liệu và lưu bản chụp vào thư mục `data/`, vốn được Git bỏ qua. Bản chụp chứa mã sản phẩm và hành vi mô phỏng theo phiên.

Chạy từ thư mục thí nghiệm sau khi cài thư viện Python và cấu hình database trong `.env` ở thư mục gốc.

```powershell
$lab = (Get-Location).Path
New-Item -ItemType Directory -Force data | Out-Null
pnpm --filter @commerce/api exec dotenv -e ../../.env -- tsx (Join-Path $lab 'export-project.ts') (Join-Path $lab 'data/project-snapshot.json')
.\.venv\Scripts\python.exe compare-project.py
pwsh -File render-matrix.ps1 -Results results-project.json -Output comparison-project.png
```

Nếu dùng Python portable, thay lệnh chạy Python bằng:

```powershell
.\.runtime\python.exe -c "import sys,runpy;sys.path.insert(0,'.');runpy.run_path('compare-project.py',run_name='__main__')"
```

- Chia 200 phiên theo thời gian thành 160 phiên huấn luyện và 40 phiên kiểm tra. Mỗi truy vấn dùng lượt xem và thêm giỏ trước lần mua đầu tiên trong phiên. Có 22 truy vấn huấn luyện có sản phẩm mục tiêu trong tập ứng viên và 24 truy vấn kiểm tra có lượt mua. Bộ đếm và quan hệ đồng xuất hiện chỉ được học từ các phiên quá khứ của tập huấn luyện.
- Cả ba dùng chung danh mục 199 sản phẩm tại thời điểm xuất và cùng quy tắc loại sản phẩm tham chiếu của website. Quy tắc đó khiến chỉ 9 trong 24 truy vấn kiểm tra có sản phẩm đích trong tập ứng viên. Cả hai mô hình cây đưa đúng 9 sản phẩm đích đó lên đầu. Danh mục dùng thông tin hiện có tại lúc xuất, gồm giá và tồn kho, cùng tối đa một danh mục, không gian và phong cách cho mỗi sản phẩm. Các thuộc tính khác của website không có trong bản chụp này.
- Kết quả đo chất lượng xếp hạng trên các phiên mô phỏng. Số lượng mẫu còn nhỏ và các hành vi được tạo theo quy tắc của project.

Xem [ma trận dữ liệu project](comparison-project.png) và [số liệu chi tiết](results-project.json).

## So sánh hai luồng bằng dữ liệu mô phỏng có kiểm soát

Để so sánh cùng lúc “Đang hot” và “Gợi ý cho bạn” giữa ba phương pháp, dùng bộ sinh dữ liệu cố định với seed `20261214`. Mỗi tài khoản có sở thích danh mục ổn định, xu hướng toàn cục đổi theo thời gian và hành vi ngẫu nhiên. Dữ liệu gồm 600 tài khoản, 6.000 phiên trong 180 ngày và các lượt xem, thêm giỏ, mua hàng trên catalog 180 sản phẩm. Chia theo thời gian, 126 ngày đầu dùng để huấn luyện và 54 ngày sau dùng để kiểm tra. Thay đổi seed có thể làm kết quả khác.

Ở luồng “Đang hot”, mô hình project dùng công thức gộp hoạt động của route `/trending`. XGBoost và LightGBM học xếp hạng theo hoạt động dự đoán trong ngày tiếp theo. Độ liên quan để chấm điểm là năm mặt hàng có tương tác nhiều nhất vào ngày kế tiếp, giúp so sánh khả năng dự đoán mặt hàng đứng đầu thay vì tính mọi mặt hàng trong ngày là đúng. Ở luồng cá nhân, mô hình project gọi trực tiếp `recommendProducts` của website. Hai mô hình cây dùng chung ứng viên và đặc trưng của luồng này, với hoạt động tài khoản trước đó làm đầu vào. Các phép đo là Hit@5, Recall@5, NDCG@5 và độ bao phủ.

Chạy benchmark từ thư mục gốc project trên Windows:

```powershell
Set-Location experiments/recommendation-ranking
.\.runtime\python.exe -c "import sys,runpy;sys.path.insert(0,'.');runpy.run_path('benchmark-synthetic.py',run_name='__main__')"
```

Kết quả được lưu tại [results-synthetic.json](results-synthetic.json). Biểu đồ [Đang hot](comparison-synthetic-hot.png) và [Gợi ý cho bạn](comparison-synthetic-personalized.png) dùng cùng phong cách ma trận với các thí nghiệm khác. Đây là kiểm tra có ground truth biết trước để so sánh ba bộ xếp hạng trong điều kiện giống nhau. “Đang hot” chỉ có 54 ngày kiểm tra, nên các chênh lệch nhỏ cần được xem là sơ bộ. Sở thích đã được cài vào dữ liệu mô phỏng, nên kết quả không dự báo chất lượng với khách hàng thật và không nên gộp với kết quả Retailrocket hoặc UCI.
