// Danh sách theo dõi (hàm thuần, dùng chung web + worker): ghép keyword từ ngách + phôi, xét tới hạn chạy lại.
import type { SearchSort } from "./amazon-search";
import type { ResearchFilters } from "./filters";

export type WatchFrequency = "daily" | "weekly";

export const WATCH_FREQUENCY_LABEL: Record<WatchFrequency, string> = {
  daily: "Hằng ngày",
  weekly: "Hằng tuần",
};

/** Phôi gợi ý trên form (vẫn gõ được phôi khác). */
export const PRODUCT_TYPES = [
  "ornament",
  "mug",
  "tumbler",
  "t-shirt",
  "sweatshirt",
  "hoodie",
  "blanket",
  "pillow",
  "canvas",
  "poster",
  "sign",
  "keychain",
  "sticker",
  "tote bag",
  "card",
] as const;

export interface WatchItem {
  id: string;
  keyword: string;
  niche: string | null;
  nicheGroup: string | null;
  productType: string | null;
  frequency: WatchFrequency;
  active: boolean;
  ownerIds: string[];
  ownerNames: string[];
  lastRunId: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  createdAt: string;
}

export interface TaxonomyEntry {
  group: string;
  niche: string;
}

/**
 * Lượt chạy tự động = chụp TỔNG QUAN thị trường của ngách: 2 trang search "liên quan" (~100 ASIN), số liệu
 * SellerSprite theo ASIN, AI phân loại. Không tra keyword (Cerebro/SellerSprite reverse) — làm sau khi cần.
 * Giữ cả ASIN không phải POD để thấy đúng quy mô ngách (cột Mô hình vẫn đánh dấu POD). ~45–90 giây/ngách.
 */
export const WATCH_RUN_OPTIONS: {
  maxPages: number;
  sorts: SearchSort[];
  keywordTop: number;
  filters: ResearchFilters;
} = {
  maxPages: 2,
  sorts: ["relevance"],
  keywordTop: 0,
  filters: { minPrice: 0, podOnly: false, requireDesign: false },
};

/** Số ngách tối đa worker chạy mỗi ngày (100–300 theo yêu cầu team). */
export const WATCH_DAILY_LIMIT = 300;

/** Keyword đem đi search: chữ thường, gộp khoảng trắng. */
export function normalizeWatchKeyword(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, " ").trim();
}

/** "Fishing" + "ornament" → "fishing ornament"; ngách đã chứa tên phôi thì không lặp lại. */
export function buildWatchKeyword(niche: string, productType: string): string {
  // Từ điển có ghi chú trong ngoặc, vd "Jiaohu (Chinese bowed stringed instrument)" → chỉ giữ tên ngách
  const n = normalizeWatchKeyword(niche.replace(/\([^)]*\)?/g, " ").replace(/[’']s\b/g, "s"));
  const p = normalizeWatchKeyword(productType);
  if (!p || n.split(" ").includes(p)) return n;
  return `${n} ${p}`;
}

const DUE_HOURS: Record<WatchFrequency, number> = {
  // Chừa vài giờ để lượt hôm qua chạy muộn hôm nay vẫn tới hạn
  daily: 20,
  weekly: 6 * 24 + 20,
};

export function isWatchDue(
  item: Pick<WatchItem, "active" | "frequency" | "lastRunAt">,
  now: Date = new Date(),
): boolean {
  if (!item.active) return false;
  if (!item.lastRunAt) return true;
  return now.getTime() - new Date(item.lastRunAt).getTime() >= DUE_HOURS[item.frequency] * 3_600_000;
}

export function dueIntervalHours(frequency: WatchFrequency): number {
  return DUE_HOURS[frequency];
}
