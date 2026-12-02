// Điều kiện giữ ASIN trong kho nghiên cứu: chỉ POD có design (quote/text/art), giá từ $5.
// Lọc theo 2 chặng để tiết kiệm: giá lọc ngay sau SellerSprite (trước khi tốn lượt AI),
// POD + design lọc sau khi AI phân loại (trước khi tốn lượt keyword).
import { detectBusinessModel, type NicheResearchRow } from "./types";

export interface ResearchFilters {
  /** Bỏ ASIN giá thấp hơn mức này ($). 0 = không lọc. ASIN không rõ giá thì giữ. */
  minPrice: number;
  /** Chỉ giữ ASIN được nhận là POD (in/khắc lên phôi, không phải brand lớn/hàng đúc). */
  podOnly: boolean;
  /** Chỉ giữ ASIN có design dạng quote / text / art. */
  requireDesign: boolean;
}

export const DEFAULT_FILTERS: ResearchFilters = { minPrice: 5, podOnly: true, requireDesign: true };

export type ExcludeReason = "low_price" | "not_pod" | "no_design";

export const EXCLUDE_REASON_LABEL: Record<ExcludeReason, string> = {
  low_price: "giá thấp",
  not_pod: "không phải POD",
  no_design: "không có quote/text/art",
};

function rowPrice(row: NicheResearchRow): number | null {
  if (row.metrics?.price != null) return row.metrics.price;
  const parsed = Number(row.hit.priceText.replace(/[^0-9.]/g, ""));
  return row.hit.priceText && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Chặng 1 — chỉ cần giá (chạy trước khi AI phân loại). */
export function priceExcludeReason(row: NicheResearchRow, filters: ResearchFilters): ExcludeReason | null {
  const price = rowPrice(row);
  return filters.minPrice > 0 && price != null && price < filters.minPrice ? "low_price" : null;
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
  return { low_price: 0, not_pod: 0, no_design: 0 };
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
        : `${counts[reason]} ${EXCLUDE_REASON_LABEL[reason]}`,
    );
  return parts.length ? `đã bỏ ${parts.join(", ")}` : "không bỏ ASIN nào";
}
