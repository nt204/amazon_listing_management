// Điều kiện giữ ASIN trong kho nghiên cứu: chỉ POD có design (quote/text/art), giá từ $5.
// Lọc theo 2 chặng để tiết kiệm: giá lọc ngay sau SellerSprite (trước khi tốn lượt AI),
// POD + design lọc sau khi AI phân loại (trước khi tốn lượt keyword).
import { detectBusinessModel, isBigBrand, parseBoughtPastMonth, type NicheResearchRow } from "./types";

export interface ResearchFilters {
  /** Bỏ ASIN giá thấp hơn mức này ($). 0 = không lọc. ASIN không rõ giá thì giữ. */
  minPrice: number;
  /** Chỉ giữ ASIN được nhận là POD (in/khắc lên phôi, không phải brand lớn/hàng đúc). */
  podOnly: boolean;
  /** Chỉ giữ ASIN có design dạng quote / text / art. */
  requireDesign: boolean;
  /**
   * Bỏ ASIN doanh thu tháng (SellerSprite) dưới mức này ($), kể cả ASIN SellerSprite không có số liệu bán.
   * Trống / 0 = không lọc.
   */
  minRevenue?: number;
  /**
   * Giữ lại ASIN không có số liệu bán (chỉ áp dụng `minRevenue` cho ASIN đã có số liệu) — quét Store, và quét ngách từ
   * 30/12/2026 (cài đặt keepNoSales): người bán cần thấy sản phẩm trước, số bán lấy theo nhãn "bought".
   */
  allowNoSales?: boolean;
  /**
   * Lọc sau SellerSprite, trước AI: ASIN không có nhãn "bought" và không có số bán phải có từ chừng này đánh giá.
   * Trống / 0 = không lọc (quét Store, New Releases).
   */
  minReviewsNoBought?: number;
  /**
   * Siết POD theo tên sản phẩm (New Releases — nhiều quần áo): bỏ hàng xưởng trông giống POD như in tràn/3D lên áo may
   * sẵn, tất, đồ len, thêu, đính đá, mặt nạ, đồ ngủ, set nhiều món (NON_POD_TITLE_RE).
   */
  strictPod?: boolean;
  /** Giữ lại ASIN chưa rõ cách sản xuất (`production = "unknown"`), chỉ loại hãng lớn / `manufactured`. */
  allowUnknownPod?: boolean;
  /** Giữ lại ASIN chưa rõ design (`design_type = "unknown"`), chỉ loại `design_type = "none"`. */
  allowUnknownDesign?: boolean;
}

/**
 * Tên sản phẩm có dấu hiệu hàng xưởng dù "có in hình" — AI hay nhận nhầm là POD (11/12/2026: New Releases Men/Novelty
 * ra áo sơ mi in tràn Arvilhill, tất 3D, balaclava, quần pyjama…). Chỉ giữ từ gần như chắc chắn là hàng xưởng: bỏ nhầm POD thật nặng hơn lọt vài ASIN thừa (yêu cầu: thừa tối đa 1–2 ASIN/ngách, không được thiếu).
 */
export const NON_POD_TITLE_RE = new RegExp(
  [
    // Mặc / đeo may sẵn — gần như không có POD thật
    "socks?",
    "balaclavas?",
    "ski masks?",
    "face masks?",
    "pajamas?",
    "pyjamas?",
    "loungewear",
    "underwear",
    "boxers?",
    "leggings",
    "button[- ]?(?:down|up)",
    "button shirts?",
    "hawaiian",
    "costumes?",
    "cosplay",
    // In tràn / 3D lên đồ may sẵn
    "3d (?:print(?:ed)?|graphic|realistic|digital)",
    "all[- ]over print(?:ed)?",
    // Bán sỉ theo số lượng lớn (POD thật bán 1–vài món; "2-Pack", "3 Pack" cốc/áo vẫn giữ)
    "\\d{2,}[- ]?(?:pcs|pieces|sheets|count|ct|pairs?|packs?)",
    "\\d+[- ]?rolls",
    "set of \\d{2,}",
  ]
    .map((p) => `\\b${p}\\b`)
    .join("|"),
  "i",
);

export const DEFAULT_FILTERS: ResearchFilters = { minPrice: 5, podOnly: true, requireDesign: true };

export type ExcludeReason = "few_reviews" | "low_price" | "low_revenue" | "no_sales" | "not_pod" | "no_design";

export const EXCLUDE_REASON_LABEL: Record<ExcludeReason, string> = {
  few_reviews: "không có bought, không có số bán và ít đánh giá",
  low_price: "giá thấp",
  low_revenue: "doanh thu thấp",
  no_sales: "không có số liệu bán",
  not_pod: "không phải POD",
  no_design: "không có quote/text/art",
};

