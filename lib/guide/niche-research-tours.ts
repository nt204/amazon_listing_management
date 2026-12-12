import type { GuideAction, GuideTour } from "@/lib/guide/types";

// Kịch bản hướng dẫn mục Nghiên cứu ngách (Khám phá ngách, Chi tiết ngách, New Releases).

export const NICHE_RESEARCH_GUIDE_PAGE = "niche-research";

const openFilters: GuideAction[] = [
  { type: "click", target: "niche-filter-btn", ensure: "on" },
  { type: "wait", ms: 200 },
];
const closeFilters: GuideAction = {
  type: "click",
  target: "niche-filter-btn",
  ensure: "off",
  ifPresent: true,
};
const goExplore: GuideAction[] = [
  { type: "click", target: "nav-niche-explore", ifPresent: true },
  { type: "click", target: "niche-detail-back", ifPresent: true },
  { type: "wait", ms: 250 },
];
const goDetail: GuideAction[] = [
  { type: "click", target: "nav-niche-explore", ifPresent: true },
  { type: "wait", ms: 200 },
  { type: "click", target: "niche-first-row", ifPresent: true },
  { type: "wait", ms: 350 },
];
const goNewReleases: GuideAction[] = [
  { type: "click", target: "nav-niche-newreleases", ifPresent: true },
  { type: "wait", ms: 300 },
];

