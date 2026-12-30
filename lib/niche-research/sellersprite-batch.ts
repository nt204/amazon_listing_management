// Tra số liệu SellerSprite cho nhiều ASIN một lượt (competitor-lookup nhận tối đa ~20 ASIN/lần gọi)
// và keyword ngược (reverse keyword) cho từng ASIN.
import {
  computeSellerSpriteTk,
  getSellerSpriteExtensionToken,
  isSellerSpriteQuotaError,
  refreshSellerSpriteExtensionToken,
  reverseSellerSpriteKeywords,
} from "../sellersprite";
import { paceSellerSprite } from "./sellersprite-pace";
import { cachedKeywords, readSellerSpriteCache, writeSellerSpriteCache, type SellerSpriteCacheEntry } from "./sellersprite-cache";
import type { AsinMetrics, KeywordRank } from "./types";

const EXTENSION_PARAMS = {
  version: "5.0.5",
  language: "en",
  extension: "lnbmbgocenenhhhdojdielgnmeflbnfb",
  source: "chrome",
};

const BATCH_SIZE = 20;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isAuthError(payload: { code?: unknown; message?: unknown }) {
  return (
    ["ERR_NEED_RE_AUTHORIZED", "ERR_GLOBAL_403", "ERR_NEED_RENEWAL_AUTHORIZED", "ERR_TOKEN_EXPIRED"].includes(
      String(payload.code),
    ) ||
    (typeof payload.message === "string" &&
      /token expired|re-auth|sign out and login|unauthorized|forbidden/i.test(payload.message))
  );
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
/** Số đếm (sales, review, giá…): SellerSprite trả -1 khi không có số liệu → coi là trống. */
const count = (value: unknown) => {
  const n = num(value);
  return n != null && n >= 0 ? n : null;
};
const str = (value: unknown) => (value == null ? "" : String(value).trim());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toMetrics(item: any): AsinMetrics {
  const badges: string[] = Array.isArray(item.badges) ? item.badges.map(String) : [];
  const units = count(item.units);
  const bought = count(item.month_units) || null;
  // Không đo được số bán (units -1) thì SellerSprite vẫn ghi amount = 0 → là "không có số liệu", không phải bán $0
  // (30/12/2026: 166 ASIN trong ngày, mug in tên bị loại oan vì "doanh thu < $5")
  const amount = units == null ? count(item.amount) || null : count(item.amount);
  return {
    asin: str(item.asin).toUpperCase(),
    parentAsin: str(item.parent) || null,
    title: str(item.title),
    brand: str(item.brand),
    image: str(item.image_zoom || item.image),
    price: count(item.price),
    monthlySales: units ?? bought,
    // Chỉ có nhãn bought (SellerSprite không ước tính được) → số tối thiểu của riêng ASIN, không phải số cả nhóm
    ...(units == null && bought != null ? { salesSource: "amazon_badge" as const } : {}),
    boughtPastMonth: bought,
    monthlyRevenue: amount ?? count(item.sub_total_amount),
    salesGrowth: num(item.units_growth),
    bsr: num(item.bsr),
    bsrCategory: str(item.bsr_label),
    rating: count(item.rating),
    reviews: count(item.reviews),
    reviewsDelta: num(item.reviews_delta),
    fulfillment: str(item.seller_type) || (num(item.fba) ? "FBA" : "FBM"),
    sellerId: str(item.seller_id || item.seller_dto?.seller_id),
    sellerName: str(item.seller_name || item.seller_dto?.name),
    sellerCountry: str(item.seller_dto?.nation_name || item.seller_dto?.nation_code),
    variations: num(item.variations),
    availableDays: num(item.available_days),
    badges,
  };
}

/**
 * Nguồn token SellerSprite. Mặc định: token của server (DB/env, tự đăng nhập lại khi hết hạn).
 * Máy quét từ xa thay bằng nguồn "xin token từ server" — để CHỈ server đăng nhập SellerSprite
 * (đăng nhập ở 2 máy cùng tài khoản sẽ đá token của nhau).
 */
export interface SellerSpriteTokenSource {
  get: () => Promise<string>;
  refresh: (expiredToken: string) => Promise<string>;
}
let tokenSource: SellerSpriteTokenSource = {
  get: getSellerSpriteExtensionToken,
  refresh: refreshSellerSpriteExtensionToken,
};
export function setSellerSpriteTokenSource(source: SellerSpriteTokenSource) {
  tokenSource = source;
}

/** Lỗi nguồn số liệu; quota_for_sales dùng khi các nguồn dự phòng cũng thiếu số liệu bán. */
export class SellerSpriteFailure extends Error {
  constructor(
    message: string,
    /** auth = token hỏng, quota = hết lượt / bị giới hạn. */
    readonly kind: "auth" | "quota" | "quota_for_sales" | "other",
  ) {
    super(message);
  }
}

function failureKind(payload: { code?: unknown; message?: unknown }): "auth" | "quota" | "other" {
  if (isAuthError(payload)) return "auth";
  return isSellerSpriteQuotaError(payload) ? "quota" : "other";
}

async function lookupBatch(asins: string[], token: string) {
  const asinsParam = asins.join(",");
  const url = new URL("https://e.sellersprite.com/v2/extension/competitor-lookup/US");
  url.searchParams.set("asins", asinsParam);
  url.searchParams.set("tk", computeSellerSpriteTk("", asinsParam));
  for (const [key, value] of Object.entries(EXTENSION_PARAMS)) url.searchParams.set(key, value);
  // Quá giờ / mất mạng → trả mã lỗi để lô được thử lại, không làm hỏng cả ngách (03/12/2026 SellerSprite chập chờn:
  // 3 ngách liền hỏng vì 1 lô quá 30 giây, máy quét nghỉ 1 giờ)
  // Mọi lượt gọi (cả lượt thử lại) đi qua nhịp chung của mọi luồng
  await paceSellerSprite();
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "Auth-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    return { code: "NETWORK", message: error instanceof Error ? error.message : String(error) };
  }
  if (response.status === 429) return { code: "HTTP_429", message: "Too many requests" };
  return response.json().catch(() => ({ code: `HTTP_${response.status}`, message: "Phản hồi không phải JSON" }));
}

