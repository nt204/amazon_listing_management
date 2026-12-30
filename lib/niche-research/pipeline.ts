// Luồng nghiên cứu ngách: search Amazon nhiều trang/kiểu sort → gộp theo ASIN → số liệu SellerSprite
// → bỏ ASIN giá thấp → AI phân loại ngách/phôi/POD/design (đọc tiêu đề, rồi xem ảnh với ASIN tiêu đề chưa đủ
// để kết luận) → bỏ ASIN không phải POD hoặc không có
// quote/text/art → keyword rank cho ASIN bán chạy nhất trong phần còn lại.
import { crawlAmazonSearchWithVariants, type SearchSort } from "./amazon-search";
import { classifyAsins } from "./classify";
import { refineWithImages } from "./classify-vision";
import { cacheProductType, canReuse, isSettled, lookupClassifications, saveClassifications } from "./classification-cache";
import {
  applyFilters,
  classificationExcludeReason,
  emptyExcludedCounts,
  fewReviewsExcludeReason,
  DEFAULT_FILTERS,
  describeExcluded,
  priceExcludeReason,
  rowMonthlyRevenue,
  type ExcludedCounts,
  type ResearchFilters,
} from "./filters";
import { Helium10UnavailableError, lookupCerebroKeywords } from "./helium10-batch";
import { H10_MAX_ASINS_PER_NICHE, lookupH10Sales } from "./h10-sales";
import { pickBackfillCandidates, type H10BackfillCandidate } from "./h10-backfill-score";
import { applyKnownRelevance, judgeRelevance, type KnownRelevance, OFF_TOPIC_WARN_PCT, type RelevanceExample, type RelevanceLevel, setRelevance } from "./relevance";
import { lookupAsinMetrics, lookupKeywordRanks, SellerSpriteFailure } from "./sellersprite-batch";
import { fixPrintHouseProduction, rowTitle, parseBoughtPastMonth, type AsinMetrics, type NicheResearchRow, type SearchHit } from "./types";

export interface NicheResearchOptions {
  seedKeyword: string;
  maxPages?: number;
  sorts?: SearchSort[];
  pagesBySort?: Partial<Record<SearchSort, number>>;
  /** Số ASIN (bán chạy nhất) được tra keyword ngược — mỗi ASIN tốn 1 lượt SellerSprite. 0 = bỏ qua. */
  keywordTop?: number;
  /** Bỏ qua bước AI phân loại (vd để chạy thử nhanh) — khi đó không lọc POD/design được. */
  skipClassify?: boolean;
  /** Kết quả kiểm tra chủ đề của lượt trước cùng keyword — ASIN đã có (tiêu đề không đổi) không hỏi AI lại. */
  knownRelevance?: KnownRelevance;
  /** Ví dụ mẫu từ phản hồi người dùng để AI chấm chủ đề chính xác hơn. */
  relevanceExamples?: RelevanceExample[];
  /** Keyword trùng nghĩa đã gộp vào keyword này — search thêm rồi gộp ASIN (NicheRunOptions.searchVariants). */
  searchVariants?: string[];
  /**
   * Kết quả search Amazon của lần quét trước bị SellerSprite làm hỏng (server giữ lại): có thì bỏ bước crawl Amazon,
   * chạy tiếp từ bước SellerSprite — không tốn thời gian/IP quét lại Amazon.
   */
  resumeHits?: SearchHit[];
  /** Không tra Helium 10 bù cho ASIN SellerSprite thiếu số liệu bán. */
  skipH10?: boolean;
  /** Không kiểm tra "ASIN có đúng chủ đề keyword không" — vd danh sách New Releases (không có keyword). */
  skipRelevance?: boolean;
  /** Nới kiểm tra chủ đề (dùng cho yêu cầu quét ngách cá nhân — chỉ đánh lạc đề khi rõ ràng khác chủ đề). */
  lenientRelevance?: boolean;
  /** Điều kiện giữ ASIN; mặc định chỉ POD có quote/text/art, giá từ $5. */
  filters?: ResearchFilters;
  /** Phôi đang nghiên cứu (ornament, mug, t-shirt…) — AI phân loại theo loại sản phẩm này. Trống = ornament. */
  productType?: string;
  onProgress?: (message: string) => void;
  /** Chụp ô kết quả search của từng ASIN (máy quét dùng làm minh chứng). */
  onCard?: (asin: string, jpeg: Buffer) => void;
  /**
   * Bung thêm child ASIN từ các nhóm có nhiều biến thể (dùng cho quét Store để không bị Amazon gộp variation
   * làm sót sản phẩm cùng parent). Chạy sau khi SellerSprite trả số `variations`.
   */
  expandVariations?: (parents: Array<{ asin: string; parentAsin: string | null; hit: SearchHit }>) => Promise<SearchHit[]>;
}

