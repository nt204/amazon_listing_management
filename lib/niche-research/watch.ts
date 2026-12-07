// Danh sách theo dõi (hàm thuần, dùng chung web + worker): ghép keyword từ ngách + phôi, xét tới hạn chạy lại.
import type { SearchSort } from "./amazon-search";
import type { ResearchFilters } from "./filters";

/** once = chỉ quét một lần (giai đoạn dựng kho dữ liệu); lỗi thì quét lại, xong thì thôi. */
export type WatchFrequency = "once" | "daily" | "weekly";

export const WATCH_FREQUENCY_LABEL: Record<WatchFrequency, string> = {
  once: "Một lần",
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
  /** Lý do lỗi của lượt gần nhất (chỉ khi lastStatus = "failed"; chỉ có ở danh sách). */
  lastError?: string | null;
  /** Được "đưa lên đầu hàng đợi" lúc này (máy quét lấy trước). */
  priorityAt?: string;
  createdAt: string;
}

export interface TaxonomyEntry {
  group: string;
  niche: string;
}

/**
 * Lượt chạy tự động = chụp TỔNG QUAN thị trường của ngách: 5 trang search "liên quan" (~240 ASIN, phần lớn doanh
 * số của ngách) + 1 trang "mới nhất" (bắt ASIN mới lên kệ — hay nằm sâu trong kết quả liên quan), số liệu
 * SellerSprite theo ASIN, AI phân loại, keyword rank (SellerSprite reverse) cho 10 ASIN bán chạy nhất được giữ.
 * Chỉ lưu sản phẩm POD (FBA hoặc FBM) có design quote/text/art, doanh thu từ $5/tháng (có số liệu bán).
 * Lọc doanh thu + brand lớn + Amazon tự bán ngay sau SellerSprite (trước AI), POD + design sau AI.
 * ~45–90 giây/ngách.
 */
export const WATCH_RUN_OPTIONS: {
  maxPages: number;
  sorts: SearchSort[];
  pagesBySort: Partial<Record<SearchSort, number>>;
  keywordTop: number;
  filters: ResearchFilters;
} = {
  maxPages: 5,
  sorts: ["relevance", "newest"],
  pagesBySort: { relevance: 5, newest: 1 },
  // 1 lượt gọi SellerSprite/ASIN — 10 ASIN bán chạy nhất đủ thấy keyword chính của ngách (bật 04/12/2026)
  keywordTop: 10,
  // Chỉ giữ sản phẩm POD (FBA hoặc FBM) có design quote/text/art và doanh thu từ $5/tháng (có số liệu bán) —
  // hàng hãng lớn / hàng đúc / không có design in / không bán được không phải đối thủ của mình. Không lọc giá.
  filters: { minPrice: 0, podOnly: true, requireDesign: true, minRevenue: 5 },
};

/** Số ngách tối đa máy quét chạy mỗi ngày (giờ VN) — 500 để máy chạy gần cả ngày, xong kho sớm hơn. */
export const WATCH_DAILY_LIMIT = 500;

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

const DUE_HOURS: Record<Exclude<WatchFrequency, "once">, number> = {
  // Chừa vài giờ để lượt hôm qua chạy muộn hôm nay vẫn tới hạn
  daily: 20,
  weekly: 6 * 24 + 20,
};

/** Lượt lỗi (Amazon chậm/chặn…) được quét lại sau chừng này giờ — kể cả ngách "một lần". */
export const FAILED_RETRY_HOURS = 20;

/**
 * Lỗi do mạng / nguồn dữ liệu trả lời chậm (không phải bị chặn): quá giờ tải trang, mạng đổi giữa chừng, SellerSprite
 * không trả lời hoặc trả dữ liệu hỏng. Ngách lỗi kiểu này quét lại sau NETWORK_RETRY_MINUTES, máy quét không nghỉ dài.
 */
export const NETWORK_ERROR_RE =
  /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|net::ERR|fetch failed|socket hang up|không phải JSON/i;
export const NETWORK_RETRY_MINUTES = 10;

export function isWatchDue(
  item: Pick<WatchItem, "active" | "frequency" | "lastRunAt"> & { lastStatus?: string | null },
  now: Date = new Date(),
): boolean {
  if (!item.active) return false;
  if (!item.lastRunAt) return true;
  const hours = (now.getTime() - new Date(item.lastRunAt).getTime()) / 3_600_000;
  if (item.lastStatus === "failed" && hours >= FAILED_RETRY_HOURS) return true;
  if (item.frequency === "once") return false;
  return hours >= DUE_HOURS[item.frequency];
}

export function dueIntervalHours(frequency: Exclude<WatchFrequency, "once">): number {
  return DUE_HOURS[frequency];
}
