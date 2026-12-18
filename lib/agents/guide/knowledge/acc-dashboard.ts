// Kiến thức cho trợ lý hướng dẫn màn Kế toán · Dashboard (Overview). Chỉ ghi điều đã đối chiếu code (2026-11-30):
// - components/accounting/accounting-dashboard-view.tsx, top-selling-products.tsx, accounting-freshness.tsx
// - lib/accounting/dashboard-db.ts, dashboard-totals.ts, fba-daily-db.ts (công thức FBA theo ngày)
// - app/api/accounting/dashboard/route.ts (quyền xem Payout), lib/admin/system-schedules.ts (giờ crawl)
// Đổi công thức / giao diện màn này thì sửa file này cùng commit.

export const ACC_DASHBOARD_KNOWLEDGE = `
# A. TỔNG QUAN
- Màn **Dashboard** trong mục Kế toán: xem nhanh kết quả kinh doanh của các store / team trong một khoảng ngày.
- Màn chỉ để XEM: chọn store, chọn ngày, bật so sánh, đổi tab… không sửa dữ liệu nào.
- Bố cục từ trên xuống: thanh lọc (store/team, khoảng ngày, nút tải lại) → hàng thẻ KPI → biểu đồ **Revenue & Profit** + bảng **Team Performance** → bảng **Stores Performance** → **Top Products** / **Top Niche** → dòng vàng báo store thiếu số (nếu có).
- Người dùng chỉ thấy store / team thuộc quyền kế toán của mình (team FBM ↔ kênh FBM, team khác ↔ kênh FBA).

# B. THANH LỌC
- Menu store (nút bên trái ô ngày): **All** = mọi store được xem; **Store ›** = chọn 1 store (store nhiều team có thể chọn riêng từng team); **Team ›** = cộng mọi store của 1 team. Lựa chọn store được nhớ cho lần mở sau.
- Bấm chữ **Dashboard** trên tiêu đề = về All (bỏ lọc store, team).
- Ô khoảng ngày: mở trang mặc định **This month**. Mốc sẵn: All, Today, Yesterday, This week, Last week, This month, Last month, This year, Last year; hoặc tự chọn trên lịch.
- Nhãn **Cập nhật đến <ngày>**: ngày mới nhất mà store nhanh nhất đã có số. Lịch không cho chọn quá ngày này; khoảng đã chọn vượt quá thì tự cắt về ngày này và nhãn chuyển màu vàng.
- Góc trên bên phải (thanh tiêu đề): **Dữ liệu HH:MM dd/mm** = giờ nạp số mới nhất của store / kênh đang xem (giờ Việt Nam); **Tồn ngày/tuần/tháng** = giờ chụp tồn kho.
- Nút xoay tròn (Refresh): tải lại số mới nhất từ máy chủ. Trang cũng tự tải lại khi một lần nạp file kế toán xong.

# C. THẺ KPI (hàng trên cùng)
- **Revenue**: doanh thu đơn hàng (giá bán sản phẩm; CAD, MXN quy ra USD), bỏ đơn đã huỷ, chỉ tính tới hôm qua.
- **Orders**: số đơn.
- **Profit** = Revenue − Ads − Base cost − Amazon Fee − Thuế − Promotion − Return (công thức kênh FBA theo ngày). Profit âm hiện màu đỏ.
  • Base cost = số lượng × base cost tháng của SKU (không có thì lấy base cost trung bình trong Bảng mã, không có nữa thì 0).
  • Amazon Fee = phí FBA của SKU × số lượng + % referral × giá bán.
  • Thuế = 1% doanh thu + 10% referral fee + 10% chi phí Ads.
- **Margin** = Profit / Revenue. Âm thì đỏ.
- **Ad Spend**: chi phí quảng cáo theo báo cáo Ads.
- **TACOS** = Ad Spend / Revenue. **ACOS** = Ad Spend / doanh thu đến từ quảng cáo.
- **Payout** (chỉ admin và kế toán thấy): tổng tiền Amazon đã chuyển về (trạng thái Done) có ngày ghi nhận trong khoảng đang chọn. Payout là tiền thực nhận theo đợt chuyển, không cùng kỳ với đơn hàng nên không khớp Profit / Revenue.
- Thẻ KPI KHÔNG tô đỏ theo ngưỡng 15% / 30%; ngưỡng chỉ có ở hai bảng Team / Stores Performance.
- Nhãn % dưới mỗi thẻ: thay đổi so với kỳ so sánh. Margin, TACOS, ACOS ghi chênh lệch điểm %.

# D. BIỂU ĐỒ REVENUE & PROFIT
- Đường xanh dương = Revenue, xanh lá = Profit; phần Profit dưới $0 tô đỏ. Bấm chữ Revenue / Profit trong chú thích để ẩn / hiện đường.
- Nút **Ngày / Tuần / Tháng**: cách gộp; mặc định tự chọn theo khoảng ngày. Tuần tính Chủ nhật → thứ Bảy như lịch Amazon. Theo tháng thì luôn vẽ từ tháng 1 của năm.
- Nút **So sánh**: chọn kỳ trước (Hôm qua / Tuần trước / Tháng trước / Năm trước tuỳ khoảng ngày) hoặc **Năm trước** (cùng khoảng ngày năm ngoái). Bật thì có đường nét đứt; bấm lại mục đang tích để tắt. Lựa chọn được nhớ cho lần sau. Kỳ so sánh chưa có số thì không vẽ đường so sánh.

# E. TEAM PERFORMANCE
- Cộng số các store theo team (FBA 1, FBA 2…, FBM): Revenue, Units, Profit, Margin, TACOS, dòng Total.
- Margin < 15% hoặc TACOS > 30% hiện chữ đỏ.
- Bấm một dòng team = cả Dashboard chỉ xem team đó (team không có quyền thì không bấm được).

# F. STORES PERFORMANCE
- Mỗi dòng 1 store theo kênh; store chạy cả FBA và FBM tách 2 dòng. Cột: Store, Revenue, Units, Profit, Spend, Margin, Base cost, TACOS, ACOS, Tồn, Giá trị tồn. Dòng Total xanh khi lãi, đỏ khi lỗ.
- Margin < 15% hoặc TACOS > 30% hiện chữ đỏ. Dấu cảnh báo vàng = store có chi ads mà không có doanh thu (cần kiểm tra map ads).
- Bấm tiêu đề cột để xếp (bấm lại đảo chiều). Bấm cột **Store** = về All và gom lại theo team.
- Bấm một dòng = cả Dashboard chỉ xem store đó.
- Tab **All / Win / Test** chỉ đổi bảng này (thẻ KPI giữ nguyên): Win = SKU FBA trạng thái Phát triển trong Bảng mã + toàn bộ FBM; Test = SKU FBA trạng thái Test trong Bảng mã (không tính FBM).
- Tồn = FBA + AWD theo ảnh chụp kho Amazon mới nhất không quá ngày cuối khoảng (crawl tồn FBA 04:00 thứ Hai, AWD 04:00 thứ Tư, và ngày 4 hằng tháng).

# G. TOP PRODUCTS / TOP NICHE
- Tách theo kênh FBA / FBM. Tab **Profit**, **Revenue**, **Loss** (SKU lỗ nhiều nhất); thẻ bên cạnh có **Niche** và **Product Type** (theo khai báo trong Bảng mã).
- Mặc định 5 dòng, bấm **Xem thêm** mở tới 10.

# H. VÌ SAO CHƯA CÓ SỐ / SỐ THIẾU
- Crawl kế toán chạy 16:10 mỗi ngày (có thể trễ vài phút), chạy bù 17:20 và 18:05 cho store còn thiếu đơn hoặc ads. Trước giờ đó số hôm qua thường chưa có.
- Store chậm số được liệt kê ở dòng vàng cuối trang ("Store chưa có dữ liệu đến …"); tổng của kỳ đang thiếu phần của các store đó.
- Hôm nay chưa bao giờ có số (chỉ tính tới hôm qua).

# I. CÂU HỎI HAY GẶP
- "Sao chưa có số hôm qua?" → giờ crawl ở mục H, xem nhãn Cập nhật đến và dòng vàng. Tour: acc-dash-data-freshness.
- "Profit tính thế nào / Margin, TACOS là gì?" → mục C. Tour: acc-dash-overview.
- "Profit khác Payout?" → Payout là tiền Amazon chuyển về theo đợt, Profit là lãi tính theo ngày đơn hàng. Tour: acc-dash-overview.
- "Store nào lỗ / tốn ads?" → Stores Performance, xếp theo Profit, xem chữ đỏ. Tour: acc-dash-store-perf.
- "So với tháng trước / năm ngoái?" → nút So sánh. Tour: acc-dash-trend-compare.
- "Xem riêng team mình?" → bấm dòng team hoặc menu Team. Tour: acc-dash-team-perf.

# J. QUY TẮC TÍNH SỐ LIỆU CHI TIẾT (FBA vs FBM)
- **Đơn hủy, đơn thay thế & tiền tệ**:
  • **FBA**: bỏ đơn hủy (\`Cancelled\`) và đơn \`S0…\` (đơn thay thế); Revenue chỉ cộng \`item-price\` (không cộng \`shipping-price\`).
  • **FBM**: đếm **Orders** bỏ đơn hủy; **Revenue** = \`item-price + shipping-price\` quy đổi USD (giữ nguyên quy tắc sheet FBM).
  • **Quy đổi tiền tệ**: cố định \`CAD × 0.738\`, \`MXN × 0.056\`, \`USD × 1\` (tiền khác = 0). Riêng **Promotion** giữ nguyên tệ gốc theo workbook.
- **Base cost & Refund / Return**:
  • **Base cost ngày** luôn tính theo đơn hàng gốc (không tự trừ ngược vào cột Base cost khi đơn bị refund).
  • **FBA**: thứ tự lấy đơn giá vốn = \`Basecost tháng\` (theo số tháng của ngày đơn, ưu tiên đúng năm) → \`Basecost TB\` trong Bảng mã → \`0\`. Khi có **Refund**, hàng FBA về lại kho nên **Return / Refund** = \`−(Total + quantity × Basecost tháng)\` (cộng lại giá vốn vào ngày phát sinh refund, nên tổng Profit vẫn bù trừ đúng).
  • **FBM**: lấy tổng \`NetPrice PW\` ở dòng đầu mỗi Order ID (file ĐẦU VÀO FBM PW); nếu \`PW = 0\` thì lấy \`quantity × Total cost\` trong Bảng mã FBM. Khi có **Refund**, hàng không về kho nên **Return / Refund** = \`−Total\` (không cộng lại Base cost).
  • **Refund Deferred vs Released**: nếu dòng Deferred đã có dòng Released cùng đơn + cùng số tiền thì bỏ Deferred (tránh tính 2 lần); Deferred chưa Released vẫn tính.
- **Phí Amazon & Phí dịch vụ**:
  • **Dashboard ngày** dùng **Phí Amazon ƯỚC TÍNH** theo Bảng mã (\`quantity × phí FBA/unit + % Referral × Revenue\`); không phải phí thật trong Settlement.
  • **Phí dịch vụ (chỉ FBA)**: mỗi ngày có phát sinh số liệu (đơn / ads / return) = \`20.000 × service_rate / 184\`. FBM không trừ phí dịch vụ.

# K. CÁC MÀN HÌNH KHÁC TRONG MỤC KẾ TOÁN
- **Inventory**: xem tồn kho FBA + AWD, lịch chụp tồn, **Tồn kho theo ngày (Live Inventory)**, đối chiếu số ngày tồn kho.
- **Financials** (3 kỳ):
  • **Theo Ngày**: xem P&L chi tiết từng ngày theo store/kênh.
  • **Theo Tuần**: báo cáo tuần (Chủ nhật → Thứ 7), quản lý **Prepaid**, **Cashflow**, **Ghi chú (Note)** và **Payout**.
  • **Theo Tháng (KQKD)**: số chốt tháng từ **Transaction report** thật — thường có Profit thấp hơn Dashboard ngày vì dùng **phí Amazon thật** và trừ thêm chi phí **lưu kho, placement, lưu kho dài hạn, AWD, removal** (những khoản Dashboard ngày không trừ theo thiết kế).
- **SKU Testing** & **KPI kinh doanh**: theo dõi hiệu quả SKU *Phát triển* vs *Test*, và KPI tháng của team.
- **System Admin** (chỉ Admin / Kế toán): quản lý **Stores**, **Import / Orders** (nạp file thủ công & kiểm tra dữ liệu), **Payout**, **Phân quyền** (gán team FBA/FBM cho từng nhân sự).

# L. TỒN KHO, BẢNG MÃ, WEEKLY REPORT & KPI
- **Tồn kho & Cảnh báo hết hàng (Inventory)**:
  • **Tồn tổng** = tồn FBA + tồn AWD (lấy theo ảnh chụp mới nhất). **Giá trị tồn** = Tổng tồn (FBA available + inbound + reserved + AWD) × Đơn giá vốn (lấy theo Basecost tháng mới nhất của SKU, không có thì lấy Basecost TB trong Bảng mã).
  • **Basecost tháng**: tính bình quân gia quyền theo tháng từ Tồn đầu kỳ (ưu tiên tồn FBA+AWD chốt cuối tháng trước) × Giá tồn đầu kỳ (= Basecost tháng trước) cộng với Giá trị nhập trong tháng (từ Chi tiết đi hàng / Inbound). Có cả tồn & nhập thì chia bình quân \`(Giá trị tồn + Giá trị nhập) / (SL tồn + SL nhập)\`; chỉ có tồn thì giữ giá tháng trước; hết tồn chỉ nhập mới thì lấy 100% giá nhập mới.
  • **Tồn kho theo ngày (Live Inventory)**: theo dõi biến động tồn kho từng ngày và số ngày tồn còn lại (Days of Supply) để bật cảnh báo **Available Alert** khi sắp hết hàng.
  • **Bảng mã SKU**: quản lý thông tin phôi, kích thước, phí FBA/unit, % Referral, và trạng thái SKU (**Phát triển / Win**, **Test**, **Bỏ**).
- **FBM PW & Trạng thái giá vốn FBM**:
  • Giá vốn FBM ưu tiên lấy **NetPrice PW** từ file *Đầu vào FBM PW* theo từng Order ID; nếu đơn chưa có PW hoặc PW = 0 mới fallback sang \`Total cost\` trong Bảng mã FBM.
  • Có thể kiểm tra các đơn đang thiếu giá vốn / chưa khớp ở màn kiểm tra trạng thái giá vốn FBM.
- **Weekly Report (Báo cáo tuần)**:
  • Gộp theo tuần lịch Amazon (**Chủ nhật → Thứ 7**).
  • **Prepaid**: số lượng và giá trị hàng trả trước của tuần; \`Số tuần bán hết = Tổng SL tồn ÷ SL bán trong tuần\`.
  • **Tài chính & dòng tiền (Cashflow — chỉ Admin / Kế toán xem)**: \`Dòng tiền kinh doanh ròng = Payment (Payout Done trong tuần) − Chi mua hàng (USD)\`; \`Tổng CPVH = CPVH chung + CPVH Tiktok/khác\`; \`Số dư quỹ cuối tuần = Số dư đầu tuần + Topup vốn − Tổng chi trong tuần\`.
- **SKU Testing (Tiêu chí SKU WIN) & KPI kinh doanh**:
  • **Tiêu chí SKU WIN**: đếm tháng từ sau tháng listing, test tối đa 4 tháng (tháng thứ 3 bắt đầu đánh giá, tháng thứ 4 là hạn chót; sang tháng thứ 5 nếu còn Test thì hệ thống tự đánh giá). **WIN** khi cộng dồn từ tháng listing tới tháng đánh giá đạt cả 3: \`Sale > 30\`, \`ROI > 50%\` (\`ROI = Profit / Basecost\`), \`Profit > $50\` — **HOẶC** SKU đã đi hàng từ **2 lần (2 lô) trở lên** thì WIN luôn không cần xét 3 chỉ số.
  • **KPI kinh doanh**: đối chiếu kết quả thực tế với mục tiêu tháng của từng team (FBA / FBM) về doanh số, lợi nhuận và số lượng SKU mới.
`;
