// Chọn ASIN "tiềm năng" trong số bị loại vì không có số liệu bán (SellerSprite trống, không có nhãn "bought")
// để Helium 10 tra dần ban đêm (lib/niche-research/h10-backfill.ts). Chỉ dùng thông tin có sẵn trên trang
// search — không tốn AI, không tốn request. Hàm thuần: chạy được cả trên máy quét lẫn server.
//
// Đo 08/12/2026: ~60% ASIN thấy trên search bị bỏ vì không có số liệu bán (~64k lượt/ngày); H10 chỉ tra được
// ~1.500 ASIN/đêm nếu chạy chậm → phải xếp ưu tiên, mỗi ngách chỉ gửi những con điểm cao nhất.
import { rowMonthlyRevenue, rowPrice } from "./filters";
import { isAmazonRetail, isBigBrand, parseBoughtPastMonth, type NicheResearchRow, type SearchHit } from "./types";

export interface H10BackfillCandidate {
  asin: string;
  score: number;
  hit: SearchHit;
  seenAt: string[];
}

/** Mỗi ngách gửi tối đa bấy nhiêu ASIN vào hàng chờ H10. */
export const BACKFILL_MAX_PER_NICHE = 25;
/** Dưới điểm này thì không đáng tốn lượt H10. */
export const BACKFILL_MIN_SCORE = 25;
/** Giá POD hợp lý; ngoài khoảng (khi biết giá) thì bỏ. */
const PRICE_MIN = 5;
const PRICE_MAX = 80;

// Từ chung không nói lên chủ đề (phôi, "gifts", từ nối) — bỏ khi so tiêu đề với keyword
const GENERIC_WORDS = new Set([
  "gift", "gifts", "ornament", "ornaments", "christmas", "xmas", "for", "the", "and", "of", "a", "an", "to", "in",
  "with", "personalized", "custom", "funny", "idea", "ideas",
]);

function words(text: string): string[] {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
}

/** Từ chủ đề của keyword (bỏ phôi + từ chung). "tai chi gifts" → ["tai", "chi"]. */
export function topicWords(seedKeyword: string, productType?: string): string[] {
  const skip = new Set([...GENERIC_WORDS, ...words(productType ?? "")]);
  const topic = words(seedKeyword).filter((w) => !skip.has(w));
  // Keyword chỉ toàn từ chung ("christmas gifts") → lấy lại phần không phải phôi để vẫn có gì đó mà so
  return topic.length ? topic : words(seedKeyword).filter((w) => !words(productType ?? "").includes(w));
}

/** Tiêu đề có nói tới chủ đề không: khớp ít nhất một nửa số từ chủ đề (so tiền tố, "sergent" ~ "sergeant" thì không). */
export function titleMatchesTopic(title: string, topic: string[]): boolean {
  if (topic.length === 0) return true;
  const titleWords = words(title);
  const hit = (w: string) =>
    titleWords.some((t) => t === w || (Math.min(t.length, w.length) >= 4 && (t.startsWith(w) || w.startsWith(t))));
  const matched = topic.filter(hit).length;
  return matched >= Math.ceil(topic.length / 2);
}

interface Seen {
  sort: string;
  page: number;
  position: number;
  ad: boolean;
}

/** "relevance p2#14 (ad)" → { sort, page, position, ad }. */
function parseSeen(label: string): Seen | null {
  const m = label.match(/^(\S+) p(\d+)#(\d+)( \(ad\))?$/);
  return m ? { sort: m[1], page: Number(m[2]), position: Number(m[3]), ad: Boolean(m[4]) } : null;
}

const PAGE_POINTS = [0, 40, 28, 18, 10];

/**
 * Điểm tiềm năng: thứ hạng tự nhiên (Amazon xếp theo tốc độ bán), có ở trang "mới nhất" (ASIN mới, nguồn số
 * liệu chưa kịp có), số đánh giá, thấy ở nhiều chỗ. Chỉ quảng cáo / không rõ giá thì trừ điểm.
 */
export function backfillScore(row: Pick<NicheResearchRow, "hit" | "seenAt">): number {
  const seen = (row.seenAt.length ? row.seenAt : [`${row.hit.sort} p${row.hit.page}#${row.hit.position}${row.hit.sponsored ? " (ad)" : ""}`])
    .map(parseSeen)
    .filter((s): s is Seen => s !== null);
  const organic = seen.filter((s) => !s.ad);
  let score = 0;

  const relevance = organic.filter((s) => s.sort !== "newest").sort((a, b) => a.page - b.page || a.position - b.position)[0];
  if (relevance) {
    score += PAGE_POINTS[relevance.page] ?? 5;
    score += Math.max(0, 10 - Math.floor((relevance.position - 1) / 6));
  }
  if (organic.some((s) => s.sort === "newest")) score += 15;

  const reviews = row.hit.ratingCount ?? 0;
  if (reviews >= 20) score += 20;
  else if (reviews >= 5) score += 15;
  else if (reviews >= 1) score += 10;
  if ((row.hit.rating ?? 0) >= 4) score += 3;

  if (seen.length >= 3) score += 5;
  if (organic.length === 0) score -= 10;
  if (!row.hit.priceText) score -= 5;
  return score;
}

/**
 * ASIN không có số liệu bán đáng gửi H10 tra: đúng chủ đề keyword, không phải brand lớn / Amazon tự bán, giá
 * POD hợp lý, điểm đủ cao — lấy tối đa `limit` con điểm cao nhất.
 */
export function pickBackfillCandidates(
  rows: NicheResearchRow[],
  options: { seedKeyword: string; productType?: string; limit?: number; minScore?: number },
): H10BackfillCandidate[] {
  const topic = topicWords(options.seedKeyword, options.productType);
  const minScore = options.minScore ?? BACKFILL_MIN_SCORE;
  return rows
    .filter((row) => rowMonthlyRevenue(row) == null && parseBoughtPastMonth(row.hit.boughtText ?? "") == null)
    .filter((row) => {
      const brand = row.metrics?.brand ?? "";
      if (brand && isBigBrand(brand)) return false;
      if (isAmazonRetail(row.metrics?.fulfillment ?? "", row.metrics?.title || row.hit.title)) return false;
      const price = rowPrice(row);
      if (price != null && (price < PRICE_MIN || price > PRICE_MAX)) return false;
      return titleMatchesTopic(row.metrics?.title || row.hit.title, topic);
    })
    .map((row) => ({ asin: row.hit.asin, score: backfillScore(row), hit: row.hit, seenAt: row.seenAt }))
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, options.limit ?? BACKFILL_MAX_PER_NICHE);
}
