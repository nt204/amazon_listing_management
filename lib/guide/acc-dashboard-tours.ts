import type { GuideAction, GuideTour } from "@/lib/guide/types";

// Kịch bản hướng dẫn màn Kế toán · Dashboard (Overview). Viết theo skill .claude/skills/guided-tour (SKILL.md + accounting.md).
// Đối chiếu code 2026-11-30: components/accounting/accounting-dashboard-view.tsx, top-selling-products.tsx,
// accounting-freshness.tsx, lib/accounting/dashboard-db.ts, dashboard-totals.ts, fba-daily-db.ts.
// Lưu ý khi sửa:
// - Thẻ KPI KHÔNG tô đỏ theo ngưỡng; chỉ số âm (Profit, Margin) mới đỏ. Ngưỡng Margin < 15% / TACOS > 30% chỉ ở 2 bảng
//   Team Performance và Stores Performance.
// - Menu thả xuống (store, so sánh) tự đóng khi bấm ra ngoài (kể cả nút "Tiếp" của tour) → mỗi bước cần menu đều mở lại
//   bằng ensure "on" (aria-expanded), cleanup đóng bằng ensure "off".
// - Không bấm dòng store / team / tiêu đề Dashboard: đổi bộ lọc store của người dùng (lưu lại cho lần sau).

export const ACC_DASHBOARD_GUIDE_PAGE = "acc-dashboard";

const wait = (ms: number): GuideAction => ({ type: "wait", ms });
const openStoreMenu: GuideAction[] = [{ type: "click", target: "acc-dash-store-toggle", ensure: "on" }, wait(300)];
const openTeamFlyout: GuideAction[] = [
  ...openStoreMenu,
  { type: "click", target: "acc-dash-team-flyout-btn", ensure: "on" },
  wait(300),
];
const closeStoreMenu: GuideAction = { type: "click", target: "acc-dash-store-toggle", ensure: "off", ifPresent: true };
const openCompareMenu: GuideAction[] = [{ type: "click", target: "acc-dash-compare-toggle", ensure: "on" }, wait(300)];
const closeCompareMenu: GuideAction = { type: "click", target: "acc-dash-compare-toggle", ensure: "off", ifPresent: true };

