// Keyword của ASIN lấy từ Helium 10 Cerebro (nguồn chính) — đủ cột như giao diện Cerebro: search volume, xu hướng,
// Keyword Sales, giá thầu, Sponsored ASINs, CPR, rank tự nhiên / QC kèm ngày H10 ghi nhận. Kèm sales H10 của ASIN.
// SellerSprite ít dữ liệu hơn với keyword đuôi dài (thường trống search volume, chỉ 50 keyword/ASIN).
import { mineHelium10Keywords, type Helium10KeywordItem } from "../helium10-playwright";
import type { Helium10AsinSales, KeywordRank } from "./types";

/** Lượt Cerebro cho cùng ASIN trong khoảng này thì đọc lại, không tạo lượt mới (không tốn lượt H10). */
const REUSE_DAYS = 3;
/** Cerebro trả tới vài nghìn keyword/ASIN; giữ những keyword ASIN có rank + top search volume để kho không phình. */
const MAX_KEYWORDS_PER_ASIN = 300;
const RANKED_WITHIN = 100;

export function toKeywordRank(asin: string, k: Helium10KeywordItem): KeywordRank {
  return {
    asin,
    keyword: k.keyword,
    organicRank: k.organic_rank,
    organicRankAt: k.organic_scraped_at ?? null,
    adRank: k.sponsored_rank,
    adRankPage: k.sponsored_page ?? null,
    adRankAt: k.sponsored_scraped_at ?? null,
    searchVolume: k.search_volume,
    cpc: k.cpc,
    bidMin: k.cpc_low ?? null,
    bidMax: k.cpc_high ?? null,
    purchases: k.keyword_sales ?? null,
    sponsoredAsins: k.sponsored_asins ?? null,
    competingProducts: k.competing_products,
    spr: k.cpr,
    titleDensity: k.title_density,
    svTrend: k.search_volume_trend ?? null,
    iqScore: k.iq_score,
    amazonChoice: k.amazon_choice_asin ? k.amazon_choice_asin.toUpperCase() === asin : false,
    source: "helium10",
  };
}

/** Giữ keyword ASIN đang rank (tự nhiên ≤ 100 hoặc có QC) + keyword search volume lớn, tối đa MAX_KEYWORDS_PER_ASIN. */
export function trimKeywords(ranks: KeywordRank[], max = MAX_KEYWORDS_PER_ASIN): KeywordRank[] {
  const byVolume = [...ranks].sort((a, b) => (b.searchVolume ?? -1) - (a.searchVolume ?? -1));
  const ranked = byVolume.filter((k) => (k.organicRank != null && k.organicRank <= RANKED_WITHIN) || k.adRank != null);
  const rest = byVolume.filter((k) => !ranked.includes(k));
  return [...ranked, ...rest].slice(0, max);
}

export class Helium10UnavailableError extends Error {}

/**
 * Tra Cerebro cho từng ASIN (mỗi ASIN 1 lượt H10, trừ khi đọc lại lượt ≤ 3 ngày). Lỗi đăng nhập/cookie ở ASIN đầu
 * → ném Helium10UnavailableError để pipeline chuyển sang SellerSprite cho cả lượt.
 */
export async function lookupCerebroKeywords(
  asins: string[],
  onProgress: (message: string) => void = () => {},
): Promise<{ keywords: Map<string, KeywordRank[]>; sales: Map<string, Helium10AsinSales>; failed: string[]; quotaExceeded: boolean }> {
  const keywords = new Map<string, KeywordRank[]>();
  const sales = new Map<string, Helium10AsinSales>();
  const failed: string[] = [];
  let reused = 0;
  const reuseSince = new Date(Date.now() - REUSE_DAYS * 86_400_000);

  for (let i = 0; i < asins.length; i++) {
    const asin = asins[i];
    try {
      const result = await mineHelium10Keywords({
        asin,
        limit: 1000,
        directApiOnly: true,
        reuseSearchSince: reuseSince,
      });
      if (result.reusedSearch) reused += 1;
      keywords.set(asin, trimKeywords(result.keywords.map((k) => toKeywordRank(asin, k))));
      sales.set(asin, {
        monthlySales: result.asinMetadata?.sales ?? null,
        bsr: result.asinMetadata?.bsr ?? null,
        fetchedAt: result.fetchedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/rta-7017|not enough uses|quota exceeded|rate.limit|too many requests|\b429\b/i.test(message)) {
        onProgress(`Keyword: Helium 10 hết lượt / bị giới hạn ở ${asin} → bỏ qua phần rank còn lại`);
        return { keywords, sales, failed: [...failed, ...asins.slice(i)], quotaExceeded: true };
      }
      if (i === 0 && /cookie|401|403|đăng nhập|unauthor|expired/i.test(message)) {
        throw new Helium10UnavailableError(message);
      }
      failed.push(asin);
      onProgress(`Cerebro ${asin} lỗi: ${message.slice(0, 160)}`);
    }
    if ((i + 1) % 5 === 0 || i === asins.length - 1) {
      onProgress(`Cerebro: ${i + 1}/${asins.length} ASIN (đọc lại ${reused} lượt cũ, không tốn lượt)`);
    }
  }
  return { keywords, sales, failed, quotaExceeded: false };
}