/**
 * Tra số liệu cho danh sách ASIN; ASIN SellerSprite không có dữ liệu thì không nằm trong Map.
 * ASIN đã tra trong vài ngày (bộ nhớ sellersprite-cache) thì lấy lại, không gọi SellerSprite; bản ghi mới tra (của mọi
 * ASIN, kể cả ASIN sẽ bị bộ lọc loại) được lưu nguyên văn. `fresh` = luôn tra mới (bấm crawl lại).
 */
export async function lookupAsinMetrics(
  asins: string[],
  onProgress: (message: string) => void = () => {},
  onQuotaExceeded?: (message: string) => void,
  options: { fresh?: boolean } = {},
): Promise<Map<string, AsinMetrics>> {
  const all = Array.from(new Set(asins.map((a) => a.toUpperCase())));
  const result = new Map<string, AsinMetrics>();
  const cached = await readSellerSpriteCache(all, "metrics", onProgress, options.fresh ? 0 : undefined);
  for (const [asin, raw] of cached) {
    if (!raw) continue;
    const metrics = toMetrics(raw);
    if (metrics.asin) result.set(asin, metrics);
  }
  const unique = all.filter((asin) => !cached.has(asin));
  if (cached.size) onProgress(`SellerSprite: dùng lại bộ nhớ ${cached.size}/${all.length} ASIN, tra mới ${unique.length}`);
  if (!unique.length) return result;
  const fresh: SellerSpriteCacheEntry[] = [];
  try {
    return await lookupFresh(unique, result, fresh, onProgress, onQuotaExceeded);
  } finally {
    // Lưu cả khi bị chặn giữa chừng: các lô đã tra không phải tra lại
    if (fresh.length) await writeSellerSpriteCache(fresh, onProgress);
  }
}

