// Điều kiện giữ ASIN trong kho nghiên cứu: chỉ POD có design (quote/text/art), giá từ $5.
// Lọc theo 2 chặng để tiết kiệm: giá lọc ngay sau SellerSprite (trước khi tốn lượt AI),
// POD + design lọc sau khi AI phân loại (trước khi tốn lượt keyword).
import { detectBusinessModel, isBigBrand, normalizeFulfillment, type NicheResearchRow } from "./types";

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
   * Siết POD theo tên sản phẩm (New Releases — nhiều quần áo): bỏ hàng xưởng trông giống POD như in tràn/3D lên áo may
   * sẵn, tất, đồ len, thêu, đính đá, mặt nạ, đồ ngủ, set nhiều món (NON_POD_TITLE_RE).
   */
  strictPod?: boolean;
}

/**
 * Tên sản phẩm có dấu hiệu hàng xưởng dù "có in hình" — AI hay nhận nhầm là POD (11/12/2026: New Releases Men/Novelty
 * ra áo sơ mi in tràn Arvilhill, tất 3D, balaclava, quần pyjama…). Bản SQL cùng nghĩa ở migration 222.
 */
export const NON_POD_TITLE_RE = new RegExp(
  [
    "socks?",
    "balaclavas?",
    "ski masks?",
    "face masks?",
    "pajamas?",
    "pyjamas?",
    "loungewear",
    "lounge pants",
    "boxers?",
    "briefs",
    "underwear",
    "button[- ]?(?:down|up)",
    "button shirts?",
    "hawaiian",
    "knit(?:ted)?",
    "crochet",
    "embroider(?:ed|y)",
    "rhinestones?",
    "sequins?",
    "3d (?:print(?:ed)?|graphic|realistic|digital)",
    "all[- ]over print(?:ed)?",
    "costumes?",
    "cosplay",
    "leggings",
    "plaid",
    "quarter zip",
    "zipper",
    "velvet",
    "fur trim",
    "hairy",
    "pullover sweater",
    "wristlet",
    "beaded",
    "gift set",
    "\\d+[- ]?(?:pairs?|packs?|pcs|pieces|sheets|rolls|count|ct)",
    "set of \\d+",
  ]
    .map((p) => `\\b${p}\\b`)
    .join("|"),
  "i",
);

export const DEFAULT_FILTERS: ResearchFilters = { minPrice: 5, podOnly: true, requireDesign: true };

export type ExcludeReason = "low_price" | "low_revenue" | "no_sales" | "not_pod" | "no_design";

export const EXCLUDE_REASON_LABEL: Record<ExcludeReason, string> = {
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

/** Doanh thu tháng: số SellerSprite, thiếu thì sales × giá; không có số liệu bán thì null. */
export function rowMonthlyRevenue(row: NicheResearchRow): number | null {
  const m = row.metrics;
  if (m?.monthlyRevenue != null && m.monthlyRevenue >= 0) return m.monthlyRevenue;
  const price = rowPrice(row);
  return m?.monthlySales != null && m.monthlySales >= 0 && price != null ? m.monthlySales * price : null;
}

/**
 * Chặng 1 — chỉ cần số liệu SellerSprite (chạy trước khi AI phân loại → bỏ sớm đỡ tốn tiền AI):
 * doanh thu / số liệu bán, giá, và chắc chắn không phải POD (brand lớn, hoặc Amazon tự bán).
 */
export function priceExcludeReason(row: NicheResearchRow, filters: ResearchFilters): ExcludeReason | null {
  if (filters.minRevenue && filters.minRevenue > 0) {
    const revenue = rowMonthlyRevenue(row);
    // Đếm riêng "không có số liệu" (SellerSprite, Helium 10, nhãn Amazon đều trống) để biết bị bỏ vì thiếu nguồn
    if (revenue == null) return "no_sales";
    if (revenue < filters.minRevenue) return "low_revenue";
  }
  const price = rowPrice(row);
  if (filters.minPrice > 0 && price != null && price < filters.minPrice) return "low_price";
  if (filters.podOnly && filters.strictPod && (NON_POD_TITLE_RE.test(row.metrics?.title ?? "") || NON_POD_TITLE_RE.test(row.hit.title ?? ""))) return "not_pod";
  if (filters.podOnly && row.metrics) {
    // Brand lớn (Hallmark, Old World Christmas…) hoặc Amazon tự bán (AMZ) thì không phải POD — khỏi hỏi AI
    if (isBigBrand(row.metrics.brand ?? "") || normalizeFulfillment(row.metrics.fulfillment ?? "") === "AMZ") return "not_pod";
  }
  return null;
}

/** Chặng 2 — cần kết quả AI phân loại. */
export function classificationExcludeReason(
  row: NicheResearchRow,
  filters: ResearchFilters,
): ExcludeReason | null {
  const c = row.classification;
  if (filters.podOnly && detectBusinessModel(row.metrics?.brand ?? "", c?.production, c?.personalized) !== "POD") return "not_pod";
  if (filters.requireDesign && !["quote", "text", "art"].includes(c?.designType ?? "unknown")) return "no_design";
  return null;
}

export function excludeReason(row: NicheResearchRow, filters: ResearchFilters): ExcludeReason | null {
  return priceExcludeReason(row, filters) ?? classificationExcludeReason(row, filters);
}

export type ExcludedCounts = Record<ExcludeReason, number>;

export function emptyExcludedCounts(): ExcludedCounts {
  return { low_price: 0, low_revenue: 0, no_sales: 0, not_pod: 0, no_design: 0 };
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
      reason === "low_price"
        ? `${counts[reason]} giá < $${filters.minPrice}`
        : reason === "low_revenue"
          ? `${counts[reason]} doanh thu < $${filters.minRevenue}/tháng`
          : `${counts[reason]} ${EXCLUDE_REASON_LABEL[reason]}`,
    );
  return parts.length ? `đã bỏ ${parts.join(", ")}` : "không bỏ ASIN nào";
}