/** Gộp các lần thấy cùng ASIN: giữ lần thấy đầu tiên (thứ hạng tốt nhất theo thứ tự sort đã chạy). */
export function mergeHits(hits: SearchHit[]): Map<string, { hit: SearchHit; seenAt: string[] }> {
  const merged = new Map<string, { hit: SearchHit; seenAt: string[] }>();
  for (const hit of hits) {
    const label = `${hit.sort} p${hit.page}#${hit.position}${hit.sponsored ? " (ad)" : ""}`;
    const existing = merged.get(hit.asin);
    if (!existing) {
      merged.set(hit.asin, { hit, seenAt: [label] });
      continue;
    }
    existing.seenAt.push(label);
    // Từng thấy ở vị trí tự nhiên thì không coi là ASIN chỉ chạy quảng cáo
    if (existing.hit.sponsored && !hit.sponsored) existing.hit = { ...existing.hit, sponsored: false };
    if (!existing.hit.boughtText && hit.boughtText) existing.hit = { ...existing.hit, boughtText: hit.boughtText };
  }
  return merged;
}

/** Khung số liệu rỗng cho ASIN SellerSprite không có (bù sales từ nguồn khác). */
export function emptyMetrics(row: NicheResearchRow, title?: string | null, brand?: string | null): AsinMetrics {
  return {
    asin: row.hit.asin,
    parentAsin: null,
    title: title ?? row.hit.title,
    brand: brand ?? "",
    image: row.hit.image,
    price: null,
    monthlySales: null,
    monthlyRevenue: null,
    salesGrowth: null,
    bsr: null,
    bsrCategory: "",
    rating: null,
    reviews: null,
    reviewsDelta: null,
    fulfillment: "",
    sellerId: "",
    sellerName: "",
    sellerCountry: "",
    variations: null,
    availableDays: null,
    badges: [],
  };
}

/**
 * AI phân loại ngách + phôi + POD + design cho các dòng (gán `classification`). ASIN đã phân loại ở lượt trước
 * (tiêu đề không đổi, chưa quá 90 ngày) dùng lại, không gửi AI. AI lỗi phần lớn → ném lỗi (không lưu kết quả sai).
 * Dùng cho cả lượt quét lẫn Helium 10 bù số liệu ban đêm (h10-backfill.ts).
 */
export async function classifyRows(
  rows: NicheResearchRow[],
  options: { productType?: string; onProgress?: (message: string) => void },
) {
  await classifyRowsWithAi(rows, options);
  for (const row of rows) {
    if (!row.classification) continue;
    row.classification = fixPrintHouseProduction(row.classification, row.metrics?.brand ?? "", rowTitle(row));
  }
}