export const ACC_DASHBOARD_TOURS: GuideTour[] = [
  {
    id: "acc-dash-overview",
    page: ACC_DASHBOARD_GUIDE_PAGE,
    kind: "main",
    title: "Đọc nhanh kết quả kỳ này",
    summary: "Chọn store / team → chọn khoảng ngày → đọc Revenue, Profit, Margin → biểu đồ → kết quả từng store.",
    whenToUse:
      "Người mới, hỏi cách dùng Dashboard kế toán, bắt đầu từ đâu, xem doanh thu lợi nhuận tháng này, lọc store / team, chọn ngày, Profit tính thế nào, Margin TACOS ACOS là gì.",
    cleanup: [closeStoreMenu],
    steps: [
      {
        target: "acc-dash-store-menu",
        title: "Chọn phạm vi xem",
        body: "<b>All</b> là mọi store bạn được xem. <b>Store</b> để xem riêng 1 store, <b>Team</b> để cộng các store của 1 team.",
        before: openStoreMenu,
        side: "bottom",
      },
      {
        target: "acc-dash-date-picker",
        title: "Chọn khoảng ngày",
        body: "Mở trang mặc định là <b>This month</b>. Có sẵn Today, Last week, Last month, This year, All…",
        before: [closeStoreMenu],
        side: "bottom",
      },
      {
        target: "acc-dash-latest-date",
        title: "Số có tới ngày nào",
        body: "<b>Cập nhật đến</b> là ngày mới nhất đã có số. Chọn quá ngày này thì trang tự cắt về mốc đó.",
        side: "bottom",
        optional: true,
      },
      {
        target: "acc-dash-kpi-revenue",
        title: "Revenue và Orders",
        body: "Doanh thu và số đơn của phạm vi, khoảng ngày đang chọn. Nhãn % bên dưới là mức tăng giảm so với kỳ so sánh.",
        side: "bottom",
      },
      {
        target: "acc-dash-kpi-profit",
        title: "Profit sau mọi chi phí",
        body: "Profit = Revenue trừ Ads, Base cost, phí Amazon, thuế, promotion và return. Số âm hiện màu đỏ.",
        side: "bottom",
      },
      {
        target: "acc-dash-kpi-margin",
        title: "Margin, TACOS, ACOS",
        body: "Margin = Profit / Revenue, TACOS = Ad Spend / Revenue. ACOS chỉ chia cho doanh thu đến từ quảng cáo.",
        side: "bottom",
      },
      {
        target: "acc-dash-trend-chart",
        title: "Biểu đồ Revenue & Profit",
        body: "Xanh dương là Revenue, xanh lá là Profit. Phần Profit dưới $0 tô đỏ để thấy ngay ngày lỗ.",
        side: "top",
      },
      {
        target: ["acc-dash-store-first-row", "acc-dash-stores-table"],
        title: "Kết quả từng store",
        body: "Bảng tách số theo store và kênh FBA / FBM. Bấm một dòng để cả Dashboard chỉ xem store đó.",
        side: "top",
      },
    ],
  },
  {
    id: "acc-dash-store-perf",
    page: ACC_DASHBOARD_GUIDE_PAGE,
    kind: "main",
    title: "Tìm store lỗ, tốn ads",
    summary: "Đọc ô đỏ ở Stores Performance → lọc SKU Win / Test → xem SKU lỗ nhiều nhất ở Top Products.",
    whenToUse:
      "Store nào lỗ, store nào margin thấp, tốn ads, TACOS cao, so sánh các store, SKU Win SKU Test lãi hay lỗ, SKU nào lỗ nhiều nhất, sản phẩm bán chạy.",
    steps: [
      {
        target: "acc-dash-stores-table",
        title: "Bảng Stores Performance",
        body: "Mỗi dòng là 1 store theo kênh, gom theo team FBA 1, FBA 2, FBM. Store chạy cả FBA và FBM tách thành 2 dòng.",
        side: "top",
      },
      {
        target: ["acc-dash-store-first-row", "acc-dash-stores-table"],
        title: "Ô đỏ cần xem ngay",
        body: "Margin dưới <b>15%</b> hoặc TACOS trên <b>30%</b> hiện chữ đỏ. Dấu cảnh báo vàng: store có chi ads mà không có doanh thu.",
        side: "bottom",
      },
      {
        target: "acc-dash-store-sort-profit",
        title: "Xếp theo cột",
        body: "Bấm tiêu đề cột để xếp giảm dần, bấm lần nữa để đảo chiều. Bấm cột <b>Store</b> thì về All và gom lại theo team.",
        side: "bottom",
        optional: true,
      },
      {
        target: "acc-dash-stores-table",
        title: "Chỉ SKU Win",
        body: "<b>Win</b> chỉ cộng SKU FBA trạng thái Phát triển trong Bảng mã, FBM tính toàn bộ. Chỉ bảng này đổi, thẻ KPI giữ nguyên.",
        before: [{ type: "click", target: "acc-dash-sku-win", ensure: "on", undo: "acc-dash-sku-all" }, wait(600)],
        side: "top",
      },
      {
        target: "acc-dash-stores-table",
        title: "Chỉ SKU Test",
        body: "<b>Test</b> chỉ cộng SKU FBA trạng thái Test trong Bảng mã, không tính FBM. Dùng để xem SKU thử nghiệm đang lãi hay lỗ.",
        before: [{ type: "click", target: "acc-dash-sku-test", ensure: "on", undo: "acc-dash-sku-all" }, wait(600)],
        side: "top",
      },
      {
        target: "acc-dash-top-products",
        title: "SKU lỗ nhiều nhất",
        body: "Tab <b>Loss</b> liệt kê SKU có Profit âm nhất trong phạm vi đang xem. Bấm <b>Xem thêm</b> để mở tới 10 dòng.",
        before: [{ type: "click", target: "acc-dash-top-tab-loss", ensure: "on", undo: "acc-dash-top-tab-profit" }, wait(500)],
        side: "top",
      },
    ],
  },
  {
    id: "acc-dash-trend-compare",
    page: ACC_DASHBOARD_GUIDE_PAGE,
    kind: "extra",
    title: "So sánh với kỳ trước",
    summary: "Đổi gộp Ngày / Tuần / Tháng, bật so sánh Kỳ trước hoặc Năm trước để có đường nét đứt và % tăng giảm.",
    whenToUse:
      "So sánh tháng trước, tuần trước, cùng kỳ năm ngoái, YoY, xem biểu đồ theo tuần theo tháng, đường nét đứt là gì, % tăng giảm trên thẻ.",
    cleanup: [closeCompareMenu],
    steps: [
      {
        target: "acc-dash-granularity",
        title: "Gộp Ngày, Tuần, Tháng",
        body: "Biểu đồ tự chọn cách gộp theo khoảng ngày, bấm để đổi. Tuần tính Chủ nhật đến thứ Bảy như lịch Amazon.",
        side: "bottom",
        optional: true,
      },
      {
        target: "acc-dash-compare-menu",
        title: "Chọn kỳ so sánh",
        body: "Kỳ trước đổi theo khoảng ngày: Hôm qua, Tuần trước, Tháng trước. <b>Năm trước</b> là cùng khoảng ngày năm ngoái.",
        before: openCompareMenu,
        side: "left",
      },
      {
        target: "acc-dash-trend-chart",
        title: "Đường nét đứt",
        body: "Khi bật so sánh, đường nét đứt là số của kỳ so sánh. Rê chuột vào một ngày để xem hai kỳ cạnh nhau.",
        before: [
          ...openCompareMenu,
          { type: "click", target: "acc-dash-compare-yoy", ensure: "on", undo: true, ifPresent: true },
          wait(800),
        ],
        side: "top",
      },
      {
        target: "acc-dash-kpi-grid",
        title: "% tăng giảm trên thẻ",
        body: "Mỗi thẻ hiện mức thay đổi so với kỳ so sánh. Margin, TACOS, ACOS tính chênh lệch điểm %, không phải tỷ lệ.",
        side: "bottom",
      },
      {
        target: "acc-dash-compare-toggle",
        title: "Tắt so sánh",
        body: "Lựa chọn được nhớ cho lần mở sau. Bấm lại mục đang tích trong menu để tắt so sánh.",
        side: "bottom",
      },
    ],
  },
  {
    id: "acc-dash-team-perf",
    page: ACC_DASHBOARD_GUIDE_PAGE,
    kind: "extra",
    title: "Kết quả theo team",
    summary: "Đọc bảng Team Performance, chọn xem riêng 1 team, quay về All.",
    whenToUse: "Xem kết quả theo team, team nào tốt nhất, FBA 1 FBA 2 FBM, chỉ xem số của team mình, quay về tất cả store.",
    cleanup: [closeStoreMenu],
    steps: [
      {
        target: "acc-dash-team-table",
        title: "Bảng Team Performance",
        body: "Cộng số các store theo team FBA 1, FBA 2, FBM. Margin dưới <b>15%</b> hoặc TACOS trên <b>30%</b> hiện chữ đỏ.",
        side: "left",
      },
      {
        target: "acc-dash-team-table",
        title: "Bấm dòng team",
        body: "Bấm một dòng team để cả Dashboard chỉ tính store của team đó. Team bạn không có quyền xem thì không bấm được.",
        side: "left",
      },
      {
        target: "acc-dash-team-flyout",
        title: "Hoặc chọn trong menu",
        body: "Menu <b>Team</b> cho cùng kết quả: thẻ KPI, biểu đồ và bảng store chỉ còn store của team.",
        before: openTeamFlyout,
        side: "right",
      },
      {
        target: "acc-dash-title-reset",
        title: "Về All",
        body: "Bấm chữ <b>Dashboard</b> để bỏ lọc store, team. Lựa chọn store được nhớ cho lần mở sau.",
        before: [closeStoreMenu],
        side: "bottom",
      },
    ],
  },
  {
    id: "acc-dash-data-freshness",
    page: ACC_DASHBOARD_GUIDE_PAGE,
    kind: "extra",
    title: "Số đã cập nhật tới đâu",
    summary: "Xem giờ nạp dữ liệu, ngày có số mới nhất, store đang thiếu số và lúc nào nên tải lại.",
    whenToUse:
      "Sao chưa có số hôm qua, dữ liệu cập nhật đến ngày nào, mấy giờ có số, store nào thiếu số, số bị trễ, khi nào crawl, tải lại trang.",
    steps: [
      {
        target: "acc-freshness",
        title: "Giờ nạp dữ liệu",
        body: "<b>Dữ liệu</b> là giờ nạp số mới nhất của store, kênh đang xem (giờ Việt Nam). <b>Tồn</b> là giờ chụp tồn kho.",
        side: "bottom",
      },
      {
        target: "acc-dash-latest-date",
        title: "Ngày có số mới nhất",
        body: "Ngày mới nhất mà store nhanh nhất đã có số. Nhãn màu vàng nghĩa là khoảng ngày bạn chọn đã bị cắt về mốc này.",
        side: "bottom",
      },
      {
        target: "acc-dash-data-lag",
        title: "Store đang thiếu số",
        body: "Dòng vàng cuối trang liệt kê store chưa có số tới ngày đó. Tổng của các store này trong kỳ đang thiếu.",
        side: "top",
        optional: true,
      },
      {
        target: "acc-dash-refresh-btn",
        title: "Tải lại sau giờ crawl",
        body: "Crawl kế toán chạy 16:10, chạy bù 17:20 và 18:05 mỗi ngày. Sau các mốc đó bấm nút này để tải lại số.",
        side: "bottom",
      },
    ],
  },
];
