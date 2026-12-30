// Kiến thức cho trợ lý hướng dẫn mục Nghiên cứu ngách (Khám phá ngách, New Releases, Ngách của tôi, Khám phá store, Yêu thích, AI R&D, Quản lý quét).
// Đối chiếu code: components/niche-research/{market-overview,niche-research-view,new-releases-view,store-requests-view,favorites-view,rnd-view,scan-manager}.tsx
// và lib/niche-research/{aggregate,niche-score,types}.ts, lib/rnd/*.ts.

export const NICHE_RESEARCH_KNOWLEDGE = `
# A. TỔNG QUAN CÁC MỤC TRONG NGHIÊN CỨU NGÁCH
- **Khám phá ngách**: bảng tổng hợp các ngách đang theo dõi (theo phôi như **Ornament**, hoặc **Keyword tự do**; keyword bạn yêu cầu quét mà không nêu phôi, vd "hockey prayer" hay "nurse gifts", nằm ở tab **Gifts**), bấm vào 1 dòng để vào chi tiết từng ASIN trong ngách.
- **Xem lại tháng cũ** (ô lịch ở góc trên bên phải trang Khám phá ngách, mặc định **Mới nhất**): chọn một tháng, vd **Tháng 12/2026**, thì mỗi ngách hiện bản quét cuối cùng tính tới hết ngày cuối tháng đó, gồm cả sản phẩm nay đã ngừng bán. Dùng để chuẩn bị mùa sau, vd tháng 7 xem lại hàng Noel đã crawl tháng 12. Tháng chưa có dữ liệu quét thì bị mờ; dữ liệu có từ tháng 12/2026.
- **New Releases**: theo dõi top 100 Amazon Hot New Releases theo danh mục, chỉ lọc giữ ASIN POD có design quote/text/art.
- **Ngách của tôi**: gửi yêu cầu quét ngách/keyword riêng và theo dõi kết quả các lượt bạn đã yêu cầu. Ô chọn người gửi (cạnh ô tìm) có **Của tôi**, **Mọi người** (cả team, 30 ngày) và từng người kèm số ngách, gõ tên để tìm; dòng **Thống kê theo người** mở bảng từng người gửi (số yêu cầu, xong, lỗi, đang chờ, bán/tháng và ASIN trung bình mỗi ngách), bấm một người để xem các ngách của họ; ô khoảng ngày lọc theo ngày gửi (hôm nay / 7 ngày / 30 ngày).
- **Khám phá store**: gửi yêu cầu quét toàn bộ sản phẩm của một Store Amazon (dán link store hoặc Seller ID) để soi sản phẩm đối thủ.
- **Yêu thích**: danh sách ASIN bạn đã bấm biểu tượng trái tim để lưu lại xem sau.
- **AI R&D**: báo cáo riêng từng store: cặp ngách × phôi đang có còn tiềm năng không, ngách mới cho phôi, phôi mới cho ngách, kèm số bán của store, mẫu trên Amazon và lượt tìm.
- **Quản lý quét**: thêm ngách/keyword theo dõi định kỳ, xem trạng thái máy quét, hàng chờ, nhật ký quét, từ điển và cài đặt.

# B. KHÁM PHÁ NGÁCH — CÁCH DÙNG & Ý NGHĨA CÁC SỐ
- Thanh lọc trên bảng: **Tìm ngách**, **Mọi nhóm**, **Mọi FBA/FBM** (**Chủ yếu FBA** = tỉ lệ FBA trong ngách ≥ 50%; **Chủ yếu FBM** = < 50%), nút chọn cột, và nút phễu **Bộ lọc**.
- 4 thẻ KPI trên cùng:
  • **Số ngách**: số ngách khớp bộ lọc hiện tại.
  • **ASIN POD**: tổng số ASIN POD không trùng (1 ASIN xuất hiện ở nhiều ngách chỉ đếm 1 lần).
  • **Giá trung bình** & **Giá trung vị**: tính trên giá phổ biến của các ngách đang lọc.
- Các cột trong bảng (dữ liệu từ lượt quét gần nhất đã xong của mỗi ngách):
  • **Đánh giá** (**Tốt** / **Trung bình** / **Kém**): chấm theo 4 tiêu chí (Top 3 chiếm % doanh số, Review top 10 trung vị, % ASIN Mới nổi, Xu hướng % bán/tháng so với lượt trước) và quy mô ngách (Lớn / Vừa / Nhỏ).
  • **Bán/tháng**: tổng doanh số ước tính/tháng (đã gộp theo ASIN cha để không cộng trùng biến thể) của các ASIN POD thuộc ngách trong khoảng tuổi listing đang chọn.
  • **ASIN POD**: số ASIN POD thuộc ngách (bỏ các ASIN AI loại vì lạc đề).
  • **Review TB**: số review trung bình của các ASIN trong ngách.
  • **Mới nổi**: số ASIN lên kệ ≤ 120 ngày và bán ≥ 50/tháng (mặc định; đổi được ở **Bộ lọc** → **Cách đếm**).
  • **Giá phổ biến**: giá trung vị của các ASIN trong ngách.
  • **% FBA** (bật trong menu cột hoặc lọc trong phễu): tỉ lệ ASIN giao qua kho Amazon (FBA) trong số ASIN biết hình thức giao hàng.
  • **Top bán chạy**: 3 ASIN POD bán chạy nhất của ngách (kèm số bán/tháng).
- Trong nút phễu **Bộ lọc**:
  • **Lên kệ trong** (**3 tháng** / **6 tháng** / **12 tháng** / **Mọi listing**, mặc định **12 tháng**): chỉ tính các ASIN mới lên kệ trong khoảng này vào Bán/tháng, Mới nổi, Top bán chạy và Xu hướng (thiếu ngày lên kệ thì ước tính từ mã ASIN).
  • Tab **Cài đặt**: đổi ngưỡng **Cách đếm** (Bán chạy, SP mới) và ngưỡng **Cách chấm Đánh giá**.

# C. CHI TIẾT NGÁCH (KHI BẤM VÀO 1 NGÁCH)
- Hàng thẻ KPI: **Tổng ASIN**, **POD · FBA**, **POD · FBM**, **Units/tháng** (số lượng bán được), **Sales/tháng** (tiền bán được), **Trung bình sales**, **Giá trung bình**. Bấm thẳng vào thẻ **POD · FBA** hoặc **POD · FBM** để lọc nhanh ASIN theo hình thức giao hàng.
- Nếu ở ngoài bảng **Khám phá ngách** đang chọn **Chủ yếu FBA** / **Chủ yếu FBM**, khi bấm vào ngách sẽ tự bật sẵn bộ lọc **POD-FBA** / **POD-FBM** bên trong (có thể bấm X trên chip lọc để xem lại tất cả).
- Chip **Tháng listing < 12 tháng** mặc định bật để ẩn listing lâu năm; bấm X trên chip để xem mọi tuổi listing.
- Bấm vào 1 ASIN để mở hộp thoại **Chi tiết ASIN** (xem mục E bên dưới). Có nút **Lưới / Bảng** và **Xuất Excel**.

# D. NEW RELEASES
- Bộ lọc **Tất cả / FBA / FBM** nằm ở thanh tiêu đề trên cùng, áp dụng chung khi bạn chuyển qua lại giữa các danh mục.
- Chọn ngày quét ở nút lịch (**Mới nhất** hoặc ngày cụ thể), hoặc bấm **+ Thêm danh mục** bằng link Amazon New Releases.
- Cột trái: tìm và lọc theo cây danh mục Amazon, tích chọn nhiều danh mục để đưa lên đầu hàng chờ quét; cột phải: xem dạng **Lưới / Bảng**, có nhãn **Mới vào top** cho ASIN mới xuất hiện so với lượt quét trước đó.
- Nguồn số liệu: lấy top 100 danh mục Hot New Releases trên Amazon kết hợp số liệu bán/BSR/review từ SellerSprite và phân loại POD bằng AI.

# E. CHI TIẾT ASIN (HỘP THOẠI KHI BẤM VÀO 1 SẢN PHẨM)
- Thanh tiêu đề xanh: mũi tên **< / >** để chuyển nhanh sang ASIN trước/sau; nút xoay tròn bên phải để **crawl lại số liệu mới nhất** riêng cho ASIN đó.
- Dải vàng (nếu hiện): cho biết hệ thống đang hiển thị bản số liệu mới hơn từ một lần quét/crawl lại gần nhất so với lượt bạn đang mở.
- Khối thông tin & ảnh: nút **ASIN** (copy mã), **Link** (copy link Amazon), **Amazon** (mở trang bán), **Ảnh** (mở ảnh gốc), cùng nút **Tải ảnh** / **Sao chép ảnh** dưới hình sản phẩm.
- Cách đọc các chỉ số chính:
  • **Sales/tháng**: ước tính số đơn bán/tháng của ASIN (hoặc cả nhóm biến thể nếu ghi "cả nhóm", lấy từ SellerSprite/Helium 10).
  • **Doanh thu**: ước tính doanh thu/tháng ($) = Sales/tháng × Giá.
  • **Growth MoM**: % tăng/giảm doanh số so với tháng trước (dương = đang tăng trưởng).
  • **Giá**: giá bán hiện tại trên Amazon ($).
  • **BSR**: thứ hạng bán chạy (Best Sellers Rank) trong ngành — số càng nhỏ bán càng mạnh.
  • **Rating**: điểm sao trung bình và tổng số review.
  • **Phôi / Chủ đề / Design**: phân loại chất liệu/kiểu dáng, chủ đề ngách và dạng thiết kế (Text, Art, Quote, Photo…) do AI gán.
  • **Lên kệ**: tháng/năm lên kệ và số ngày tuổi (nhãn **Mới lên kệ** khi ≤ 120 ngày — dấu hiệu sản phẩm mới nhưng đã có lực bán).
  • **Search**: vị trí xuất hiện khi quét (vd "relevance p1#58" = trang 1, vị trí thứ 58 theo Relevance).
  • **Cập nhật**: thời điểm và tên ngách của lần quét/crawl lại gần nhất đang hiển thị.
- **Lịch sử số liệu**: chuyển tab **Sales/tháng**, **BSR**, **Review**, **Giá** và khoảng **30 ngày / 90 ngày / 1 năm / Tất cả** để xem xu hướng theo ngày (cần tối thiểu 2 ngày có dữ liệu trong khoảng mới vẽ được biểu đồ; nếu thiếu hãy bấm nút xoay tròn để crawl lại hoặc chọn **Tất cả**).
- **Keyword**: danh sách từ khoá top kéo traffic cho ASIN:
  • **Org Rank**: hạng tự nhiên (SEO) trên trang tìm kiếm (số nhỏ = đứng đầu).
  • **SP Rank**: hạng quảng cáo Sponsored (cho biết đối thủ có đang chạy Ads từ khoá đó không).
  • **Search Volume**: lượt tìm kiếm/tháng của từ khoá.
  • **CPC**: giá thầu PPC gợi ý ($/click) — bấm tiêu đề cột để sắp xếp.

# F. KHÁM PHÁ STORE & YÊU CẦU QUÉT CÁ NHÂN
- **Khám phá store**: nhập link storefront Amazon hoặc Seller ID, chọn chế độ **Nhanh** (lấy mặt hàng chính) hoặc **Đầy đủ** (quét sâu & bung biến thể con).
- **Lọc cho yêu cầu cá nhân (Ngách của tôi & Khám phá store)**: hệ thống nới lọc rộng hơn luồng tự động — chỉ loại các sản phẩm chắc chắn là hàng xưởng/hãng lớn hoặc không có design, còn những mẫu AI phân vân (**unknown**) vẫn được giữ lại để tránh sót mẫu khi bạn tự đi tìm ngách/soi store.

# G. AI R&D
- Chọn store ở ô góc phải; màn hiện báo cáo mới nhất của store đó. Báo cáo do đội kỹ thuật chạy, trên màn chưa có nút chạy lượt mới.
- Danh sách ý bên trái chia 3 phần: **Store đang bán**, **Ngách mới cho phôi của store**, **Thêm phôi cho ngách đang win**. Khi có đợt AI mới thì ngay dưới phần đó có thêm **Cần duyệt** (màu vàng): các cặp AI bỏ dù số liệu tốt; bấm vào để đọc lý do, thấy bỏ oan thì bấm **Bỏ oan, cho AI xét lại**, đồng ý thì không cần bấm gì, xem hết thì bấm **Đã duyệt xong, ẩn mục này**. Bấm một cặp để xem chi tiết bên phải (trên điện thoại thì mở ra thay danh sách): kết luận và lý do, bốn ô **Store đã bán được chưa**, **Khách có tìm không**, **Còn ít người bán không**, **Giá**, rồi **Mẫu của mình khác gì**, **Nên làm gì**, **Rủi ro**, cuối cùng là số liệu chứng minh.
- Kết luận của ý mới: **Nên làm** (store đã bán được kiểu này và còn ít người bán), **Test nhỏ** (có phần yếu, chỉ nên thử một mẫu). Nên làm không phải là chắc thắng: đo trên 7 store, mẫu đầu tiên ở một ngách mới như vậy win khoảng 6 trên 10. Nhãn nói mức chắc chắn, không nói làm cái nào trước. Cặp đang bán có nhãn **Dịp một lần, không thêm mẫu** là dịp không lặp lại (như 250 năm lập quốc Mỹ): bán nốt, không vẽ thêm. Ý chưa đủ căn cứ nằm trong danh sách đã loại, không kèm kế hoạch.
- **Còn ít người bán** tính theo số mẫu trong dữ liệu quét và trang đầu Amazon; Amazon thật có nhiều hơn số quét được.
- **Mẫu đang bán trên Amazon**: mẫu cùng phôi với store, dùng để xem cạnh tranh. **Tham khảo để redesign**: mẫu bán từ 50 cái/tháng để xem có vẽ lại lên phôi của mình được không, gồm mẫu cùng loại món (khác chất liệu hoặc ngách sát bên) và mẫu phôi khác nhưng đúng ngách; khối này không tính điểm. Trên thẻ mẫu, "50+ bought/tháng" là nhãn "50+ bought in past month" của Amazon; số màu đen kèm chữ "cả nhóm" là số bán của cả nhóm biến thể, không phải riêng mẫu đó. Nhãn **Mới** là mẫu lên kệ trong 120 ngày.
- **Mẫu của mình khác gì**: hai ý đầu do AI xem ảnh mẫu trên Amazon và đọc lời khách, hai ý sau là AI đề xuất, chưa bán thử.
- **Mẫu có lãi mà hết hoặc sắp hết hàng** (bấm để mở, nằm ngay dưới phần tóm tắt; chỉ có khi store có mẫu như vậy và báo cáo lập từ 28/12/2026): lấy tồn FBA và AWD của màn Kế toán. Phần đầu là mẫu nên nhập ngay vì đã hết hoặc còn dưới 45 ngày bán theo tháng thường; mẫu có in năm thì nhập bản năm mới. Phần sau là mẫu hết trước Noel và chỉ mới thấy bán cuối năm: để mùa sau nhập nhiều hơn. Thẻ của cặp đang bán cũng ghi tồn kho ở ô **Store đã bán được chưa**. Số tồn là của ngày ghi trên báo cáo, muốn số hôm nay thì xem màn Kế toán.
- **Mẫu bán tốt** = số mẫu trên Amazon bán từ 50 cái/tháng. **Lượt tìm tháng thường** = lượt tìm ngoài mùa lễ.
- **Cộng cả nhóm từ khóa** (store có mức riêng, hiện là MALFIRST): cộng mọi từ khóa "ngách + tên món" và mọi từ khóa "ngách + quà", theo số Helium 10 lúc tra. Mục **Lượt tìm của khách** liệt kê từng từ khóa đã cộng kèm ngày tra và dòng tổng; bấm **Xem đủ … từ khóa** để mở hết. Đạt mức của một trong hai nhóm thì ô **Khách có tìm không** là Đạt. Số tra vào mùa lễ cao hơn ngày thường.
`;