async function classifyRowsWithAi(
  rows: NicheResearchRow[],
  options: { productType?: string; onProgress?: (message: string) => void },
) {
  const log = options.onProgress ?? (() => { });
  const titleOf = (r: NicheResearchRow) => rowTitle(r);
  const cacheType = cacheProductType(options.productType);
  const cached = await lookupClassifications(rows.map((r) => r.hit.asin), cacheType, log);
  const fresh: NicheResearchRow[] = [];
  for (const row of rows) {
    const hit = cached[row.hit.asin];
    if (canReuse(hit, titleOf(row))) row.classification = { ...hit.classification, asin: row.hit.asin };
    else fresh.push(row);
  }
  const reused = rows.length - fresh.length;
  log(
    `3/4 AI phân loại ngách + phôi + POD + design (${fresh.length} ASIN` +
    (reused ? `; dùng lại phân loại cũ cho ${reused} ASIN` : "") +
    ")",
  );
  if (!fresh.length) return;
  const knownNiches = new Set(rows.flatMap((r) => (r.classification?.niche ? [r.classification.niche] : [])));
  const classes = await classifyAsins(
    fresh.map((r) => ({ asin: r.hit.asin, title: titleOf(r) })),
    { onProgress: log, productType: options.productType, knownNiches },
  );
  // AI lỗi (hết tiền CheapKeyAI, mất kết nối…) thì mọi ASIN thành "không phải POD" và ngách bị lưu rỗng →
  // báo lỗi để lượt được quét lại, không âm thầm lưu kết quả sai
  if (fresh.length >= 4 && classes.size < fresh.length / 2) {
    throw new Error(`AI phân loại lỗi: chỉ phân loại được ${classes.size}/${fresh.length} ASIN (kiểm tra CheapKeyAI, đăng nhập Claude và Codex).`);
  }
  for (const row of fresh) row.classification = classes.get(row.hit.asin) ?? null;
  await refineWithImages(fresh, { onProgress: log, productType: options.productType });
  // Lưu để lần sau dùng lại — chỉ dòng đã rõ (còn "unknown" thì lần sau AI thử lại)
  await saveClassifications(
    fresh.flatMap((r) =>
      isSettled(r.classification) ? [{ asin: r.hit.asin, title: titleOf(r), classification: r.classification }] : [],
    ),
    cacheType,
    log,
  );
}

/**
 * Ô search không hiện nhãn "bought" nhưng SellerSprite có ghi → điền vào hit.boughtText để mọi chỗ (lọc, hiển thị, Excel)
 * dùng như nhãn Amazon. Sửa tại chỗ, trả về số dòng đã điền.
 */
export function fillBoughtText(rows: NicheResearchRow[]): number {
  let filled = 0;
  for (const row of rows) {
    const bought = row.metrics?.boughtPastMonth;
    if (row.hit.boughtText || !bought) continue;
    row.hit = { ...row.hit, boughtText: `${bought >= 1000 && bought % 1000 === 0 ? `${bought / 1000}K` : bought}+ bought in past month` };
    filled += 1;
  }
  return filled;
}

/** Ngưỡng nghi số SellerSprite sai (đo 10/12/2026: sales ≥ 300 mà BSR > 200k — 63% cao gấp ≥ 3 lần nhãn Amazon). */
export const IMPLAUSIBLE_SALES_MIN = 300;
export const IMPLAUSIBLE_SALES_BSR = 200_000;
export const IMPLAUSIBLE_SALES_BADGE_RATIO = 3;

/**
 * Số SellerSprite cao bất thường so với BSR (sales ≥ 300 mà BSR > 200k, vd 7,503/tháng ở BSR 268k) và gấp ≥ 3 lần nhãn
 * "X+ bought in past month" của Amazon → tin nhãn Amazon (số thật, làm tròn xuống). Không có nhãn thì giữ nguyên (không
 * đủ căn cứ). Sửa tại chỗ, trả về số dòng đã đổi.
 */
export function distrustImplausibleSales(rows: NicheResearchRow[]): number {
  let changed = 0;
  for (const row of rows) {
    const m = row.metrics;
    if (!m || m.salesSource || m.monthlySales == null || m.bsr == null) continue;
    if (m.monthlySales < IMPLAUSIBLE_SALES_MIN || m.bsr <= IMPLAUSIBLE_SALES_BSR) continue;
    const bought = parseBoughtPastMonth(row.hit.boughtText ?? "");
    if (bought == null || m.monthlySales < bought * IMPLAUSIBLE_SALES_BADGE_RATIO) continue;
    row.metrics = {
      ...m,
      monthlySales: bought,
      monthlyRevenue: m.price != null ? Math.round(bought * m.price) : null,
      salesSource: "amazon_badge",
    };
    changed += 1;
  }
  return changed;
}

export interface NicheResearchResult {
  rows: NicheResearchRow[];
  /** Tổng ASIN khác nhau thấy trên search, trước khi lọc. */
  totalFound: number;
  excluded: ExcludedCounts;
  /** ASIN bị bỏ vì không có số liệu bán nhưng có dấu hiệu bán được → hàng chờ H10 tra ban đêm. */
  backfill: H10BackfillCandidate[];
  /** Danh sách gốc từ search Amazon (trước khi lọc) — server cất 7 ngày để lọc lại không phải crawl lại. */
  searchHits?: SearchHit[];
}