export const NICHE_RESEARCH_TOURS: GuideTour[] = [
  {
    id: "niche-quick-filter",
    page: NICHE_RESEARCH_GUIDE_PAGE,
    kind: "main",
    title: "Tìm và lọc ngách nhanh",
    summary: "Mở Khám phá ngách → tìm ngách → lọc Nhóm & FBA/FBM → Bộ lọc → xem chi tiết.",
    whenToUse:
      "Người mới, cách tìm ngách, lọc theo nhóm, lọc FBA FBM, lên kệ 3 6 12 tháng, lọc chỉ số quy mô, cạnh tranh, % FBA.",
    cleanup: [closeFilters],
    steps: [
      {
        target: "niche-search-input",
        title: "Tìm theo tên ngách",
        body: "Gõ từ khoá hoặc tên ngách (vd <b>wife</b>, <b>dogs</b>) để lọc ngay danh sách bên dưới.",
        before: [...goExplore, closeFilters],
        side: "bottom",
      },
      {
        target: "niche-group-select",
        title: "Lọc theo nhóm ngách",
        body: "Chọn nhóm chủ đề (vd <b>PEOPLE</b>, <b>ANIMALS/PETS</b>) hoặc để <b>Mọi nhóm</b>.",
        side: "bottom",
      },
      {
        target: "niche-fulfillment-select",
        title: "Lọc Chủ yếu FBA / FBM",
        body: "Chọn <b>Chủ yếu FBA</b> hoặc <b>Chủ yếu FBM</b>. Khi bấm vào ngách, bên trong cũng tự lọc theo lựa chọn này.",
        side: "bottom",
      },
      {
        target: "niche-filter-panel",
        title: "Lọc tuổi listing & chỉ số",
        body: "Chỉnh <b>Lên kệ trong</b> (3/6/12 tháng), nhập khoảng chỉ số, hoặc sang tab <b>Cài đặt</b> để đổi ngưỡng chấm điểm.",
        before: openFilters,
        side: "bottom",
      },
      {
        target: "niche-table",
        title: "Xem bảng và chi tiết ngách",
        body: "Bấm tiêu đề cột để sắp xếp theo <b>Bán/tháng</b>, <b>Mới nổi</b>, <b>Review TB</b>… Bấm vào 1 dòng để xem toàn bộ ASIN.",
        before: [closeFilters],
        side: "top",
      },
    ],
  },
  {
    id: "niche-detail-guide",
    page: NICHE_RESEARCH_GUIDE_PAGE,
    kind: "extra",
    title: "Tìm và lọc ASIN trong ngách",
    summary: "Vào chi tiết ngách → tìm ASIN/tên → Bộ lọc (FBA/FBM, phôi) → Lưới / Bảng.",
    whenToUse:
      "Đang ở trong chi tiết ngách, lọc ASIN bên trong, lọc FBA FBM chi tiết, đổi Lưới Bảng.",
    cleanup: [{ type: "click", target: "niche-detail-filter-btn", ensure: "off", ifPresent: true }],
    steps: [
      {
        target: "niche-detail-search",
        title: "Tìm ASIN hoặc tên sản phẩm",
        body: "Nhập mã ASIN, tên sản phẩm hoặc thương hiệu để lọc nhanh trong ngách đang mở.",
        before: goDetail,
        side: "bottom",
      },
      {
        target: "niche-detail-filter-btn",
        title: "Mở bộ lọc chi tiết ASIN",
        body: "Bấm nút phễu để lọc theo <b>FBA / FBM</b>, <b>Ngách</b>, <b>Phôi</b>, <b>Tháng listing</b>, giá, sales và review.",
        side: "bottom",
      },
      {
        target: "niche-detail-view-toggle",
        title: "Đổi chế độ Lưới / Bảng",
        body: "Chọn <b>Lưới</b> để xem ảnh lớn hoặc <b>Bảng</b> để đối chiếu nhiều cột chỉ số cùng lúc.",
        side: "bottom",
      },
      {
        target: "niche-detail-results",
        title: "Bấm ASIN xem chi tiết",
        body: "Bấm vào bất kỳ sản phẩm nào để mở hộp thoại xem lịch sử biến động, từ khoá top và tải ảnh.",
        side: "top",
      },
    ],
  },
  {
    id: "niche-new-releases-guide",
    page: NICHE_RESEARCH_GUIDE_PAGE,
    kind: "extra",
    title: "Xem và lọc New Releases",
    summary: "Vào New Releases → lọc FBA/FBM → chọn ngày → chọn danh mục → đổi Lưới / Bảng.",
    whenToUse:
      "Màn New Releases, lọc FBA FBM New Releases, chọn danh mục Amazon Hot New Releases.",
    cleanup: [{ type: "wait", ms: 0 }],
    steps: [
      {
        target: "nr-fulfillment-filter",
        title: "Lọc theo FBA / FBM",
        body: "Bộ lọc ở thanh trên cùng áp dụng chung cho mọi danh mục khi bạn bấm chuyển qua lại.",
        before: goNewReleases,
        side: "bottom",
      },
      {
        target: "nr-date-picker",
        title: "Chọn ngày quét dữ liệu",
        body: "Mặc định xem bản <b>Mới nhất</b>; bấm vào đây để xem lại dữ liệu các ngày quét trước.",
        side: "bottom",
      },
      {
        target: "nr-categories",
        title: "Chọn danh mục Amazon",
        body: "Tìm hoặc bấm mở từng Department ở cột trái để xem top ASIN POD mới nổi của danh mục đó.",
        side: "right",
      },
      {
        target: "nr-view-toggle",
        title: "Đổi chế độ Lưới / Bảng",
        body: "Chuyển <b>Lưới</b> hoặc <b>Bảng</b>; bấm vào thẻ sản phẩm để xem lịch sử và từ khoá chi tiết.",
        side: "bottom",
      },
    ],
  },
  {
    id: "niche-metrics-guide",
    page: NICHE_RESEARCH_GUIDE_PAGE,
    kind: "extra",
    title: "Đọc các chỉ số bảng ngách",
    summary: "Giải thích 4 thẻ KPI trên cùng và ý nghĩa Đánh giá, Bán/tháng, Mới nổi.",
    whenToUse:
      "Đọc chỉ số, Bán/tháng từ đâu, Đánh giá Tốt Trung bình là gì, Mới nổi là gì, ASIN POD đếm thế nào.",
    cleanup: [closeFilters],
    steps: [
      {
        target: "niche-kpi-row",
        title: "4 thẻ KPI tổng quan",
        body: "<b>Số ngách</b> khớp bộ lọc; <b>ASIN POD</b> đếm không trùng giữa các ngách; <b>Giá trung bình / trung vị</b> tính trên cột Giá phổ biến.",
        before: [...goExplore, closeFilters],
        side: "bottom",
      },
      {
        target: "niche-col-verdict",
        title: "Cột Đánh giá ngách",
        body: "Chấm Tốt / Trung bình theo 4 tiêu chí: Top 3 chiếm ≤ %, Review top 10 ≤, % ASIN Mới nổi ≥ và Xu hướng so lượt trước ≥.",
        side: "bottom",
      },
      {
        target: "niche-col-sales",
        title: "Cột Bán/tháng",
        body: "Tổng sales ước tính/tháng (gộp theo ASIN cha, không trùng biến thể) của các ASIN POD lên kệ trong khoảng tuổi listing đang chọn.",
        side: "bottom",
      },
      {
        target: "niche-col-new",
        title: "Cột Mới nổi",
        body: "Số ASIN lên kệ ≤ 120 ngày nhưng đã bán ≥ 50/tháng — dấu hiệu ngách vẫn còn cơ hội cho sản phẩm mới.",
        side: "bottom",
      },
    ],
  },
  {
    id: "niche-asin-detail-guide",
    page: NICHE_RESEARCH_GUIDE_PAGE,
    kind: "extra",
    title: "Đọc các chỉ số Chi tiết ASIN",
    summary: "Mở Chi tiết ASIN → giải thích 6 chỉ số chính, thông tin mẫu, biểu đồ lịch sử và Keyword.",
    whenToUse:
      "Đọc chỉ số ASIN, Chi tiết ASIN, Growth MoM, BSR, Org Rank SP Rank CPC, Lịch sử số liệu ASIN.",
    cleanup: [{ type: "wait", ms: 0 }],
    steps: [
      {
        target: "asin-detail-kpis",
        title: "6 chỉ số chính của ASIN",
        body: "<b>Sales/tháng</b> & <b>Doanh thu</b> (cả nhóm nếu có biến thể); <b>Growth MoM</b> (% tăng/giảm tháng); <b>Giá</b>; <b>BSR</b> (càng nhỏ càng mạnh); <b>Rating</b>.",
        before: [
          { type: "click", target: "nav-niche-explore", ifPresent: true, unlessVisible: "asin-detail-kpis" },
          { type: "wait", ms: 200 },
          { type: "click", target: "niche-first-row", ifPresent: true, unlessVisible: "asin-detail-kpis" },
          { type: "wait", ms: 300 },
          { type: "click", target: "niche-first-asin", ifPresent: true, unlessVisible: "asin-detail-kpis" },
          { type: "wait", ms: 300 },
        ],
        side: "bottom",
      },
      {
        target: "asin-detail-meta",
        title: "Thông tin mẫu & vị trí",
        body: "Xem <b>Phôi</b>, <b>Design</b>, <b>Chủ đề</b>, <b>Lên kệ</b> (ngày tuổi) và <b>Search</b> (vd p2#37 = trang 2 vị trí 37 lúc quét).",
        side: "bottom",
      },
      {
        target: "asin-detail-history",
        title: "Biểu đồ lịch sử số liệu",
        body: "Theo dõi biến động <b>Sales/tháng</b>, <b>BSR</b>, <b>Review</b>, <b>Giá</b> theo 30 ngày / 90 ngày / 1 năm / Tất cả (cần ≥ 2 ngày có số).",
        side: "top",
      },
      {
        target: "asin-detail-keywords",
        title: "Bảng Keyword của ASIN",
        body: "<b>Org Rank</b> là hạng tự nhiên (SEO), <b>SP Rank</b> là hạng quảng cáo (Ads), kèm <b>Search Volume</b> và <b>CPC</b> gợi ý.",
        side: "top",
      },
    ],
  },
];