async function lookupFresh(
  unique: string[],
  result: Map<string, AsinMetrics>,
  fresh: SellerSpriteCacheEntry[],
  onProgress: (message: string) => void,
  onQuotaExceeded?: (message: string) => void,
): Promise<Map<string, AsinMetrics>> {
  let token = await tokenSource.get();
  let failed = 0;
  let lastFailure: { code?: unknown; message?: unknown } = {};
  const batches = Math.ceil(unique.length / BATCH_SIZE);

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    let payload = await lookupBatch(batch, token);
    if (isAuthError(payload)) {
      token = await tokenSource.refresh(token);
      payload = await lookupBatch(batch, token);
    }
    // Lỗi tạm (quá giờ, phản hồi hỏng) → thử lại tối đa 2 lần, nghỉ 3 rồi 6 giây
    for (let retry = 1; retry <= 2 && payload.code !== "OK" && failureKind(payload) === "other"; retry++) {
      onProgress(`SellerSprite lô ${i / BATCH_SIZE + 1} lỗi tạm (${payload.code} ${String(payload.message ?? "").slice(0, 60)}) — thử lại`);
      await sleep(3_000 * retry);
      payload = await lookupBatch(batch, token);
    }
    if (payload.code !== "OK") {
      failed += 1;
      lastFailure = payload;
      onProgress(`SellerSprite lỗi ở lô ${i / BATCH_SIZE + 1}: ${payload.code} ${payload.message ?? ""}`);
      // Token hỏng / hết lượt thì các lô sau cũng hỏng — dừng ngay, không tốn thêm request
      const kind = failureKind(payload);
      if (kind === "quota" && onQuotaExceeded) {
        onQuotaExceeded(`SellerSprite báo hết lượt / bị giới hạn: ${payload.code} ${payload.message ?? ""}`);
        return result;
      }
      if (kind !== "other") {
        throw new SellerSpriteFailure(`SellerSprite ${kind === "auth" ? "từ chối token" : "báo hết lượt / bị giới hạn"}: ${payload.code} ${payload.message ?? ""}`, kind);
      }
      // Lỗi khác (mạng, phản hồi hỏng) vẫn còn sau 2 lần thử lại → một lô 20 ASIN không có số. Ngách cần số chính xác nên
      // báo lỗi cả lượt (không lưu lượt thiếu đè lượt tốt); lỗi mạng thì server cho quét lại sau 10 phút
      throw new SellerSpriteFailure(
        `SellerSprite lỗi ở lô ${i / BATCH_SIZE + 1}/${batches} (${payload.code} ${payload.message ?? ""}) — không lưu lượt thiếu số liệu`,
        kind,
      );
    } else {
      const seen = new Set<string>();
      for (const item of payload.data?.items ?? []) {
        const metrics = toMetrics(item);
        if (!metrics.asin) continue;
        result.set(metrics.asin, metrics);
        seen.add(metrics.asin);
        fresh.push({ asin: metrics.asin, kind: "metrics", data: item });
      }
      // ASIN trong lô mà SellerSprite không có bản ghi → nhớ "không có" (lần sau không hỏi lại trong vài ngày)
      for (const asin of batch) if (!seen.has(asin)) fresh.push({ asin, kind: "metrics", data: null });
    }
    onProgress(`SellerSprite: ${Math.min(i + BATCH_SIZE, unique.length)}/${unique.length} ASIN`);
  }
  // (Giữ phòng hờ: lỗi lô giờ đã báo lỗi ngay ở trên)
  if (batches > 0 && failed * 2 > batches) {
    throw new SellerSpriteFailure(
      `SellerSprite lỗi ${failed}/${batches} lô (lần cuối: ${lastFailure.code ?? ""} ${lastFailure.message ?? ""})`,
      failureKind(lastFailure),
    );
  }
  return result;
}

/** 50 keyword SV cao nhất/ASIN = 1 lượt gọi SellerSprite (1 trang), bỏ keyword search volume ≤ 20. */
const KEYWORDS_PER_ASIN = 50;
const KEYWORD_MIN_SEARCH_VOLUME = 20;

/**
 * Keyword ngược cho từng ASIN (mỗi ASIN = 1 lượt gọi SellerSprite, nên chỉ chạy cho ASIN được chọn). ASIN đã tra trong
 * vài ngày (bộ nhớ) thì lấy lại, không gọi. `fresh` = luôn tra mới (bấm crawl lại).
 */