export async function runNicheResearch(options: NicheResearchOptions): Promise<NicheResearchResult> {
  const log = options.onProgress ?? (() => { });
  const filters = options.filters ?? DEFAULT_FILTERS;

  let hits: SearchHit[];
  if (options.resumeHits?.length) {
    hits = options.resumeHits;
    log(`1/4 Dùng lại kết quả search Amazon lần trước (${hits.length} lượt hiển thị) — không crawl lại Amazon`);
  } else {
    log(`1/4 Crawl search Amazon: "${options.seedKeyword}"`);
    hits = await crawlAmazonSearchWithVariants(options.seedKeyword, options.searchVariants, {
      maxPages: options.maxPages ?? 10,
      sorts: options.sorts,
      pagesBySort: options.pagesBySort,
      onProgress: log,
      onCard: options.onCard,
    });
  }
  try {
    return { ...(await researchFromHits(options, hits, log, filters)), searchHits: hits };
  } catch (error) {
    // Lỗi sau khi đã crawl xong (SellerSprite chặn/lỗi mạng, AI lỗi…) → trả kèm kết quả search để server giữ; lần sau
    // chạy tiếp từ bước SellerSprite, không crawl lại Amazon
    if (error && typeof error === "object") (error as { searchHits?: SearchHit[] }).searchHits = hits;
    throw error;
  }
}

