// Chú thích công thức hiện ở tên cột và thẻ Dashboard. Đổi công thức ở calc.ts thì sửa cả ở đây.

export const SHOPIFY_FORMULAS = {
  revenue: "Tổng Amount của các giao dịch Charge, tính theo ngày giao dịch (giờ của store).",
  units: "Số lượng bán, tính một lần ở lần thu tiền đầu tiên của đơn. Không tính Tip.",
  adsFee: "Tổng chi phí quảng cáo lấy từ Meta (xem ở Import → Ads), ghi số âm. Ngày tính theo giờ của tài khoản quảng cáo.",
  baseCost: "Tổng NetPrice ở Import → Basecost, ghép theo mã đơn, ghi số âm. Đơn chưa nhập ở đây thì lấy giá xưởng đã nhập bên Accounting FBM. Gồm cả hàng gửi lại (RS-…, …R1). Trừ vào ngày thu tiền đầu tiên của đơn.",
  shopifyFee: "Tổng cột Fee của mọi giao dịch, ghi số âm.",
  refund: "Tổng Amount của các giao dịch Refund (số âm), tính theo ngày hoàn tiền.",
  profit: "Revenue + Ads Fee + Base Cost + Shopify Fee + Refund (các khoản chi là số âm). Chưa gồm thuế sàn và điều chỉnh.",
} as const;
export type ShopifyFormulaKey = keyof typeof SHOPIFY_FORMULAS;

/** Tỷ lệ: cùng công thức bên Amazon (lib/accounting/dashboard-totals.ts). Dòng tổng tính lại từ số tổng, không lấy trung bình các dòng. */
export const RATIO_FORMULAS = {
  margin: "Profit ÷ Revenue.",
  roi: "Profit ÷ Base Cost. Để trống khi chưa có base cost.",
  tacos: "Ads Fee ÷ Revenue. Để trống khi chưa có chi phí ads.",
  acos: "Ads Fee ÷ doanh thu Meta ghi nhận cho quảng cáo. Để trống khi không có doanh thu từ quảng cáo.",
} as const;
export type ShopifyRatioKey = keyof typeof RATIO_FORMULAS;
export interface RatioBase { revenue: number; adsFee: number; adsRevenue: number; baseCost: number; profit: number }

/** null = chưa đủ số liệu để tính. */
export function shopifyRatios(t: RatioBase): Record<ShopifyRatioKey, number | null> {
  return {
    margin: t.revenue > 0 ? t.profit / t.revenue : null,
    roi: t.baseCost > 0 ? t.profit / t.baseCost : null,
    tacos: t.revenue > 0 && t.adsFee > 0 ? t.adsFee / t.revenue : null,
    acos: t.adsRevenue > 0 && t.adsFee > 0 ? t.adsFee / t.adsRevenue : null,
  };
}

const SPLIT = "Đơn nhiều SKU thì chia theo giá × số lượng của từng dòng.";
export const SKU_FORMULAS = {
  revenue: `Tiền thu (Charge) của các đơn có SKU này. ${SPLIT}`,
  units: "Số lượng bán của SKU, tính một lần ở lần thu tiền đầu tiên của đơn. Không tính Tip.",
  adsFee: "Chi phí của các campaign có tên chứa SKU này. Không dò được SKU thì nằm ở dòng “Không gắn được SKU”.",
  baseCost: `Base cost của các đơn có SKU này. ${SPLIT}`,
  shopifyFee: `Phí Shopify của các đơn có SKU này. ${SPLIT}`,
  refund: `Tiền hoàn của các đơn có SKU này. ${SPLIT}`,
  profit: SHOPIFY_FORMULAS.profit,
} as const;