export async function lookupKeywordRanks(
  allAsins: string[],
  onProgress: (message: string) => void = () => {},
  onQuotaExceeded?: (asin: string) => void,
  options: { fresh?: boolean } = {},
): Promise<Map<string, KeywordRank[]>> {
  const result = new Map<string, KeywordRank[]>();
  const cached = await readSellerSpriteCache(allAsins, "keywords", onProgress, options.fresh ? 0 : undefined);
  for (const [asin, data] of cached) {
    const keywords = cachedKeywords(data);
    if (keywords) result.set(asin, keywords);
  }
  const asins = allAsins.filter((asin) => !result.has(asin));
  if (result.size) onProgress(`Keyword: dùng lại bộ nhớ ${result.size}/${allAsins.length} ASIN, tra mới ${asins.length}`);
  const fresh: SellerSpriteCacheEntry[] = [];
  try {
    await lookupKeywordsFresh(asins, result, fresh, onProgress, onQuotaExceeded);
  } finally {
    if (fresh.length) await writeSellerSpriteCache(fresh, onProgress);
  }
  return result;
}

async function lookupKeywordsFresh(
  asins: string[],
  result: Map<string, KeywordRank[]>,
  fresh: SellerSpriteCacheEntry[],
  onProgress: (message: string) => void,
  onQuotaExceeded?: (asin: string) => void,
) {
  let emptyInRow = 0;
  for (let i = 0; i < asins.length; i++) {
    const asin = asins[i];
    // ASIN bán chạy gần như luôn có keyword: 3 ASIN liền trống → SellerSprite đang từ chối (hết lượt / lỗi) → dừng,
    // không đốt tiếp lượt gọi
    if (emptyInRow >= 3) {
      onProgress(`Keyword: 3 ASIN liền không có kết quả → dừng tra keyword ngách này (${i}/${asins.length})`);
      break;
    }
    try {
      // 1 ASIN = 1 trang = 1 lượt gọi (perAsinLimit 50); trước đây gọi liền không nghỉ → dồn lượt, bị chặn
      await paceSellerSprite();
      const { keywords, rawCount, quotaExceeded } = await reverseSellerSpriteKeywords([asin], "US", KEYWORDS_PER_ASIN, tokenSource, {
        perAsinLimit: KEYWORDS_PER_ASIN,
        minSearchVolume: KEYWORD_MIN_SEARCH_VOLUME,
      });
      // Trống thật (SellerSprite không trả dòng nào) mới tính là bị từ chối; bị lọc SV hết thì không
      emptyInRow = rawCount ? 0 : emptyInRow + 1;
      result.set(
        asin,
        keywords.map((k) => ({
          asin,
          keyword: k.keyword,
          organicRank: k.organic_rank,
          organicRankAt: k.organic_rank_at ?? null,
          adRank: k.ad_rank ?? null,
          adRankPage: k.ad_rank_page ?? null,
          adRankAt: k.ad_rank_at ?? null,
          purchases: k.purchases ?? null,
          purchaseRate: k.purchase_rate ?? null,
          bidMin: k.bid_min ?? null,
          bidMax: k.bid_max ?? null,
          sponsoredAsins: k.ad_products ?? null,
          competingProducts: k.competing_products ?? null,
          spr: k.spr ?? null,
          titleDensity: k.title_density ?? null,
          supplyDemandRatio: k.supply_demand_ratio ?? null,
          clickRate: k.click_rate ?? null,
          monthlySearches: k.monthly_searches ?? [],
          searchVolume: k.search_volume,
          cpc: k.cpc,
        })),
      );
      // Chỉ nhớ khi SellerSprite trả dòng thật (trống có thể là đang bị từ chối)
      if (rawCount) fresh.push({ asin, kind: "keywords", data: result.get(asin) });
      if (quotaExceeded) {
        onProgress(`Keyword: SellerSprite hết lượt / bị giới hạn ở ${asin} → bỏ qua phần rank còn lại`);
        onQuotaExceeded?.(asin);
        break;
      }
    } catch (error) {
      emptyInRow += 1;
      onProgress(`Keyword ${asin} lỗi: ${error instanceof Error ? error.message : String(error)}`);
    }
    if ((i + 1) % 10 === 0 || i === asins.length - 1) onProgress(`Keyword: ${i + 1}/${asins.length} ASIN`);
  }
}