async function researchFromHits(
  options: NicheResearchOptions,
  hits: SearchHit[],
  log: (message: string) => void,
  filters: ResearchFilters,
): Promise<NicheResearchResult> {
  const merged = mergeHits(hits);
  log(`→ ${hits.length} lượt hiển thị, ${merged.size} ASIN khác nhau`);

  log("2/4 Tra số liệu SellerSprite");
  let sellerSpriteLimited = false;
  const metrics = await lookupAsinMetrics(Array.from(merged.keys()), log, (message) => {
    sellerSpriteLimited = true;
    log(message);
  });
  log(`→ có số liệu ${metrics.size}/${merged.size} ASIN`);
  // SellerSprite chặn giữa chừng (robot check / hết lượt) thì các lô sau đều trống → lượt thiếu số liệu bán. Báo lỗi
  // để KHÔNG lưu lượt thiếu đè lên lượt tốt trước đó; server cho mọi luồng nghỉ rồi quét lại ngách này (09/12/2026:
  // 474 lượt bị chặn ngay lô đầu, chỉ còn ASIN có nhãn "bought" — trung bình 13 ASIN thay vì 30)
  if (sellerSpriteLimited) {
    throw new SellerSpriteFailure(
      `SellerSprite đang chặn (lấy được ${metrics.size}/${merged.size} ASIN) — không lưu lượt thiếu số liệu, ngách sẽ quét lại khi hết chặn.`,
      "quota",
    );
  }

  let allRows: NicheResearchRow[] = Array.from(merged.values()).map(({ hit, seenAt }) => ({
    hit,
    seenAt,
    metrics: metrics.get(hit.asin) ?? null,
    classification: null,
    keywords: [],
  }));
  const boughtFilled = fillBoughtText(allRows);
  if (boughtFilled) log(`→ ${boughtFilled} ASIN: ô search không hiện nhãn "bought", lấy theo SellerSprite`);
  const distrusted = distrustImplausibleSales(allRows);
  if (distrusted) log(`→ ${distrusted} ASIN: số SellerSprite quá cao so với BSR và nhãn Amazon → dùng nhãn "bought" của Amazon`);

  // Lọc sớm trước khi tốn lượt AI. Phải đứng SAU SellerSprite: ASIN mới ra bán được nhưng chưa có nhãn "bought" và ít
  // đánh giá chỉ nhận ra nhờ số bán (30/12/2026 lọc trước SellerSprite làm mất 178/937 ASIN đang bán ở 30 ngách mug)
  const early = emptyExcludedCounts();
  const searchedCount = allRows.length;
  ({ kept: allRows } = applyFilters(allRows, (row) => fewReviewsExcludeReason(row, filters), early));
  if (allRows.length < searchedCount) {
    log(`→ còn ${allRows.length} ASIN có bought, có số bán hoặc từ ${filters.minReviewsNoBought} đánh giá`);
  }

  if (options.expandVariations) {
    const parentGroups = new Map<string, { asin: string; parentAsin: string | null; hit: SearchHit }>();
    for (const row of allRows) {
      if ((row.metrics?.variations ?? 1) <= 1) continue;
      const key = row.metrics?.parentAsin || row.hit.asin;
      if (!parentGroups.has(key)) {
        parentGroups.set(key, { asin: row.hit.asin, parentAsin: row.metrics?.parentAsin ?? null, hit: row.hit });
      }
    }
    if (parentGroups.size > 0) {
      // Ưu tiên nhóm có sales cao nhất trước để khi giới hạn maxParents vẫn lấy đúng nhóm bán chạy nhất
      const sortedParents = Array.from(parentGroups.entries())
        .map(([key, seed]) => ({
          seed,
          sales: allRows.find((r) => (r.metrics?.parentAsin || r.hit.asin) === key)?.metrics?.monthlySales ?? 0,
        }))
        .sort((a, b) => b.sales - a.sales)
        .map((x) => x.seed);
      log(`Bung biến thể: kiểm tra ${sortedParents.length} nhóm có nhiều variation`);
      const extraRaw = await options.expandVariations(sortedParents).catch((error) => {
        log(`Bung biến thể lỗi, bỏ qua: ${error instanceof Error ? error.message : String(error)}`);
        return [] as SearchHit[];
      });
      const existingAsins = new Set(allRows.map((r) => r.hit.asin));
      const newHits: SearchHit[] = [];
      for (const h of extraRaw) {
        if (existingAsins.has(h.asin)) continue;
        existingAsins.add(h.asin);
        newHits.push(h);
      }
      if (newHits.length > 0) {
        log(`→ Tìm thêm ${newHits.length} child ASIN từ variation — tra số liệu SellerSprite`);
        let extraLimited = false;
        const extraMetrics = await lookupAsinMetrics(newHits.map((h) => h.asin), log, (message) => {
          extraLimited = true;
          log(message);
        });
        if (extraLimited) {
          throw new SellerSpriteFailure(
            `SellerSprite đang chặn khi tra variation (${extraMetrics.size}/${newHits.length} ASIN) — ngách sẽ quét lại khi hết chặn.`,
            "quota",
          );
        }
        const extraRows: NicheResearchRow[] = newHits.map((hit) => ({
          hit,
          seenAt: [`variation p${hit.page}#${hit.position}`],
          metrics: extraMetrics.get(hit.asin) ?? null,
          classification: null,
          keywords: [],
        }));
        fillBoughtText(extraRows);
        distrustImplausibleSales(extraRows);
        allRows.push(...extraRows);
      }
    }
  }

  // Helium 10 bù sales cho ASIN SellerSprite không có số liệu bán (ưu tiên vị trí cao trên search).
  // NICHE_RESEARCH_SKIP_H10=1 tắt hẳn (04/12/2026 tắt trên máy quét: Sales Estimator cũ trả 429 ngay cả khi chỉ tra
  // 40 ASIN/ngách). Từ 09/12/2026 tra bằng Xray theo lô 50 ASIN (h10-sales.ts) — bật lại bằng cách bỏ biến này.
  if (!options.skipH10 && process.env.NICHE_RESEARCH_SKIP_H10 !== "1") {
    const missing = allRows
      .filter((r) => r.metrics?.monthlySales == null)
      .sort((a, b) => a.hit.page - b.hit.page || a.hit.position - b.hit.position)
      .slice(0, H10_MAX_ASINS_PER_NICHE);
    if (missing.length) {
      log(`Helium 10: tra sales cho ${missing.length} ASIN SellerSprite chưa có số liệu`);
      const h10 = await lookupH10Sales(missing.map((r) => r.hit.asin), log);
      let filled = 0;
      const fetchedAt = new Date().toISOString();
      for (const row of missing) {
        const found = h10.get(row.hit.asin);
        if (found?.sales == null) continue;
        filled += 1;
        row.h10 = { monthlySales: found.sales, bsr: found.bsr, fetchedAt };
        row.metrics = {
          ...(row.metrics ?? emptyMetrics(row, found.title, found.brand)),
          monthlySales: found.sales,
          bsr: row.metrics?.bsr ?? found.bsr,
          salesSource: "helium10",
          // Xray trả số con (riêng ASIN) — Sales Estimator (số cả nhóm) không còn dùng ở đây
          salesLevel: "asin",
          variations: row.metrics?.variations ?? found.variations ?? null,
          parentAsin: row.metrics?.parentAsin || found.parentAsin || null,
          parentSales: found.parentSales ?? null,
        };
      }
      log(`→ Helium 10 bù được ${filled}/${missing.length} ASIN`);
    }
  }

  // Vẫn thiếu sales → lấy nhãn "50+ bought in past month" trên trang search (số tối thiểu, riêng ASIN con).
  // Amazon chỉ hiện nhãn khi bán từ ~50/tháng → đủ biết doanh thu vượt ngưỡng, không loại oan ASIN bán được.
  let badgeFilled = 0;
  for (const row of allRows) {
    if (row.metrics?.monthlySales != null) continue;
    const bought = parseBoughtPastMonth(row.hit.boughtText ?? "");
    if (bought == null) continue;
    badgeFilled += 1;
    row.metrics = {
      ...(row.metrics ?? emptyMetrics(row)),
      monthlySales: bought,
      salesSource: "amazon_badge",
    };
  }
  if (badgeFilled) log(`→ Nhãn "bought in past month" của Amazon bù sales cho ${badgeFilled} ASIN còn thiếu`);

  if (sellerSpriteLimited && filters.minRevenue && allRows.length && allRows.every((row) => rowMonthlyRevenue(row) == null)) {
    throw new SellerSpriteFailure("Thiếu dữ liệu bán sau giới hạn SellerSprite, ngách cần được quét lại.", "quota_for_sales");
  }

  // ASIN sắp bị bỏ vì không có số liệu bán nhưng có dấu hiệu bán được → H10 tra chậm ban đêm (server)
  const backfill = filters.minRevenue
    ? pickBackfillCandidates(allRows, { seedKeyword: options.seedKeyword, productType: options.productType })
    : [];
  if (backfill.length) log(`→ ${backfill.length} ASIN chưa có số liệu bán đáng tra Helium 10 ban đêm`);

  // Lọc giá trước khi tốn lượt AI
  let { kept: rows, counts: excluded } = applyFilters(allRows, (row) => priceExcludeReason(row, filters), early);

  if (!options.skipClassify) {
    await classifyRows(rows, { productType: options.productType, onProgress: log });
    ({ kept: rows, counts: excluded } = applyFilters(
      rows,
      (row) => classificationExcludeReason(row, filters),
      excluded,
    ));
  }
  log(`→ giữ ${rows.length}/${allRows.length + early.few_reviews} ASIN, ${describeExcluded(excluded, filters)}`);

  // AI kiểm tra ASIN có đúng chủ đề keyword không ("singer ornament" ra máy khâu Singer…). Dòng lạc đề vẫn lưu
  // (offTopic=true) nhưng không tính vào tổng/thống kê và không tốn lượt keyword rank. Vài ASIN AI không trả lời → coi là đúng chủ đề.
  if (!options.skipClassify && !options.skipRelevance && rows.length) {
    let unjudged = 0;
    let asked = 0;
    try {
      const pending = applyKnownRelevance(rows, options.knownRelevance, options.seedKeyword);
      if (pending.length < rows.length) log(`→ Chủ đề: dùng lại kết quả lượt trước cho ${rows.length - pending.length} ASIN`);
      const verdicts = pending.length
        ? await judgeRelevance(
          options.seedKeyword,
          pending.map((r) => ({
            asin: r.hit.asin,
            title: rowTitle(r),
            niche: r.classification?.niche,
            sales: r.metrics?.monthlySales,
          })),
          { onProgress: log, examples: options.relevanceExamples },
        )
        : new Map<string, RelevanceLevel>();
      for (const row of pending) {
        const level = verdicts.get(row.hit.asin);
        if (level) setRelevance(row, level);
      }
      asked = pending.length;
      unjudged = pending.filter((r) => !verdicts.has(r.hit.asin)).length;
      const off = rows.filter((r) => r.offTopic).length;
      log(`→ Chủ đề: ${off}/${rows.length} ASIN lạc đề so với "${options.seedKeyword}"` +
        (off * 100 >= rows.length * OFF_TOPIC_WARN_PCT ? " — keyword có thể không khớp ngách" : ""));
    } catch (error) {
      log(`Kiểm tra chủ đề lỗi, bỏ qua: ${error instanceof Error ? error.message : String(error)}`);
    }
    // Quá nửa chưa được chấm → báo lỗi để quét lại (giữ kết quả search), không lưu ngách lẫn hàng lạc đề đè lên lượt tốt
    if (asked >= 10 && unjudged * 2 > asked) {
      throw new Error(`Thiếu bước xét chủ đề: AI chưa chấm được ${unjudged}/${asked} ASIN — không lưu lượt này, ngách sẽ quét lại.`);
    }
  }

  const keywordTop = options.keywordTop ?? 50;
  if (keywordTop > 0 && sellerSpriteLimited) {
    log("4/4 Bỏ qua Keyword rank vì SellerSprite hết lượt / bị giới hạn");
  } else if (keywordTop > 0) {
    const topAsins = [...rows]
      .filter((r) => !r.offTopic && (r.metrics?.monthlySales ?? 0) > 0)
      .sort((a, b) => (b.metrics?.monthlySales ?? 0) - (a.metrics?.monthlySales ?? 0))
      .slice(0, keywordTop)
      .map((r) => r.hit.asin);
    // Cerebro (đủ search volume keyword đuôi dài, CPR, keyword sales…) chỉ bật khi đặt
    // NICHE_RESEARCH_KEYWORD_SOURCE=helium10 — tốn lượt H10. Mặc định SellerSprite.
    const useCerebro = process.env.NICHE_RESEARCH_KEYWORD_SOURCE?.trim().toLowerCase() === "helium10";
    log(`4/4 Keyword rank cho ${topAsins.length} ASIN bán chạy nhất (${useCerebro ? "Helium 10 Cerebro" : "SellerSprite"})`);
    let ranks = new Map<string, NicheResearchRow["keywords"]>();
    let fallbackAsins = topAsins;
    if (useCerebro) {
      try {
        const cerebro = await lookupCerebroKeywords(topAsins, log);
        ranks = cerebro.keywords;
        for (const row of rows) {
          const sales = cerebro.sales.get(row.hit.asin);
          if (sales) row.h10 = sales;
        }
        fallbackAsins = cerebro.quotaExceeded ? [] : topAsins.filter((asin) => !ranks.has(asin));
      } catch (error) {
        if (!(error instanceof Helium10UnavailableError)) throw error;
        log(`Helium 10 không dùng được (${error.message.slice(0, 120)}) → dùng SellerSprite`);
      }
    }
    if (fallbackAsins.length) {
      if (useCerebro) log(`SellerSprite cho ${fallbackAsins.length} ASIN Cerebro chưa có`);
      let rankBlockedAt: string | null = null;
      const ss = await lookupKeywordRanks(fallbackAsins, log, (asin) => { rankBlockedAt = asin; });
      // Bị chặn giữa phần keyword rank → lượt thiếu rank. Báo lỗi như chặn ở bước số liệu: mọi luồng nghỉ, quét lại sau
      if (rankBlockedAt) {
        throw new SellerSpriteFailure(
          `SellerSprite đang chặn (keyword rank dừng ở ${rankBlockedAt}, có ${ss.size}/${fallbackAsins.length} ASIN) — không lưu lượt thiếu số liệu, ngách sẽ quét lại khi hết chặn.`,
          "quota",
        );
      }
      for (const [asin, list] of ss) ranks.set(asin, list.map((k) => ({ ...k, source: "sellersprite" as const })));
    }
    for (const row of rows) row.keywords = ranks.get(row.hit.asin) ?? [];
  }

  return { rows, totalFound: allRows.length + early.few_reviews, excluded, backfill };
}