export function rowPrice(row: NicheResearchRow): number | null {
  if (row.metrics?.price != null) return row.metrics.price;
  const parsed = Number(row.hit.priceText.replace(/[^0-9.]/g, ""));
  return row.hit.priceText && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Doanh thu tháng: ưu tiên nhãn "X+ bought" của Amazon × giá (24/12/2026), rồi số SellerSprite, thiếu thì sales × giá;
 * không có số liệu bán thì null.
 */
export function rowMonthlyRevenue(row: NicheResearchRow): number | null {
  const m = row.metrics;
  const bought = parseBoughtPastMonth(row.hit.boughtText ?? "");
  const boughtPrice = rowPrice(row);
  if (bought != null && boughtPrice != null) return bought * boughtPrice;
  if (m?.monthlyRevenue != null && m.monthlyRevenue >= 0) return m.monthlyRevenue;
  const price = rowPrice(row);
  return m?.monthlySales != null && m.monthlySales >= 0 && price != null ? m.monthlySales * price : null;
}

/**
 * Chặng 0 — chạy sau SellerSprite, trước AI: có nhãn "bought" hoặc có số bán thì luôn giữ; không có cả hai thì phải đủ
 * đánh giá.
 */
export function fewReviewsExcludeReason(row: Pick<NicheResearchRow, "hit" | "metrics">, filters: ResearchFilters): ExcludeReason | null {
  const min = filters.minReviewsNoBought ?? 0;
  if (min <= 0 || parseBoughtPastMonth(row.hit.boughtText ?? "") != null) return null;
  if ((row.metrics?.monthlySales ?? 0) > 0) return null;
  return (row.hit.ratingCount ?? 0) < min ? "few_reviews" : null;
}

/**
 * Chặng 1 — chỉ cần số liệu SellerSprite (chạy trước khi AI phân loại → bỏ sớm đỡ tốn tiền AI):
 * doanh thu / số liệu bán, giá, và chắc chắn không phải POD (brand lớn).
 */
export function priceExcludeReason(row: NicheResearchRow, filters: ResearchFilters): ExcludeReason | null {
  if (filters.minRevenue && filters.minRevenue > 0) {
    const revenue = rowMonthlyRevenue(row);
    // Đếm riêng "không có số liệu" (SellerSprite, Helium 10, nhãn Amazon đều trống) để biết bị bỏ vì thiếu nguồn
    if (revenue == null) {
      // Có nhãn bought thì chắc chắn bán được — giữ dù thiếu giá hoặc không có số H10 / SellerSprite
      if (!filters.allowNoSales && parseBoughtPastMonth(row.hit.boughtText ?? "") == null) return "no_sales";
    } else if (revenue < filters.minRevenue) {
      return "low_revenue";
    }
  }
  const price = rowPrice(row);
  if (filters.minPrice > 0 && price != null && price < filters.minPrice) return "low_price";
  if (filters.podOnly && filters.strictPod && (NON_POD_TITLE_RE.test(row.metrics?.title ?? "") || NON_POD_TITLE_RE.test(row.hit.title ?? ""))) return "not_pod";
  if (filters.podOnly && row.metrics) {
    // Brand lớn (Hallmark, Old World Christmas…) thì không phải POD — khỏi hỏi AI. KHÔNG loại theo người bán: hàng Merch on
    // Demand luôn ghi Amazon bán mà là POD thật; AI xét theo sản phẩm (30/12/2026 đo 60 ASIN "AMZ": giữ 14, đúng cả 14)
    if (isBigBrand(row.metrics.brand ?? "")) return "not_pod";
  }
  return null;
}

/** Chặng 2 — cần kết quả AI phân loại. */
export function classificationExcludeReason(
  row: NicheResearchRow,
  filters: ResearchFilters,
): ExcludeReason | null {
  const c = row.classification;
  const model = detectBusinessModel(row.metrics?.brand ?? "", c?.production, c?.personalized);
  if (filters.podOnly && (filters.allowUnknownPod ? model === "Hãng/xưởng" : model !== "POD")) return "not_pod";
  if (filters.requireDesign) {
    const dt = c?.designType ?? "unknown";
    const hasDesign = filters.allowUnknownDesign ? dt !== "none" : ["quote", "text", "art"].includes(dt);
    if (!hasDesign) return "no_design";
  }
  return null;
}

export function excludeReason(row: NicheResearchRow, filters: ResearchFilters): ExcludeReason | null {
  return priceExcludeReason(row, filters) ?? classificationExcludeReason(row, filters);
}

export type ExcludedCounts = Record<ExcludeReason, number>;

export function emptyExcludedCounts(): ExcludedCounts {
  return { few_reviews: 0, low_price: 0, low_revenue: 0, no_sales: 0, not_pod: 0, no_design: 0 };
}

/** Tách danh sách thành phần giữ lại + số ASIN bị bỏ theo từng lý do. */
export function applyFilters(
  rows: NicheResearchRow[],
  reasonOf: (row: NicheResearchRow) => ExcludeReason | null,
  counts: ExcludedCounts = emptyExcludedCounts(),
): { kept: NicheResearchRow[]; counts: ExcludedCounts } {
  const kept: NicheResearchRow[] = [];
  for (const row of rows) {
    const reason = reasonOf(row);
    if (reason) counts[reason] += 1;
    else kept.push(row);
  }
  return { kept, counts };
}

export function describeExcluded(counts: ExcludedCounts, filters: ResearchFilters): string {
  const parts = (Object.keys(counts) as ExcludeReason[])
    .filter((reason) => counts[reason] > 0)
    .map((reason) =>
      reason === "few_reviews"
        ? `${counts[reason]} không có bought / số bán và dưới ${filters.minReviewsNoBought} đánh giá`
        : reason === "low_price"
        ? `${counts[reason]} giá < $${filters.minPrice}`
        : reason === "low_revenue"
          ? `${counts[reason]} doanh thu < $${filters.minRevenue}/tháng`
          : `${counts[reason]} ${EXCLUDE_REASON_LABEL[reason]}`,
    );
  return parts.length ? `đã bỏ ${parts.join(", ")}` : "không bỏ ASIN nào";
}
