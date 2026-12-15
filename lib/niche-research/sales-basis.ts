// Loại số sales/tháng của một ASIN — để giao diện chỉ coi là "số chuẩn" khi số đó là của RIÊNG ASIN.
// SellerSprite trả sales cấp ASIN cha (gộp mọi biến thể): ASIN nhiều biến thể mang số của cả nhóm, không dùng được để
// so từng ASIN (10/12/2026 trên production: 33,888 / 49,517 ASIN đúng ngách chỉ có số cấp cha). Số riêng ASIN đến từ
// SellerSprite khi ASIN chỉ có 1 biến thể, Helium 10 Xray "child sales" (salesLevel "asin") hoặc số con tra bù.
// Helium 10 Sales Estimator KHÔNG dùng được: trả số cả nhóm (10/12/2026: 4 ASIN con cùng cha đều ra 2,259).
import { parseBoughtPastMonth, type NicheResearchRow } from "./types";

/**
 * asin        = số của riêng ASIN (chuẩn)
 * floor       = số tối thiểu theo nhãn "X+ bought in past month" của Amazon (riêng ASIN, làm tròn xuống)
 * parent_only = chỉ có số cả nhóm biến thể ≥ 100 → chờ tra số riêng
 * under_100   = chỉ có số cả nhóm nhưng < 100 → số riêng chắc chắn < 100, không cần tra
 * none        = không có số
 */
export type SalesBasis = "asin" | "floor" | "parent_only" | "under_100" | "none";

/** Ngưỡng "bán tốt": số cả nhóm dưới mức này thì số riêng ASIN chắc chắn cũng dưới. */
export const WINNER_SALES = 100;

export function salesBasis(row: Pick<NicheResearchRow, "metrics">): SalesBasis {
  const m = row.metrics;
  if (m?.monthlySales == null) return "none";
  const byGroup: SalesBasis = m.monthlySales < WINNER_SALES ? "under_100" : "parent_only";
  if (m.salesSource === "asin_child") return "asin";
  if (m.salesSource === "amazon_badge") return "floor";
  // Helium 10: chỉ số con của Xray là số riêng; số H10 cũ / Sales Estimator là số cả nhóm (không rõ số biến thể)
  if (m.salesSource === "helium10") return m.salesLevel === "asin" ? "asin" : byGroup;
  if ((m.variations ?? 1) <= 1) return "asin";
  return byGroup;
}

/** Số dùng được cho từng ASIN (chuẩn hoặc tối thiểu); số cả nhóm → null. */
export function asinSales(row: Pick<NicheResearchRow, "metrics">): number | null {
  const basis = salesBasis(row);
  return basis === "asin" || basis === "floor" ? (row.metrics?.monthlySales ?? null) : null;
}

/** Số cả nhóm biến thể (nếu có) — chỉ để tham khảo. */
export function parentSales(row: Pick<NicheResearchRow, "metrics">): number | null {
  const m = row.metrics;
  if (!m) return null;
  if (m.parentSales != null) return m.parentSales;
  const basis = salesBasis(row);
  return basis === "parent_only" || basis === "under_100" ? m.monthlySales : null;
}

/** Doanh thu/tháng của riêng ASIN: số chuẩn × giá; SellerSprite 1 biến thể dùng doanh thu sẵn có. */
export function asinRevenue(row: Pick<NicheResearchRow, "metrics">): number | null {
  const m = row.metrics;
  if (!m) return null;
  const basis = salesBasis(row);
  if (basis !== "asin" && basis !== "floor") return null;
  if (basis === "asin" && !m.salesSource && m.monthlyRevenue != null) return m.monthlyRevenue;
  return m.price != null && m.monthlySales != null ? Math.round(m.monthlySales * m.price) : null;
}

export const hasStandardSales = (row: Pick<NicheResearchRow, "metrics">) => salesBasis(row) === "asin";

export const SALES_BASIS_LABEL: Record<SalesBasis, string> = {
  asin: "Số riêng ASIN",
  floor: "Số tối thiểu (nhãn Amazon)",
  parent_only: "Chờ tra số riêng",
  under_100: "Dưới 100 (theo số cả nhóm)",
  none: "Không có số",
};

/** ASIN thuộc nhóm nhiều biến thể — rating/review/BSR (Amazon gộp) và growth SellerSprite là số cả nhóm. */
export const isMultiVariant = (row: Pick<NicheResearchRow, "metrics">) => (row.metrics?.variations ?? 0) > 1;

/** Sales Growth MoM của riêng ASIN: SellerSprite tính trên số cả nhóm → ASIN nhiều biến thể không có (null). */
export function asinGrowth(row: Pick<NicheResearchRow, "metrics">): number | null {
  if (row.metrics?.asinSalesGrowth != null) return row.metrics.asinSalesGrowth;
  return isMultiVariant(row) ? null : (row.metrics?.salesGrowth ?? null);
}

/**
 * Sales của RIÊNG ASIN để hiển thị/lọc/sắp xếp:
 * - Có số riêng (H10 Xray / SellerSprite 1 biến thể): dùng số đó (floor = false).
 * - Chưa có số riêng: lấy số tối thiểu theo nhãn "X+ bought in past month" của Amazon
 *   (từ salesSource="amazon_badge" hoặc từ hit.boughtText) (floor = true).
 * - Không có cả hai: null (KHÔNG lấy số cả nhóm thay vào; số cả nhóm xem ở parentSales()).
 */
export function shownSales(
  row: Pick<NicheResearchRow, "metrics"> & { hit?: Pick<NicheResearchRow["hit"], "boughtText"> },
): { value: number | null; group: boolean; floor: boolean } {
  const basis = salesBasis(row);
  if (basis === "asin") return { value: row.metrics?.monthlySales ?? null, group: false, floor: false };
  if (basis === "floor") return { value: row.metrics?.monthlySales ?? null, group: false, floor: true };
  const bought = parseBoughtPastMonth(row.hit?.boughtText ?? "");
  if (bought != null) return { value: bought, group: false, floor: true };
  return { value: null, group: false, floor: false };
}

/**
 * Doanh thu/tháng của riêng ASIN — cùng thứ tự với Sales ASIN (shownSales): số riêng × giá → nhãn "bought" × giá
 * (floor = số tối thiểu) → null. Không lùi sang doanh thu cả nhóm (15/12/2026: ASIN 16 biến thể hiện $35,161 của cả nhóm).
 */
export function shownRevenue(
  row: Pick<NicheResearchRow, "metrics"> & { hit?: Pick<NicheResearchRow["hit"], "boughtText"> },
): { value: number | null; floor: boolean } {
  const own = asinRevenue(row);
  if (own != null) return { value: own, floor: salesBasis(row) === "floor" };
  const sales = shownSales(row);
  const price = row.metrics?.price;
  if (sales.value != null && price != null) return { value: Math.round(sales.value * price), floor: sales.floor };
  return { value: null, floor: false };
}

/** Growth MoM của riêng ASIN; không có thì null — không lùi sang tăng trưởng cả nhóm của SellerSprite. */
export function shownGrowth(row: Pick<NicheResearchRow, "metrics">): { value: number | null } {
  return { value: asinGrowth(row) };
}
