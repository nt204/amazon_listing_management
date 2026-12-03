// Tiêu chí SKU WIN (bảng "TIÊU CHÍ SKU WIN" của team, chốt 2026-12-03). Dùng chung cho giao diện KQKD SKU
// và tin nhắc đánh giá Lark — không import server-only.
//
// - Đếm tháng từ SAU tháng listing, test tối đa 4 tháng: lô listing T7 đánh giá trong T10 (tháng thứ 3)
//   và T11 (tháng thứ 4, hạn chót). Không có tháng thứ 5.
// - Qua hạn chót mà SKU vẫn để Test: tháng kế tiếp (lô T7 → T12) hệ thống tự đánh giá theo tiêu chí dưới đây
//   và ghi vào Bảng mã (lib/accounting/sku-auto-eval.ts). Người đã điền trước thì giữ nguyên.
// - (Chỉ tiêu "chốt ≥ 50% lô ở tháng thứ 3" tạm bỏ theo yêu cầu 2026-12-03.)
// - WIN khi CỘNG DỒN từ tháng listing tới tháng đánh giá đạt cả 3: Sale > 30, ROI > 50%, Profit > $50.
//   ROI = Profit / Basecost (giá vốn lô × số đã bán), cùng công thức cột ROI của bảng SKU Testing.
// - HOẶC SKU đã đi hàng từ 2 lần (2 lô) trở lên → WIN luôn, không cần xét 3 chỉ số (yêu cầu 2026-12-03).
//   1 lần đi hàng = 1 lô (tên lô; lô tách nhiều shipment Amazon vẫn là 1 lần), như lotNameOf ở lib/fulfill/lot-state.ts.

export const SKU_WIN_CRITERIA = {
  /** Tổng số bán cộng dồn phải LỚN HƠN */
  minSales: 30,
  /** ROI cộng dồn phải LỚN HƠN (0.5 = 50%) */
  minRoi: 0.5,
  /** Profit cộng dồn phải LỚN HƠN ($) */
  minProfit: 50,
  /** Đi hàng từ chừng này lần (lô) trở lên → WIN luôn */
  autoWinLots: 2,
} as const;

/** Tháng listing + 3 = tháng thứ 3 (bắt đầu đánh giá) */
export const EVAL_FIRST_OFFSET = 3;
/** Tháng listing + 4 = tháng thứ 4 (hạn chót, chốt hết) */
export const EVAL_LAST_OFFSET = 4;
/** Tháng listing + 5: hệ thống tự đánh giá các SKU còn Test của lô */
export const EVAL_AUTO_OFFSET = EVAL_LAST_OFFSET + 1;

/** Kết quả ghi vào Bảng mã */
export const WIN_STATUS_LABEL = "Phát triển";
export const LOSS_STATUS_LABEL = "Hủy";
export const TEST_STATUS_LABEL = "Test";
export const SKU_EVAL_STATUSES = [TEST_STATUS_LABEL, WIN_STATUS_LABEL, LOSS_STATUS_LABEL] as const;

/** Trạng thái Bảng mã đã chốt đánh giá (Phát triển / Hủy); trống hoặc Test = chưa */
export function isDecidedStatus(status: string | null | undefined) {
  const s = (status || "").normalize("NFC").trim().toLowerCase();
  return s === WIN_STATUS_LABEL.toLowerCase() || s === LOSS_STATUS_LABEL.toLowerCase();
}

/** "YYYY-MM" + n tháng */
export function addMonthsYm(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Số liệu cộng dồn của SKU trong thời gian test (từ tháng listing tới `to`) */
export interface SkuWinWindow {
  /** YYYY-MM tháng listing */
  from: string;
  /** YYYY-MM tháng cuối được cộng (tháng đánh giá, hoặc tháng hiện tại nếu chưa đánh giá; tối đa tháng thứ 4) */
  to: string;
  /** Số tháng đã cộng, tính cả tháng listing */
  months: number;
  quantity: number;
  profit: number;
  /** Giá vốn lô × số đã bán; null khi chưa có giá vốn lô (chưa có lô đi hàng) */
  basecost: number | null;
  /** Profit / Basecost; null khi chưa tính được */
  roi: number | null;
  /** Số lần đi hàng (số lô, mọi thời điểm) */
  lot_count: number;
}

/**
 * Tháng cuối của khoảng cộng dồn: tháng đánh giá nếu SKU đã chốt (có ghi tháng đánh giá), không thì tháng hiện tại;
 * luôn nằm trong [tháng listing, tháng thứ 4 = listing + 4].
 */
export function winWindowEnd(listingMonth: string, evalMonth: string | null, decided: boolean, currentMonth: string) {
  const cap = addMonthsYm(listingMonth, EVAL_LAST_OFFSET);
  let end = decided && evalMonth ? evalMonth : currentMonth;
  if (end > cap) end = cap;
  if (end < listingMonth) end = listingMonth;
  return end;
}

export function monthsBetween(from: string, to: string) {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return ty * 12 + tm - (fy * 12 + fm) + 1;
}

export interface SkuWinCheck {
  sales: boolean;
  profit: boolean;
  /** null = chưa có giá vốn để tính ROI */
  roi: boolean | null;
  /** Đã đi hàng từ 2 lần trở lên */
  lots: boolean;
  /** WIN: đạt cả 3 chỉ số, hoặc đi hàng từ 2 lần. Thiếu giá vốn (và chưa đủ 2 lần đi hàng) thì chưa kết luận → false */
  pass: boolean;
}

export function checkSkuWin(w: Pick<SkuWinWindow, "quantity" | "profit" | "roi" | "lot_count">): SkuWinCheck {
  const sales = w.quantity > SKU_WIN_CRITERIA.minSales;
  const profit = w.profit > SKU_WIN_CRITERIA.minProfit;
  const roi = w.roi == null ? null : w.roi > SKU_WIN_CRITERIA.minRoi;
  const lots = w.lot_count >= SKU_WIN_CRITERIA.autoWinLots;
  return { sales, profit, roi, lots, pass: lots || (sales && profit && roi === true) };
}

