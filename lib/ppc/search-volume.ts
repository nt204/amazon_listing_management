// lib/ppc/search-volume.ts
// Search volume (Helium 10) cho Target / Search Term:
// - Cerebro theo nhóm ASIN đang chạy ads → mỗi lượt trả hàng trăm keyword kèm volume (nguồn chính)
// - Magnet theo từng keyword để lấp các keyword tốn spend nhất còn thiếu
// Volume được cache trong keyword_search_volumes, làm mới theo tháng lịch: dữ liệu lấy trước ngày 1 của tháng này
// coi như cũ (khớp chu kỳ hạn mức Cerebro/Magnet, cũng tính theo tháng lịch).
// ASIN nào cần quét (store, ngưỡng spend 30 ngày, bao lâu kéo lại rank) theo cấu hình ở Admin → H10
// (lib/ppc/h10-rank-crawl-config.ts).
import { createHash } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiError } from "@/lib/api-guard";
import { getAppSetting, getDatabaseClient, setAppSetting } from "@/lib/db";
import {
  DEFAULT_H10_RANK_CRAWL_CONFIG,
  H10_RANK_CRAWL_CONFIG_KEY,
  describeH10RankCrawlScope,
  normalizeH10RankCrawlConfig,
  type H10RankCrawlConfig,
} from "@/lib/ppc/h10-rank-crawl-config";
import { PPC_TO_ACCOUNTING_STORE_NAME_MAP } from "@/lib/ppc/store-aliases";
import { currentVolumeRecords, warnHistory, writeKeywordMonths } from "@/lib/niche-research/market-history";
import {
  getHelium10PlaywrightConfig,
  mineHelium10Keywords,
  validateHelium10Session,
  type Helium10KeywordItem,
} from "@/lib/helium10-playwright";

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;
type Marketplace = "US" | "UK" | "DE" | "JP" | "CA";

const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
};

const LOOKBACK_DAYS = envInt("PPC_SEARCH_VOLUME_LOOKBACK_DAYS", 60);
// H10 Cerebro (search/single) chỉ tìm MỘT ASIN mỗi lượt — gộp 10 ASIN thì 9 ASIN sau không hề được quét (vẫn bị đánh dấu
// xong) và không có rank. Rank Organic/Sponsored cũng chỉ có cho đúng ASIN được tìm → mỗi lượt 1 ASIN.
const CEREBRO_ASINS_PER_CALL = 1;
// Số keyword tối đa đọc về mỗi lượt (nhiều trang, không tốn thêm lượt H10). Trước đây chỉ 1.000 dòng cho 10 ASIN →
// 1.457 lượt tháng 11 dừng đúng ở 998–1.000 dòng, keyword target như "gift fo wife" ở trang sau bị bỏ.
const CEREBRO_ROWS_PER_CALL = Math.max(1000, envInt("PPC_SEARCH_VOLUME_CEREBRO_ROWS", 30000));
const MAGNET_ROWS_PER_CALL = Math.max(200, envInt("PPC_SEARCH_VOLUME_MAGNET_ROWS", 2000));
// Cerebro: 0 = không đặt hạn mức trong app — quét tới khi H10 báo hết lượt ("Not enough uses") thì dừng, giữ checkpoint.
// (Trước đây 300/tháng chặn job dù H10 vẫn còn lượt; lượt H10 dùng chung với người dùng khác và đặt lại theo chu kỳ thanh toán.)
// Muốn chừa lượt cho người khác thì đặt PPC_SEARCH_VOLUME_CEREBRO_MONTHLY_BUDGET > 0.
const CEREBRO_MONTHLY_BUDGET = envInt("PPC_SEARCH_VOLUME_CEREBRO_MONTHLY_BUDGET", 0);
const cerebroBudgetReached = (used: number) => CEREBRO_MONTHLY_BUDGET > 0 && used >= CEREBRO_MONTHLY_BUDGET;
// Magnet: 150 lượt/tháng
const MAGNET_MONTHLY_BUDGET = envInt("PPC_SEARCH_VOLUME_MAGNET_MONTHLY_BUDGET", 150);
// 0 = không giới hạn: chạy tới khi quét hết ASIN hoặc hết hạn mức tháng (checkpoint giữ phần còn lại)
const CEREBRO_PER_RUN = envInt("PPC_SEARCH_VOLUME_CEREBRO_PER_RUN", 0);
// 0 = không giới hạn mỗi lần chạy: dùng hết phần hạn mức Magnet còn lại của tháng (cron chỉ chạy 1 lần/tháng)
const MAGNET_PER_RUN = envInt("PPC_SEARCH_VOLUME_MAGNET_PER_RUN", 0);
const CALL_DELAY_MS = envInt("PPC_SEARCH_VOLUME_CALL_DELAY_MS", 1500);
// Không có heartbeat trong khoảng này → coi như process đã chết (1 lượt Cerebro chậm nhất ~4 phút)
const STALE_RUN_MINUTES = envInt("PPC_SEARCH_VOLUME_STALE_MINUTES", 15);
// Lượt đang chạy tự ghi heartbeat đều đặn, nên im lặng quá RESUME_SILENT_MINUTES là tiến trình cũ đã chết (deploy) → chạy tiếp
const HEARTBEAT_MS = 30_000;
const RESUME_SILENT_MINUTES = 3;
const RESUME_POLL_MS = 30_000;
/** Tự chạy tiếp tối đa bấy nhiêu lần liền nhau mà không quét thêm được ASIN nào. */
const MAX_IDLE_RESUMES = 3;
// ASIN lỗi được thử lại tối đa bấy nhiêu lần trong 1 tháng
const MAX_ASIN_ATTEMPTS = 4;
const MAX_CONSECUTIVE_FAILURES = 5;

// Target không phải keyword: auto target, biểu thức asin=/category=/asin-expanded=, ASIN trần (luôn bắt đầu "B0").
// Không dùng ^b[a-z0-9]{9}$: khớp nhầm từ thường 10 ký tự như "bridesmaid", "basketball".
const NON_KEYWORD_TARGETS = /^(close-match|loose-match|substitutes|complements)$|^(asin|category)(-[a-z]+)?=|^b0[a-z0-9]{8}$|[=<>]/i;

/** Chuẩn hóa keyword để khớp giữa Amazon Ads (có "+" ở broad modifier) và Helium 10. */
export function normalizeKeyword(raw: string | null | undefined): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Khóa khớp lỏng: bỏ dấu nháy. Amazon ghi "mother's gifts", Helium 10 thường trả "mothers gifts" (có lúc giữ dấu nháy)
 * → khớp nguyên văn trước, không có số thì khớp theo khóa này. Phải trùng bộ ký tự với kw_loose() (migration 162).
 */
export function looseKeyword(norm: string): string {
  return norm.replace(/['’‘`´]/g, "");
}

const hasVolume = (value: number | null | undefined) => typeof value === "number" && value > 0;

export function isKeywordTarget(raw: string | null | undefined): boolean {
  const keyword = normalizeKeyword(raw);
  return keyword.length > 0 && !NON_KEYWORD_TARGETS.test(keyword);
}

export type KeywordVolume = {
  searchVolume: number | null;
  searchVolumeTrend: number | null;
  fetchedAt: string;
};

export async function getKeywordVolumes(
  sql: Sql,
  keywords: Array<string | null | undefined>,
  marketplace = "US",
): Promise<Map<string, KeywordVolume>> {
  const norms = Array.from(new Set(keywords.filter(isKeywordTarget).map(normalizeKeyword)));
  if (norms.length === 0) return new Map();
  const looses = Array.from(new Set(norms.map(looseKeyword)));
  const rows = await sql<Array<{
    keyword_norm: string;
    loose: string;
    search_volume: number | null;
    search_volume_trend: string | null;
    fetched_at: string;
  }>>`
    SELECT keyword_norm, kw_loose(keyword_norm) AS loose, search_volume, search_volume_trend, fetched_at::text
    FROM keyword_search_volumes
    WHERE marketplace = ${marketplace} AND kw_loose(keyword_norm) IN ${sql(looses)}
  `;
  const exact = new Map(rows.map((row) => [row.keyword_norm, row]));
  const bestLoose = new Map<string, typeof rows[number]>();
  for (const row of rows) {
    if (!hasVolume(row.search_volume)) continue;
    const current = bestLoose.get(row.loose);
    if (!current || (row.search_volume as number) > (current.search_volume as number)) bestLoose.set(row.loose, row);
  }
  const result = new Map<string, KeywordVolume>();
  for (const norm of norms) {
    const exactRow = exact.get(norm);
    const row = exactRow && hasVolume(exactRow.search_volume) ? exactRow : bestLoose.get(looseKeyword(norm)) ?? exactRow;
    if (!row) continue;
    result.set(norm, {
      searchVolume: row.search_volume,
      searchVolumeTrend: row.search_volume_trend === null ? null : Number(row.search_volume_trend),
      fetchedAt: row.fetched_at,
    });
  }
  return result;
}

/**
 * Gắn searchVolume / searchVolumeTrend / estImpressionShare vào từng dòng.
 * estImpressionShare = impressions / (volume tháng × số ngày phủ / 30), chỉ có nghĩa khi keyword = đúng truy vấn
 * (search term, hoặc target Exact) nên các trường hợp khác để null.
 */
export async function attachSearchVolumes<T extends { impressions: number; asin?: string | null }>(
  sql: Sql,
  items: T[],
  options: {
    keywordOf: (item: T) => string | null | undefined;
    coverageDaysOf: (item: T) => number;
    shareApplies: (item: T) => boolean;
    marketplace?: string;
  },
): Promise<Array<T & {
  searchVolume: number | null;
  searchVolumeTrend: number | null;
  estImpressionShare: number | null;
  organicRank: number | null;
  sponsoredRank: number | null;
}>> {
  const mp = options.marketplace || "US";
  const volumes = await getKeywordVolumes(sql, items.map(options.keywordOf), mp);

  // Rank (organic / sponsored) là vị trí của MỘT ASIN cho một keyword → chỉ lấy đúng cặp ASIN + keyword của dòng.
  // Dòng không biết ASIN thì để trống (trước đây lấy rank của ASIN bất kỳ có cùng keyword → số của sản phẩm khác).
  const asinOf = (item: T) => (item.asin || "").trim().toUpperCase();
  const asins = Array.from(new Set(items.map(asinOf).filter(Boolean)));
  const norms = Array.from(new Set(items.filter((i) => asinOf(i)).map((i) => normalizeKeyword(options.keywordOf(i))).filter(Boolean)));
  const looses = Array.from(new Set(norms.map(looseKeyword)));
  // Khóa nguyên văn "asin:keyword" ưu tiên; "asin:~loose" là dự phòng khi chỉ khác dấu nháy
  const rankMap = new Map<string, { organicRank: number | null; sponsoredRank: number | null }>();

  if (asins.length > 0 && norms.length > 0) {
    try {
      const rankRows = await sql<Array<{
        asin: string;
        keyword_norm: string;
        organic_rank: number | null;
        sponsored_rank: number | null;
      }>>`
        SELECT asin, keyword_norm, organic_rank, sponsored_rank
        FROM ppc_asin_keyword_rankings
        WHERE marketplace = ${mp} AND asin IN ${sql(asins)} AND kw_loose(keyword_norm) IN ${sql(looses)}
      `;
      for (const row of rankRows) {
        const rank = { organicRank: row.organic_rank, sponsoredRank: row.sponsored_rank };
        rankMap.set(`${row.asin}:${row.keyword_norm}`, rank);
        const looseKey = `${row.asin}:~${looseKeyword(row.keyword_norm)}`;
        const current = rankMap.get(looseKey);
        if (!current || (current.organicRank == null && row.organic_rank != null)) rankMap.set(looseKey, rank);
      }
    } catch {}
  }

  return items.map((item) => {
    const kwNorm = normalizeKeyword(options.keywordOf(item));
    const volume = volumes.get(kwNorm);
    const searchVolume = volume?.searchVolume ?? null;
    const coverageDays = Math.max(1, options.coverageDaysOf(item));
    const expectedSearches = searchVolume ? (searchVolume * coverageDays) / 30 : 0;
    const estImpressionShare = expectedSearches > 0 && options.shareApplies(item)
      ? Math.round((item.impressions / expectedSearches) * 1000) / 10
      : null;

    const asin = asinOf(item);
    const exactRank = asin ? rankMap.get(`${asin}:${kwNorm}`) : undefined;
    const rankInfo = exactRank?.organicRank != null ? exactRank : (asin ? rankMap.get(`${asin}:~${looseKeyword(kwNorm)}`) : undefined) ?? exactRank;

    return {
      ...item,
      searchVolume,
      searchVolumeTrend: volume?.searchVolumeTrend ?? null,
      estImpressionShare,
      organicRank: rankInfo?.organicRank ?? null,
      sponsoredRank: rankInfo?.sponsoredRank ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Sync job
// ---------------------------------------------------------------------------
// Checkpoint theo từng ASIN (keyword_search_volume_asin_queries): mỗi lượt chỉ quét ASIN chưa xong trong tháng này,
// nên dừng / hết quota / server restart đều chạy tiếp được từ chỗ cũ mà không tốn lại lượt Cerebro.

export type SearchVolumeSyncRun = {
  id: string;
  team_id: string;
  store_id: string | null;
  store_name: string | null;
  status: "running" | "completed" | "failed" | "interrupted";
  cerebro_calls: number;
  magnet_calls: number;
  asins_queried: number;
  asins_total: number | null;
  asins_done: number | null;
  keywords_upserted: number;
  keywords_total: number | null;
  missing_before: number;
  missing_after: number;
  message: string | null;
  /** Phạm vi lượt chạy (store · ngưỡng spend · chu kỳ), null với lượt cũ trước khi có cấu hình. */
  scope_label: string | null;
  started_at: string;
  heartbeat_at: string | null;
  finished_at: string | null;
};

export type SearchVolumeCoverage = {
  // null = chưa tính được (đang gom keyword hoặc lỗi DB) — không hiển thị số đoán
  keywords: number | null;
  withVolume: number | null;
  missing: number | null;
};

export type SearchVolumeAsinCoverage = {
  total: number;
  done: number;
  pending: number;
  failed: number | null;
  withRank: number | null;
};

export type SearchVolumeStatus = {
  /** Cấu hình đang áp dụng cho phạm vi đang xem (Admin → H10) và mô tả ngắn của nó. */
  scope: { config: H10RankCrawlConfig; label: string };
  latestRun: SearchVolumeSyncRun | null;
  recentRuns: SearchVolumeSyncRun[];
  coverage: SearchVolumeCoverage;
  asins: SearchVolumeAsinCoverage | null;
  budget: { cerebroUsed: number; cerebroLimit: number; magnetUsed: number; magnetLimit: number };
};

async function monthlyUsage(sql: Sql) {
  // Tài khoản Helium 10 dùng chung toàn hệ thống → tính hạn mức trên mọi team
  const [row] = await sql<Array<{ cerebro: number; magnet: number }>>`
    SELECT
      COALESCE(SUM(cerebro_calls), 0)::integer
        -- lượt Cerebro mới tạo từ nút "Crawl H10" theo ASIN (lib/ppc/h10-asin-crawl.ts) cũng trừ vào hạn mức tháng
        + (SELECT COUNT(DISTINCT (asin, finished_at))::integer FROM h10_asin_crawl_jobs
           WHERE status = 'done' AND reused = false AND finished_at >= date_trunc('month', NOW())) AS cerebro,
      COALESCE(SUM(magnet_calls), 0)::integer AS magnet
    FROM ppc_search_volume_sync_runs
    WHERE started_at >= date_trunc('month', NOW())
  `;
  return { cerebro: row?.cerebro || 0, magnet: row?.magnet || 0 };
}

// Tên kế toán → tên store PPC (WARMSTOREY → HSOSTORE): gõ tên nào cũng ra cùng một store
const STORE_ALIASES: Record<string, string> = Object.fromEntries(
  Object.entries(PPC_TO_ACCOUNTING_STORE_NAME_MAP).map(([ppc, accounting]) => [accounting.toLowerCase(), ppc.toLowerCase()]),
);

type PpcStoreRow = { id: string; name: string; marketplace: string };

export async function getH10RankCrawlConfig(): Promise<H10RankCrawlConfig> {
  return normalizeH10RankCrawlConfig(await getAppSetting(H10_RANK_CRAWL_CONFIG_KEY) ?? DEFAULT_H10_RANK_CRAWL_CONFIG);
}

export async function saveH10RankCrawlConfig(teamId: string, raw: unknown): Promise<H10RankCrawlConfig> {
  const config = normalizeH10RankCrawlConfig(raw);
  config.stores = config.stores.map((name) => (STORE_ALIASES[name.toLowerCase()] || name).toUpperCase());
  config.stores = Array.from(new Set(config.stores)).sort();
  if (config.stores.length) {
    const sql = await getDatabaseClient();
    await resolveStoresByNames(sql, teamId, config.stores);
  }
  await setAppSetting(H10_RANK_CRAWL_CONFIG_KEY, config);
  return config;
}

async function resolveStoresByNames(sql: Sql, teamId: string, names: string[]) {
  const wanted = names.map((name) => (STORE_ALIASES[name.toLowerCase()] || name).toUpperCase());
  const stores = await sql<PpcStoreRow[]>`
    SELECT id, name, marketplace FROM ppc_stores
    WHERE team_id = ${teamId}
      ${wanted.length ? sql`AND upper(name) IN ${sql(wanted)}` : sql``}
    ORDER BY name
  `;
  const found = new Set(stores.map((store) => store.name.toUpperCase()));
  const missingStores = wanted.filter((name) => !found.has(name));
  if (missingStores.length) throw new ApiError(`Không tìm thấy store PPC: ${missingStores.join(", ")}.`, 404);
  if (stores.length === 0) throw new ApiError("Chưa có store PPC nào.", 404);
  return stores;
}

/**
 * Phạm vi một lượt: storeName cụ thể (nút ở trang PPC, script truyền 1 store) = cấu hình đã lưu nhưng chỉ store đó;
 * không truyền / "ALL" = đúng cấu hình đã lưu ở Admin → H10.
 */
async function resolveCrawlScope(sql: Sql, teamId: string, storeName?: string) {
  const saved = await getH10RankCrawlConfig();
  const single = storeName && storeName.toUpperCase() !== "ALL";
  const config: H10RankCrawlConfig = single
    ? { ...saved, stores: [(STORE_ALIASES[storeName.toLowerCase()] || storeName).toUpperCase()] }
    : saved;
  const stores = await resolveStoresByNames(sql, teamId, config.stores);
  return {
    config,
    label: describeH10RankCrawlScope(config),
    stores,
    // store_id của run: 1 store thì ghi id để lịch sử lọc được, nhiều store / tất cả thì null
    storeId: stores.length === 1 && config.stores.length === 1 ? stores[0].id : null,
    freshSince: freshSinceOf(config),
  };
}
type CrawlScope = Awaited<ReturnType<typeof resolveCrawlScope>>;

/** ASIN đã quét thành công sau mốc này thì coi như còn mới (không quét lại). */
function freshSinceOf(config: H10RankCrawlConfig) {
  if (config.refreshDays) return new Date(Date.now() - config.refreshDays * 86_400_000);
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/** Gom store theo marketplace: ASIN / keyword phải tra đúng chợ của store (ALL có thể lẫn US, UK, DE...). */
function groupStoresByMarketplace(stores: Array<{ id: string; marketplace: string }>) {
  const groups = new Map<Marketplace, string[]>();
  for (const store of stores) {
    const marketplace = (store.marketplace || "US").toUpperCase() as Marketplace;
    groups.set(marketplace, [...(groups.get(marketplace) || []), store.id]);
  }
  return groups;
}

const marketKey = (marketplace: string, keyword: string) => `${marketplace}|${keyword}`;
function splitMarketKey(key: string) {
  const sep = key.indexOf("|");
  return { marketplace: key.slice(0, sep) as Marketplace, keyword: key.slice(sep + 1) };
}

/** Keyword (target dạng keyword + search term) của các store, xếp theo spend để ưu tiên lấp volume. */
/**
 * Bước gom này đọc ~10 GB bảng facts (40–47 giây). Mỗi lượt lưu kết quả ra file tạm; lượt tự chạy tiếp sau deploy dùng lại
 * trong 24 giờ để nhiều lần deploy trong ngày không làm web lag.
 */
const KEYWORD_SPEND_CACHE_MS = 24 * 3_600_000;
const keywordSpendCacheFile = (storeIds: string[]) =>
  join(tmpdir(), `nce-h10-keyword-spend-${createHash("sha256").update([...storeIds].sort().join(",")).digest("hex").slice(0, 16)}.json`);

async function readKeywordSpendCache(storeIds: string[]) {
  try {
    const file = keywordSpendCacheFile(storeIds);
    if (Date.now() - (await stat(file)).mtimeMs > KEYWORD_SPEND_CACHE_MS) return null;
    return new Map(JSON.parse(await readFile(file, "utf8")) as Array<[string, number]>);
  } catch {
    return null; // chưa có / hỏng → gom lại từ DB
  }
}

async function writeKeywordSpendCache(storeIds: string[], spend: Map<string, number>) {
  const file = keywordSpendCacheFile(storeIds);
  try {
    await writeFile(`${file}.tmp`, JSON.stringify([...spend]), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  } catch (error) {
    console.warn("[Search Volume] Không lưu được kết quả gom keyword:", error instanceof Error ? error.message : String(error));
  }
}

async function collectKeywordSpend(sql: Sql, storeIds: string[], reuse = false) {
  const cached = reuse ? await readKeywordSpendCache(storeIds) : null;
  if (cached) return cached;
  const rows = await sql<Array<{ keyword: string; spend: string }>>`
    SELECT keyword, SUM(spend)::numeric AS spend FROM (
      SELECT lower(trim(p.target_expression)) AS keyword, p.spend
      FROM ppc_performance_facts p
      WHERE p.store_id IN ${sql(storeIds)}
        AND p.grain = 'TARGET'
        AND p.match_type IN ('Exact', 'Phrase', 'Broad')
        AND p.report_end_date >= CURRENT_DATE - ${LOOKBACK_DAYS}::integer
      UNION ALL
      SELECT lower(trim(t.customer_search_term)) AS keyword, t.spend
      FROM ppc_search_terms t
      WHERE t.store_id IN ${sql(storeIds)}
        AND t.report_date >= CURRENT_DATE - ${LOOKBACK_DAYS}::integer
    ) k
    GROUP BY keyword
  `;
  const spendByKeyword = new Map<string, number>();
  for (const row of rows) {
    if (!isKeywordTarget(row.keyword)) continue;
    const keyword = normalizeKeyword(row.keyword);
    spendByKeyword.set(keyword, (spendByKeyword.get(keyword) || 0) + Number(row.spend || 0));
  }
  await writeKeywordSpendCache(storeIds, spendByKeyword);
  return spendByKeyword;
}

/** Keyword (nguyên văn trong danh sách) đã có volume tháng này — khớp cả bản chỉ khác dấu nháy. */
async function findFreshKeywords(sql: Sql, keywords: string[], marketplace: string) {
  const freshLoose = new Set<string>();
  const looses = Array.from(new Set(keywords.map(looseKeyword)));
  for (let i = 0; i < looses.length; i += 5000) {
    const chunk = looses.slice(i, i + 5000);
    const rows = await sql<Array<{ loose: string }>>`
      SELECT kw_loose(keyword_norm) AS loose FROM keyword_search_volumes
      WHERE marketplace = ${marketplace}
        AND kw_loose(keyword_norm) IN ${sql(chunk)}
        AND fetched_at >= date_trunc('month', NOW())
        -- Đã có volume, hoặc Magnet đã tra trong tháng mà H10 không có số (miss) → không tra lại tới tháng sau.
        -- Volume rỗng/0 từ Cerebro vẫn được Magnet tra bù.
        AND (search_volume > 0 OR source = 'helium10_magnet_miss')
    `;
    for (const row of rows) freshLoose.add(row.loose);
  }
  return new Set(keywords.filter((keyword) => freshLoose.has(looseKeyword(keyword))));
}

type AsinQueueRow = { asin: string; attempts: number; done: boolean; failed: boolean; spend: number; active: boolean };

/**
 * ASIN cần có rank theo cấu hình, lấy từ snapshot 30D đang dùng của từng store (quảng cáo SP, cấp PRODUCT),
 * gộp mọi store cùng marketplace:
 *  - spend 30 ngày >= config.minSpend; config.activeOnly thì chỉ ASIN có quảng cáo đang bật.
 *  - Thứ tự: ASIN có spend trước (ads đang bật trước, rồi spend cao trước); ASIN không tiêu tiền: lâu chưa quét nhất trước
 *    → khi hết lượt H10, phần bị thiếu luân phiên giữa các lượt thay vì luôn là cùng những ASIN đó.
 * done = đã quét thành công sau freshSince, hoặc đã thử đủ MAX_ASIN_ATTEMPTS lần mà vẫn lỗi (bỏ qua tới chu kỳ sau).
 */
async function loadAsinQueue(sql: Sql, storeIds: string[], marketplace: string, config: H10RankCrawlConfig, freshSince: Date) {
  const snapshots = await sql<Array<{ store_id: string; report_start_date: string; report_end_date: string }>>`
    SELECT store_id, report_start_date::text, report_end_date::text FROM ppc_active_snapshots
    WHERE coverage_days = 30 AND store_id IN ${sql(storeIds)}
  `;
  const byAsin = new Map<string, { spend: number; active: boolean }>();
  // Từng store một: khớp đúng index phạm vi (store, kỳ báo cáo, snapshot) của bảng facts, không quét rộng
  for (const snap of snapshots) {
    const rows = await sql<Array<{ asin: string; spend: string; active: boolean }>>`
      SELECT upper(f.asin) AS asin, COALESCE(SUM(f.spend), 0)::numeric AS spend,
        bool_or(
          lower(COALESCE(f.state, 'enabled')) NOT IN ('paused', 'archived')
          AND lower(COALESCE(f.campaign_state, 'enabled')) NOT IN ('paused', 'archived')
          AND lower(COALESCE(f.ad_group_state, 'enabled')) NOT IN ('paused', 'archived')
        ) AS active
      FROM ppc_performance_facts f
      WHERE f.store_id = ${snap.store_id}
        AND f.report_start_date = ${snap.report_start_date}
        AND f.report_end_date = ${snap.report_end_date}
        AND f.snapshot_date = ${snap.report_end_date}
        AND f.ad_type = 'SP'
        AND f.grain = 'PRODUCT'
        AND f.asin ~* '^[A-Z0-9]{10}$'
      GROUP BY upper(f.asin)
    `;
    for (const row of rows) {
      const prev = byAsin.get(row.asin);
      byAsin.set(row.asin, {
        spend: (prev?.spend ?? 0) + Number(row.spend || 0),
        active: Boolean(prev?.active || row.active),
      });
    }
  }

  const candidates = Array.from(byAsin, ([asin, info]) => ({ asin, ...info }))
    .filter((row) => row.spend >= config.minSpend && (!config.activeOnly || row.active));

  const checkpoints = new Map<string, { status: string; queried_at: Date; attempts: number }>();
  const asins = candidates.map((row) => row.asin);
  for (let i = 0; i < asins.length; i += 5000) {
    const rows = await sql<Array<{ asin: string; status: string; queried_at: Date; attempts: number }>>`
      SELECT asin, status, queried_at, attempts FROM keyword_search_volume_asin_queries
      WHERE marketplace = ${marketplace} AND asin IN ${sql(asins.slice(i, i + 5000))}
    `;
    for (const row of rows) checkpoints.set(row.asin, row);
  }

  const queue = candidates.map((row) => {
    const q = checkpoints.get(row.asin);
    const fresh = !!q && new Date(q.queried_at) >= freshSince;
    const attempts = fresh ? q!.attempts || 0 : 0;
    return {
      asin: row.asin,
      spend: row.spend,
      active: row.active,
      attempts,
      done: fresh && (q!.status === "ok" || attempts >= MAX_ASIN_ATTEMPTS),
      failed: fresh && q!.status === "failed" && attempts >= MAX_ASIN_ATTEMPTS,
      queriedAt: q ? new Date(q.queried_at).getTime() : 0,
    };
  });
  queue.sort((a, b) => {
    if ((a.spend > 0) !== (b.spend > 0)) return a.spend > 0 ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.spend > 0) return b.spend - a.spend;
    return a.queriedAt - b.queriedAt;
  });
  return queue.map((row): AsinQueueRow => ({
    asin: row.asin, attempts: row.attempts, done: row.done, failed: row.failed, spend: row.spend, active: row.active,
  }));
}

/** Mỗi lượt 1 ASIN (giữ thứ tự spend của hàng đợi); ASIN chưa thử trước, ASIN từng lỗi thử lại sau. */
function buildAsinBatches(queue: AsinQueueRow[]) {
  const batches: Array<{ asins: string[]; attempts: number }> = [];
  for (let attempts = 0; attempts < MAX_ASIN_ATTEMPTS; attempts++) {
    const group = queue.filter((row) => !row.done && row.attempts === attempts).map((row) => row.asin);
    for (let i = 0; i < group.length; i += CEREBRO_ASINS_PER_CALL) {
      batches.push({ asins: group.slice(i, i + CEREBRO_ASINS_PER_CALL), attempts });
    }
  }
  return batches;
}

export async function saveAsinCheckpoint(
  sql: Sql,
  marketplace: string,
  asins: string[],
  result: { ok: true; keywordCount: number } | { ok: false; error: string },
  /** Mốc chu kỳ của lượt chạy (lần thử trước mốc này không tính vào số lần lỗi). Mặc định: đầu tháng. */
  freshSince?: Date,
) {
  const rows = asins.map((asin) => ({
    marketplace,
    asin,
    keyword_count: result.ok ? result.keywordCount : 0,
    status: result.ok ? "ok" : "failed",
    attempts: result.ok ? 0 : 1,
    last_error: result.ok ? null : result.error.slice(0, 500),
  }));
  await sql`
    INSERT INTO keyword_search_volume_asin_queries ${sql(rows)}
    ON CONFLICT (marketplace, asin) DO UPDATE SET
      queried_at = NOW(),
      keyword_count = EXCLUDED.keyword_count,
      status = EXCLUDED.status,
      last_error = EXCLUDED.last_error,
      attempts = CASE
        WHEN EXCLUDED.status = 'ok' THEN 0
        WHEN keyword_search_volume_asin_queries.queried_at < COALESCE(${freshSince ?? null}::timestamptz, date_trunc('month', NOW())) THEN 1
        ELSE keyword_search_volume_asin_queries.attempts + 1
      END
  `;
}

export async function upsertVolumes(sql: Sql, marketplace: string, source: string, items: Helium10KeywordItem[]) {
  const byKeyword = new Map<string, Helium10KeywordItem>();
  for (const item of items) {
    const keyword = normalizeKeyword(item.keyword);
    if (keyword) byKeyword.set(keyword, item);
  }
  const rows = Array.from(byKeyword, ([keyword_norm, item]) => ({
    marketplace,
    keyword_norm,
    keyword: item.keyword,
    search_volume: typeof item.search_volume === "number" ? Math.round(item.search_volume) : null,
    search_volume_trend: item.search_volume_trend ?? null,
    cpc: item.cpc ?? null,
    competing_products: item.competing_products ?? null,
    iq_score: item.iq_score ?? null,
    source,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await sql`
      INSERT INTO keyword_search_volumes ${sql(rows.slice(i, i + 500))}
      ON CONFLICT (marketplace, keyword_norm) DO UPDATE SET
        keyword = EXCLUDED.keyword,
        search_volume = CASE
          WHEN EXCLUDED.search_volume IS NOT NULL AND EXCLUDED.search_volume > 0 THEN EXCLUDED.search_volume
          ELSE COALESCE(keyword_search_volumes.search_volume, EXCLUDED.search_volume)
        END,
        search_volume_trend = COALESCE(EXCLUDED.search_volume_trend, keyword_search_volumes.search_volume_trend),
        cpc = COALESCE(EXCLUDED.cpc, keyword_search_volumes.cpc),
        competing_products = COALESCE(EXCLUDED.competing_products, keyword_search_volumes.competing_products),
        iq_score = COALESCE(EXCLUDED.iq_score, keyword_search_volumes.iq_score),
        source = CASE
          WHEN EXCLUDED.search_volume IS NOT NULL AND EXCLUDED.search_volume > 0 THEN EXCLUDED.source
          WHEN keyword_search_volumes.search_volume IS NOT NULL AND keyword_search_volumes.search_volume > 0 THEN keyword_search_volumes.source
          ELSE EXCLUDED.source
        END,
        fetched_at = CASE
          WHEN EXCLUDED.search_volume IS NOT NULL AND EXCLUDED.search_volume > 0 THEN NOW()
          WHEN keyword_search_volumes.search_volume IS NOT NULL AND keyword_search_volumes.search_volume > 0 THEN keyword_search_volumes.fetched_at
          ELSE NOW()
        END
    `;
  }
  // keyword_search_volumes chỉ giữ số mới nhất → ghi thêm số tháng này vào lịch sử theo tháng
  await writeKeywordMonths(sql, currentVolumeRecords(marketplace, source, items)).catch(warnHistory("search volume"));
  const withVolume = Array.from(byKeyword)
    .filter(([, item]) => typeof item.search_volume === "number" && item.search_volume > 0)
    .map(([keyword]) => keyword);
  return { saved: Array.from(byKeyword.keys()), withVolume };
}

let loggedUnknownAsinRow = false;

export async function upsertRankings(
  sql: Sql,
  marketplace: string,
  asins: string[],
  items: Helium10KeywordItem[],
  // Rank chỉ hiển thị cho keyword đang chạy ads → chỉ lưu keyword có spend (khóa looseKeyword), tránh phình bảng
  keepLoose?: Set<string>,
) {
  if (asins.length === 0 || items.length === 0) return;
  // Rank là của MỘT ASIN. Lượt nhiều ASIN chỉ ghi rank khi H10 cho biết dòng thuộc ASIN nào (và ASIN đó nằm trong lượt);
  // không biết thì bỏ qua, tránh gán rank của ASIN khác cho asins[0] như trước.
  const batchAsins = new Set(asins.map((a) => a.trim().toUpperCase()));
  const singleAsin = asins.length === 1 ? asins[0].trim().toUpperCase() : null;
  const rows: Array<{
    marketplace: string;
    asin: string;
    keyword_norm: string;
    keyword: string;
    organic_rank: number | null;
    sponsored_rank: number | null;
    search_volume: number | null;
    cpc: number | null;
    cpr: number | null;
    source: string;
  }> = [];

  const rowMap = new Map<string, typeof rows[0]>();
  for (const item of items) {
    const keyword_norm = normalizeKeyword(item.keyword);
    if (!keyword_norm) continue;
    if (keepLoose && !keepLoose.has(looseKeyword(keyword_norm))) continue;
    const itemAsin = item.asin ? item.asin.trim().toUpperCase() : null;
    const targetAsin = itemAsin && batchAsins.has(itemAsin) ? itemAsin : singleAsin;
    if (!targetAsin) {
      if (!loggedUnknownAsinRow) {
        loggedUnknownAsinRow = true;
        console.warn(`[Search Volume] Cerebro ${asins.length} ASIN: dòng không rõ ASIN (asin=${item.asin ?? "null"}), bỏ qua rank.`);
      }
      continue;
    }
    const key = `${marketplace}:${targetAsin}:${keyword_norm}`;
    rowMap.set(key, {
      marketplace,
      asin: targetAsin,
      keyword_norm,
      keyword: item.keyword,
      organic_rank: item.organic_rank ?? null,
      sponsored_rank: item.sponsored_rank ?? null,
      search_volume: typeof item.search_volume === "number" ? Math.round(item.search_volume) : null,
      cpc: item.cpc ?? null,
      cpr: item.cpr ?? null,
      source: "helium10_cerebro",
    });
  }
  const deduplicatedRows = Array.from(rowMap.values());

  for (let i = 0; i < deduplicatedRows.length; i += 500) {
    await sql`
      INSERT INTO ppc_asin_keyword_rankings ${sql(deduplicatedRows.slice(i, i + 500))}
      ON CONFLICT (marketplace, asin, keyword_norm) DO UPDATE SET
        keyword = EXCLUDED.keyword,
        organic_rank = EXCLUDED.organic_rank,
        sponsored_rank = EXCLUDED.sponsored_rank,
        search_volume = CASE
          WHEN EXCLUDED.search_volume IS NOT NULL AND EXCLUDED.search_volume > 0 THEN EXCLUDED.search_volume
          ELSE COALESCE(ppc_asin_keyword_rankings.search_volume, EXCLUDED.search_volume)
        END,
        cpc = EXCLUDED.cpc,
        cpr = EXCLUDED.cpr,
        source = EXCLUDED.source,
        fetched_at = NOW()
    `;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isQuotaExhaustedError = (error: unknown) => /rta-7017|not enough uses/i.test(String(error));
const isAuthError = (error: unknown) => {
  const msg = String(error).toLowerCase();
  // Lỗi phiên đăng nhập: các lượt sau chắc chắn cũng lỗi → dừng và giữ nguyên checkpoint, không đánh dấu ASIN lỗi
  return (
    /\b40[13]\b/.test(msg) ||
    msg.includes("unauthorized") ||
    msg.includes("token expired") ||
    msg.includes("invalid token") ||
    msg.includes("không thể trích xuất token") ||
    msg.includes("cookie")
  );
};

// Lỗi đường truyền / Helium 10 quá tải: không phải lỗi của ASIN → thử lại, vẫn lỗi thì tạm dừng giữ checkpoint
const isConnectionError = (error: unknown) => {
  const cause = error instanceof Error && error.cause ? ` ${String(error.cause)}` : "";
  const msg = `${error instanceof Error ? `${error.name} ${error.message}` : String(error)}${cause}`.toLowerCase();
  return (
    /\b50[0234]\b/.test(msg) ||
    /fetch failed|timeout|timed out|aborted|network|socket hang up|econnreset|econnrefused|enotfound|eai_again|etimedout/.test(msg)
  );
};

const CONNECTION_RETRY_DELAYS_MS = [10_000, 30_000];

/** Gọi Helium 10, tự thử lại khi lỗi kết nối; hết lượt thử thì ném lỗi gốc ra cho vòng quét quyết định. */
async function callHelium10<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (isAuthError(error) || !isConnectionError(error) || attempt >= CONNECTION_RETRY_DELAYS_MS.length) throw error;
      console.warn(`[Search Volume] Helium 10 connection error, retry ${attempt + 1}:`, error);
      await sleep(CONNECTION_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Lý do dừng khi lỗi không thuộc về ASIN (phiên đăng nhập / đường truyền); null = lỗi riêng của lượt này. */
export function helium10StopReason(error: unknown) {
  const errMsg = (error instanceof Error ? error.message : String(error)).slice(0, 160);
  // Helium 10 trả 403 "rta-7017 Not enough uses" khi tài khoản hết lượt — không phải lỗi cookie
  if (isQuotaExhaustedError(error)) {
    return "Tài khoản Helium 10 đã hết lượt Cerebro/Magnet (Not enough uses — lượt dùng chung với người dùng H10 khác và đặt lại theo chu kỳ thanh toán). Checkpoint giữ nguyên, chạy tiếp khi H10 có lượt mới.";
  }
  if (isAuthError(error)) return `Cookie/phiên Helium 10 không hợp lệ (${errMsg}). Nhập file cookie JSON mới ở Cài đặt → Crawl H10 rồi bấm Chạy tiếp.`;
  if (isConnectionError(error)) {
    return `Mất kết nối Helium 10 (${errMsg}), đã thử lại ${CONNECTION_RETRY_DELAYS_MS.length} lần. Checkpoint giữ nguyên, bấm Chạy tiếp khi kết nối ổn định.`;
  }
  return null;
}

/** Run chạy lâu không ghi heartbeat (process chết / server restart) → interrupted để chạy tiếp được. */
async function markStaleRuns(sql: Sql) {
  await sql`
    UPDATE ppc_search_volume_sync_runs
    SET status = 'interrupted', finished_at = NOW(),
      message = 'Tiến trình bị ngắt giữa chừng (server khởi động lại?). Checkpoint đã lưu, bấm Chạy tiếp để quét phần còn lại.'
    WHERE status = 'running'
      AND COALESCE(heartbeat_at, started_at) < NOW() - make_interval(mins => ${STALE_RUN_MINUTES})
  `;
}

/** Tạo run (chặn chạy song song vì dùng chung 1 phiên Helium 10). Trả về hàm thực thi để chạy nền. */
/**
 * mode "magnet": bỏ qua Cerebro, chỉ dùng Magnet lấp keyword thiếu volume có spend cao nhất (scripts/sync-magnet.ts).
 * magnetLimit: tối đa bấy nhiêu lượt Magnet cho lần chạy này (vẫn không vượt hạn mức tháng).
 */
export type SearchVolumeSyncOptions = { mode?: "full" | "magnet"; magnetLimit?: number; force?: boolean };

export async function startSearchVolumeSync(input: {
  teamId: string;
  /** Bỏ trống / "ALL" = theo cấu hình ở Admin → H10; tên store = cấu hình đó nhưng chỉ 1 store. */
  storeName?: string;
  actorId?: string;
  /** Lượt bấm từ web: app khởi động lại giữa chừng thì tự chạy tiếp. */
  autoResume?: boolean;
  /** Dùng khi tự chạy tiếp: mốc "crawl lại từ đầu" của lượt trước. */
  forcedSince?: Date | null;
  resumeCount?: number;
} & SearchVolumeSyncOptions) {
  const mode = input.mode || "full";
  const force = Boolean(input.force);
  const sql = await getDatabaseClient();
  const baseScope = await resolveCrawlScope(sql, input.teamId, input.storeName);
  const forcedSince = input.forcedSince ?? (force ? new Date() : null);
  const scope: CrawlScope = forcedSince ? { ...baseScope, freshSince: forcedSince } : baseScope;

  await markStaleRuns(sql);
  const [running] = await sql`SELECT id FROM ppc_search_volume_sync_runs WHERE status = 'running' LIMIT 1`;
  if (running) throw new ApiError("Đang có một lượt đồng bộ Search Volume chạy. Vui lòng đợi lượt đó xong.", 409);

  const usage = await monthlyUsage(sql);
  const magnetExhausted = usage.magnet >= MAGNET_MONTHLY_BUDGET;
  if (magnetExhausted && (mode === "magnet" || cerebroBudgetReached(usage.cerebro))) {
    throw new ApiError(
      `Đã dùng hết hạn mức Helium 10 dành cho đồng bộ tháng này (Cerebro ${usage.cerebro}/${CEREBRO_MONTHLY_BUDGET}, Magnet ${usage.magnet}/${MAGNET_MONTHLY_BUDGET}).`,
      429,
    );
  }

  // Kiểm tra phiên Helium 10 trước (chỉ lấy token, không tốn lượt Cerebro) → báo lỗi ngay thay vì chạy nền rồi mới hỏng
  const h10Config = await getHelium10PlaywrightConfig();
  const session = h10Config.cookies
    ? await validateHelium10Session(h10Config.cookies)
    : { valid: false, error: "Chưa cấu hình Cookie Helium 10" };
  if (!session.valid) {
    throw new ApiError(`Không kết nối được Helium 10: ${session.error || "phiên đăng nhập không hợp lệ"}. Nhập file cookie JSON mới ở Cài đặt → Crawl H10 rồi thử lại.`, 424);
  }

  // Lượt trước cùng phạm vi chưa xong → ghi lại để lịch sử thấy đây là lượt chạy tiếp (trừ khi ép crawl lại từ đầu)
  const [previous] = force
    ? [undefined]
    : await sql<Array<{ id: string; status: string }>>`
        SELECT id, status FROM ppc_search_volume_sync_runs
        WHERE team_id = ${input.teamId} AND scope_label IS NOT DISTINCT FROM ${scope.label}
        ORDER BY started_at DESC LIMIT 1
      `;

  const [run] = await sql<Array<{ id: string }>>`
    INSERT INTO ppc_search_volume_sync_runs (team_id, store_id, scope_label, created_by, message, heartbeat_at, resumed_from, auto_resume, forced_since, resume_count)
    VALUES (
      ${input.teamId}, ${scope.storeId}, ${scope.label}, ${input.actorId || null},
      ${force ? "Đang gom toàn bộ ASIN để crawl lại từ đầu..." : "Đang gom keyword và ASIN cần quét..."},
      NOW(),
      ${previous && previous.status !== "completed" ? previous.id : null},
      ${Boolean(input.autoResume)}, ${forcedSince}, ${input.resumeCount ?? 0}
    )
    RETURNING id
  `;

  const execute = async () => {
    const heartbeat = setInterval(() => {
      sql`UPDATE ppc_search_volume_sync_runs SET heartbeat_at = NOW() WHERE id = ${run.id} AND status = 'running'`.catch(() => {});
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
    try {
      await runSearchVolumeSync(sql, run.id, scope, usage, { mode, magnetLimit: input.magnetLimit, reuseKeywordSpend: input.resumeCount != null });
    } catch (error) {
      console.error("[Search Volume] Sync failed:", error);
      await sql`
        UPDATE ppc_search_volume_sync_runs
        SET status = 'failed', finished_at = NOW(),
          message = ${`${error instanceof Error ? error.message : String(error)} (checkpoint đã lưu, có thể chạy tiếp)`}
        WHERE id = ${run.id} AND status = 'running'
      `.catch(() => {});
    } finally {
      clearInterval(heartbeat);
    }
  };

  return { runId: run.id, execute };
}

/**
 * Lượt bấm từ web bị đứt vì app khởi động lại (vẫn 'running' nhưng im lặng) → đóng lượt đó và mở lượt mới quét phần còn lại.
 * Lượt người dùng bấm dừng, hết lượt H10 hay hỏng phiên đã là 'interrupted' nên không bị đụng tới.
 * Trả về hàm thực thi, null = không có gì để chạy tiếp.
 */
export async function resumeInterruptedSearchVolumeSync() {
  const sql = await getDatabaseClient();
  const [dead] = await sql<Array<{
    id: string; team_id: string; created_by: string | null; forced_since: Date | null; resume_count: number;
    asins_queried: number; store_name: string | null;
  }>>`
    UPDATE ppc_search_volume_sync_runs r
    SET status = 'interrupted', finished_at = NOW(), message = 'App khởi động lại giữa chừng (deploy), đang tự chạy tiếp phần còn lại.'
    WHERE r.status = 'running' AND r.auto_resume
      AND COALESCE(r.heartbeat_at, r.started_at) < NOW() - make_interval(mins => ${RESUME_SILENT_MINUTES})
    RETURNING r.id, r.team_id, r.created_by, r.forced_since, r.resume_count, r.asins_queried,
      (SELECT s.name FROM ppc_stores s WHERE s.id = r.store_id) AS store_name
  `;
  if (!dead) return null;
  const fail = (reason: string) => sql`
    UPDATE ppc_search_volume_sync_runs
    SET message = ${`App khởi động lại giữa chừng, không tự chạy tiếp được: ${reason} Checkpoint đã lưu, bấm Chạy tiếp để quét phần còn lại.`}
    WHERE id = ${dead.id}
  `;
  const resumeCount = dead.asins_queried > 0 ? 1 : dead.resume_count + 1;
  if (resumeCount > MAX_IDLE_RESUMES) {
    await fail(`đã thử ${MAX_IDLE_RESUMES} lần liền mà không quét thêm được ASIN nào.`);
    return null;
  }
  try {
    const { runId, execute } = await startSearchVolumeSync({
      teamId: dead.team_id,
      storeName: dead.store_name ?? undefined,
      actorId: dead.created_by ?? undefined,
      autoResume: true,
      forcedSince: dead.forced_since,
      resumeCount,
    });
    console.info(`[Search Volume] Tự chạy tiếp lượt ${dead.id} → ${runId}`);
    return execute;
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Chạy trong tiến trình web (instrumentation). Chỉ production: máy dev khởi động lại liên tục, tự chạy sẽ tốn lượt H10. */
export function startSearchVolumeResumeWorker() {
  if (process.env.NODE_ENV !== "production") return;
  const holder = globalThis as typeof globalThis & { __searchVolumeResumeTimer?: ReturnType<typeof setInterval> };
  if (holder.__searchVolumeResumeTimer) return;
  let busy = false;
  holder.__searchVolumeResumeTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    resumeInterruptedSearchVolumeSync()
      .then((execute) => execute?.())
      .catch((error) => console.warn("[Search Volume] Tự chạy tiếp lỗi:", error instanceof Error ? error.message : String(error)))
      .finally(() => { busy = false; });
  }, RESUME_POLL_MS);
  holder.__searchVolumeResumeTimer.unref?.();
}

/** Dừng tiến trình đang chạy. Checkpoint giữ nguyên → lần chạy sau quét tiếp phần còn lại. */
export async function stopSearchVolumeSync(input: { teamId: string; runId?: string }) {
  const sql = await getDatabaseClient();
  const message = "Đã dừng theo yêu cầu. Checkpoint đã lưu, bấm Chạy tiếp để quét phần còn lại.";
  const res = input.runId
    ? await sql`
        UPDATE ppc_search_volume_sync_runs
        SET status = 'interrupted', finished_at = NOW(), message = ${message}
        WHERE id = ${input.runId} AND team_id = ${input.teamId} AND status = 'running'
        RETURNING id
      `
    : await sql`
        UPDATE ppc_search_volume_sync_runs
        SET status = 'interrupted', finished_at = NOW(), message = ${message}
        WHERE team_id = ${input.teamId} AND status = 'running'
        RETURNING id
      `;
  return { stoppedCount: res.length };
}

async function runSearchVolumeSync(
  sql: Sql,
  runId: string,
  scope: CrawlScope,
  usage: { cerebro: number; magnet: number },
  options: SearchVolumeSyncOptions & { reuseKeywordSpend?: boolean } = {},
) {
  const { stores, config, freshSince } = scope;
  const magnetOnly = options.mode === "magnet";
  // Mỗi marketplace quét riêng (ASIN / keyword tra đúng chợ); store cùng marketplace gộp chung 1 hàng đợi theo spend.
  // Keyword được khóa "marketplace|keyword" vì cùng một keyword ở 2 chợ là 2 volume khác nhau.
  const spendByKeyword = new Map<string, number>();
  const missing = new Set<string>();
  // Một keyword H10 có volume → xoá mọi keyword đang thiếu chỉ khác dấu nháy ("mothers gifts" lấp "mother's gifts")
  const missingByLoose = new Map<string, Set<string>>();
  const markCovered = (marketplace: string, keyword: string) => {
    const looseKey = marketKey(marketplace, looseKeyword(keyword));
    for (const key of missingByLoose.get(looseKey) ?? []) missing.delete(key);
    missingByLoose.delete(looseKey);
  };
  const batches: Array<{ asins: string[]; attempts: number; marketplace: Marketplace }> = [];
  let asinsTotal = 0;
  let asinsDone = 0;
  for (const [marketplace, storeIds] of groupStoresByMarketplace(stores)) {
    const spend = await collectKeywordSpend(sql, storeIds, options.reuseKeywordSpend);
    const fresh = await findFreshKeywords(sql, Array.from(spend.keys()), marketplace);
    for (const [keyword, value] of spend) {
      const key = marketKey(marketplace, keyword);
      spendByKeyword.set(key, value);
      if (!fresh.has(keyword)) {
        missing.add(key);
        const looseKey = marketKey(marketplace, looseKeyword(keyword));
        missingByLoose.set(looseKey, (missingByLoose.get(looseKey) ?? new Set()).add(key));
      }
    }
    if (magnetOnly) continue;
    const queue = await loadAsinQueue(sql, storeIds, marketplace, config, freshSince);
    for (const batch of buildAsinBatches(queue)) batches.push({ ...batch, marketplace });
    asinsTotal += queue.length;
    asinsDone += queue.filter((row) => row.done).length;
  }
  const spendLooseByMarket = new Map<string, Set<string>>();
  for (const key of spendByKeyword.keys()) {
    const { marketplace, keyword } = splitMarketKey(key);
    if (!spendLooseByMarket.has(marketplace)) spendLooseByMarket.set(marketplace, new Set());
    spendLooseByMarket.get(marketplace)!.add(looseKeyword(keyword));
  }
  const missingBefore = missing.size;
  const keywordsTotal = spendByKeyword.size;

  let cerebroCalls = 0;
  let magnetCalls = 0;
  let asinsQueried = 0;
  let keywordsUpserted = 0;
  const errors: string[] = [];
  let stopReason: string | null = null;

  /** Ghi tiến độ thật + heartbeat mỗi lượt. false = run đã bị dừng (người dùng bấm dừng / bị đánh dấu ngắt). */
  const tick = async (message: string, final?: { status: "completed" | "interrupted" }) => {
    const rows = await sql`
      UPDATE ppc_search_volume_sync_runs SET ${sql({
        cerebro_calls: cerebroCalls,
        magnet_calls: magnetCalls,
        asins_queried: asinsQueried,
        asins_total: asinsTotal,
        asins_done: asinsDone,
        keywords_upserted: keywordsUpserted,
        keywords_total: keywordsTotal,
        missing_before: missingBefore,
        missing_after: missing.size,
        message,
        heartbeat_at: new Date(),
        ...(final ? { status: final.status, finished_at: new Date() } : {}),
      })}
      WHERE id = ${runId} AND status = 'running'
      RETURNING id
    `;
    if (rows.length === 0) console.log(`[Search Volume] Run ${runId} stopped.`);
    return rows.length > 0;
  };

  if (!(await tick(`[${scope.label}] Cần quét ${asinsTotal - asinsDone}/${asinsTotal} ASIN, ${missingBefore.toLocaleString()}/${keywordsTotal.toLocaleString()} keyword chưa có volume...`))) return;

  // 1. Cerebro: quét hết ASIN đang chạy ads (kể cả khi keyword đã đủ volume, để có Organic/Sponsored Rank)
  // cerebroExhausted = Cerebro hết lượt trong tháng → tháng này không quét thêm được, Magnet vẫn nên lấp phần thiếu.
  let cerebroExhausted = false;
  let consecutiveFailures = 0;
  // Lượt Cerebro đã tạo trong chu kỳ này (job trước bị ngắt, người dùng tự tìm trên H10) → đọc lại, không tốn lượt
  for (const [index, batch] of batches.entries()) {
    if (cerebroBudgetReached(usage.cerebro + cerebroCalls)) {
      stopReason = `Hết hạn mức Cerebro tháng (${CEREBRO_MONTHLY_BUDGET} lượt), sẽ chạy tiếp từ checkpoint.`;
      cerebroExhausted = true;
      break;
    }
    if (CEREBRO_PER_RUN > 0 && cerebroCalls >= CEREBRO_PER_RUN) {
      stopReason = `Đạt giới hạn ${CEREBRO_PER_RUN} lượt Cerebro/lần chạy, bấm Chạy tiếp để quét phần còn lại.`;
      break;
    }
    if (!(await tick(`Cerebro lượt ${index + 1}/${batches.length} (${batch.asins.length} ASIN) · đã xong ${asinsDone}/${asinsTotal} ASIN`))) return;

    const { marketplace } = batch;
    try {
      const result = await callHelium10(() => mineHelium10Keywords({
        asins: batch.asins,
        marketplace,
        limit: CEREBRO_ROWS_PER_CALL,
        directApiOnly: true,
        reuseSearchSince: freshSince,
      }));
      if (!result.reusedSearch) cerebroCalls++;
      const { saved, withVolume } = await upsertVolumes(sql, marketplace, "helium10_cerebro", result.keywords);
      await upsertRankings(sql, marketplace, batch.asins, result.keywords, spendLooseByMarket.get(marketplace));
      keywordsUpserted += saved.length;
      for (const keyword of withVolume) markCovered(marketplace, keyword);
      await saveAsinCheckpoint(sql, marketplace, batch.asins, { ok: true, keywordCount: saved.length }, freshSince);
      asinsQueried += batch.asins.length;
      asinsDone += batch.asins.length;
      consecutiveFailures = 0;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      // Phiên hỏng / mất kết nối: không phải lỗi ASIN → không trừ lượt, không đánh dấu ASIN, giữ checkpoint
      stopReason = helium10StopReason(error);
      if (stopReason) {
        cerebroExhausted = isQuotaExhaustedError(error);
        break;
      }
      cerebroCalls++;
      errors.push(`Cerebro ${batch.asins[0]}: ${errMsg}`);
      await saveAsinCheckpoint(sql, marketplace, batch.asins, { ok: false, error: errMsg }, freshSince);
      if (batch.attempts + 1 >= MAX_ASIN_ATTEMPTS) asinsDone += batch.asins.length;
      if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        stopReason = `${MAX_CONSECUTIVE_FAILURES} lượt Cerebro lỗi liên tiếp (${errMsg.slice(0, 120)}). Đã dừng để giữ quota.`;
        break;
      }
    }
    await sleep(CALL_DELAY_MS);
  }

  // 2. Magnet lấp keyword còn thiếu có spend cao nhất — khi Cerebro đã quét hết ASIN (Cerebro có thể tự lấp),
  //    hoặc Cerebro đã hết lượt tháng (không còn cách nào khác để lấp). Lỗi phiên / kết nối → không chạy.
  if (!stopReason || cerebroExhausted) {
    const magnetRemaining = Math.max(0, MAGNET_MONTHLY_BUDGET - usage.magnet);
    const perRunCaps = [MAGNET_PER_RUN, options.magnetLimit ?? 0].filter((cap) => cap > 0);
    const magnetAllowance = Math.min(magnetRemaining, ...perRunCaps);
    const gapKeywords = Array.from(missing)
      .sort((a, b) => (spendByKeyword.get(b) || 0) - (spendByKeyword.get(a) || 0))
      .slice(0, magnetAllowance);
    for (const [index, key] of gapKeywords.entries()) {
      // Lượt Magnet trước có thể đã lấp keyword này (từ liên quan / chỉ khác dấu nháy) → không tốn lượt
      if (!missing.has(key)) continue;
      const { marketplace, keyword } = splitMarketKey(key);
      if (!(await tick(`Magnet lượt ${index + 1}/${gapKeywords.length}: "${keyword}"...`))) return;
      try {
        const result = await callHelium10(() => mineHelium10Keywords({ keyword, marketplace, limit: MAGNET_ROWS_PER_CALL, directApiOnly: true }));
        magnetCalls++;
        const { saved, withVolume } = await upsertVolumes(sql, marketplace, "helium10_magnet", result.keywords);
        keywordsUpserted += saved.length;
        for (const item of withVolume) markCovered(marketplace, item);
        if (missing.has(key)) {
          // Helium 10 không có volume cho keyword này → lưu null để không tra lại trong tháng
          await upsertVolumes(sql, marketplace, "helium10_magnet_miss", [{
            keyword, search_volume: null, iq_score: null, cpc: null, organic_rank: null, sponsored_rank: null,
            competing_products: null, cpr: null, title_density: null,
          }]);
          missing.delete(key);
        }
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        const magnetStop = helium10StopReason(error);
        if (magnetStop) {
          stopReason = stopReason ? `${stopReason} Magnet: ${magnetStop}` : magnetStop;
          break;
        }
        magnetCalls++;
        errors.push(`Magnet "${keyword}": ${errMsg}`);
      }
      await sleep(CALL_DELAY_MS);
    }
  }

  const asinsPending = asinsTotal - asinsDone;
  const summary = [
    stopReason,
    `ASIN: đã quét ${asinsDone.toLocaleString()}/${asinsTotal.toLocaleString()}${asinsPending > 0 ? ` (còn ${asinsPending.toLocaleString()})` : ""}.`,
    `Keyword: đã tra ${(keywordsTotal - missing.size).toLocaleString()}/${keywordsTotal.toLocaleString()} (+${keywordsUpserted.toLocaleString()} lượt này).`,
    errors.length > 0 ? `Lỗi: ${errors.slice(-3).join(" | ")}` : null,
  ].filter(Boolean).join(" ");
  await tick(summary, { status: stopReason ? "interrupted" : "completed" });
}

export async function getSearchVolumeStatus(teamId: string, storeName?: string): Promise<SearchVolumeStatus> {
  const sql = await getDatabaseClient();
  const scope = await resolveCrawlScope(sql, teamId, storeName);

  await markStaleRuns(sql);
  const runs = await sql<SearchVolumeSyncRun[]>`
    SELECT r.id, r.team_id, r.store_id, s.name AS store_name, r.status, r.cerebro_calls, r.magnet_calls,
      r.asins_queried, r.asins_total, r.asins_done, r.keywords_upserted, r.keywords_total,
      r.missing_before, r.missing_after, r.message, r.scope_label,
      r.started_at::text, r.heartbeat_at::text, r.finished_at::text
    FROM ppc_search_volume_sync_runs r
    LEFT JOIN ppc_stores s ON s.id = r.store_id
    WHERE r.team_id = ${teamId}
    ORDER BY (r.status = 'running') DESC, r.started_at DESC
    LIMIT 10
  `;
  const latestRun = runs[0] ?? null;

  let coverage: SearchVolumeCoverage = { keywords: null, withVolume: null, missing: null };
  let asins: SearchVolumeAsinCoverage | null = null;

  // Số liệu độ phủ lấy từ lượt quét gần nhất CÙNG phạm vi đã lưu số liệu (tìm riêng, không chỉ trong 10 lượt mới nhất).
  // Không có thì để trống (UI hiện "–"), KHÔNG tính tại chỗ: tính tại chỗ phải quét ppc_performance_facts ~45 giây
  // (đọc đĩa ~300 MB/s) làm cả web lag mỗi khi có người mở trang (2026-12-11). Có lại sau lượt quét H10 kế tiếp.
  const runWithStats =
    runs.find((r) => r.scope_label === scope.label && r.keywords_total !== null && r.asins_total !== null) ??
    (
      await sql<SearchVolumeSyncRun[]>`
        SELECT r.id, r.team_id, r.store_id, s.name AS store_name, r.status, r.cerebro_calls, r.magnet_calls,
          r.asins_queried, r.asins_total, r.asins_done, r.keywords_upserted, r.keywords_total,
          r.missing_before, r.missing_after, r.message, r.scope_label,
          r.started_at::text, r.heartbeat_at::text, r.finished_at::text
        FROM ppc_search_volume_sync_runs r
        LEFT JOIN ppc_stores s ON s.id = r.store_id
        WHERE r.team_id = ${teamId} AND r.scope_label = ${scope.label}
          AND r.keywords_total IS NOT NULL AND r.asins_total IS NOT NULL
        ORDER BY r.started_at DESC
        LIMIT 1
      `
    )[0];

  if (runWithStats) {
    const isLatest = latestRun?.id === runWithStats.id;
    const asinsDone = isLatest ? (latestRun.asins_done ?? runWithStats.asins_done) : runWithStats.asins_done;
    const asinsTotal = runWithStats.asins_total ?? 0;
    const keywordsTotal = runWithStats.keywords_total ?? 0;
    const missingAfter = isLatest ? (latestRun.missing_after ?? runWithStats.missing_after) : runWithStats.missing_after;

    coverage = {
      keywords: keywordsTotal,
      withVolume: Math.max(0, keywordsTotal - (missingAfter ?? 0)),
      missing: missingAfter ?? 0,
    };
    asins = {
      total: asinsTotal,
      done: asinsDone ?? 0,
      pending: Math.max(0, asinsTotal - (asinsDone ?? 0)),
      failed: null,
      withRank: null,
    };
  }

  const usage = await monthlyUsage(sql);
  return {
    scope: { config: scope.config, label: scope.label },
    latestRun,
    recentRuns: runs,
    coverage,
    asins,
    budget: {
      cerebroUsed: usage.cerebro,
      cerebroLimit: CEREBRO_MONTHLY_BUDGET,
      magnetUsed: usage.magnet,
      magnetLimit: MAGNET_MONTHLY_BUDGET,
    },
  };
}

/**
 * Nạp trực tiếp Search Volume & Rank từ file Excel (.xlsx) xuất từ Helium 10 / DataDive / bảng tổng hợp.
 * Giúp nạp hàng chục nghìn đến hàng trăm nghìn từ khóa cùng lúc mà không tốn quota API.
 */
export async function importSearchVolumeFromExcel(
  buffer: Buffer,
  options: { marketplace?: string; defaultAsin?: string } = {},
): Promise<{
  importedVolumes: number;
  importedRankings: number;
}> {
  const sql = await getDatabaseClient();
  const marketplace = (options.marketplace || "US").toUpperCase();
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  // @ts-expect-error - ExcelJS accepts Buffer directly
  await workbook.xlsx.load(buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error("File Excel không có dữ liệu bảng tính hợp lệ.");
  }

  // Tìm hàng tiêu đề
  let headerRow = -1;
  const colMap: Record<string, number> = {};

  worksheet.eachRow((row, rowNumber) => {
    if (headerRow !== -1) return;
    const values = (row.values as any[]) || [];
    const textJoined = values.map((v) => String(v || "").toLowerCase()).join(" ");
    const norm = textJoined.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    if (norm.includes("keyword") || norm.includes("phrase") || norm.includes("search term") || norm.includes("tu khoa")) {
      headerRow = rowNumber;
      values.forEach((v, idx) => {
        if (!v) return;
        const c = String(v).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        if (c.includes("keyword") || c.includes("phrase") || c.includes("search term") || c.includes("tu khoa")) {
          if (!colMap.keyword) colMap.keyword = idx;
        } else if (c.includes("volume") || c.includes("sv") || c.includes("searches")) {
          if (!colMap.searchVolume) colMap.searchVolume = idx;
        } else if (c.includes("organic") || c.includes("org rank") || c.includes("org pos") || c.includes("tu nhien")) {
          if (!colMap.organicRank) colMap.organicRank = idx;
        } else if (c.includes("sponsored") || c.includes("sp rank") || c.includes("sp pos") || c.includes("quang cao")) {
          if (!colMap.sponsoredRank) colMap.sponsoredRank = idx;
        } else if (c === "asin" || c.includes("product asin")) {
          if (!colMap.asin) colMap.asin = idx;
        } else if (c.includes("cpc")) {
          if (!colMap.cpc) colMap.cpc = idx;
        }
      });
    }
  });

  if (headerRow === -1 || colMap.keyword === undefined) {
    throw new Error("Không tìm thấy cột 'Keyword' hoặc 'Search Phrase' trong file Excel.");
  }

  const volumeMap = new Map<string, { keyword: string; searchVolume: number | null; cpc: number | null }>();
  const rankingRows: Array<{
    marketplace: string;
    asin: string;
    keyword_norm: string;
    keyword: string;
    organic_rank: number | null;
    sponsored_rank: number | null;
    search_volume: number | null;
    cpc: number | null;
    source: string;
  }> = [];

  const parseNum = (val: unknown): number | null => {
    if (val === null || val === undefined || val === "") return null;
    const clean = String(val).replace(/[^0-9.-]/g, "").trim();
    const n = parseFloat(clean);
    return isNaN(n) ? null : n;
  };

  for (let r = headerRow + 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const rawKw = colMap.keyword ? String(row.getCell(colMap.keyword).value || "").trim() : "";
    if (!rawKw) continue;
    const norm = normalizeKeyword(rawKw);
    if (!norm) continue;

    const sv = colMap.searchVolume ? parseNum(row.getCell(colMap.searchVolume).value) : null;
    const cpc = colMap.cpc ? parseNum(row.getCell(colMap.cpc).value) : null;
    const orgRank = colMap.organicRank ? parseNum(row.getCell(colMap.organicRank).value) : null;
    const spRank = colMap.sponsoredRank ? parseNum(row.getCell(colMap.sponsoredRank).value) : null;
    const asin = (colMap.asin ? String(row.getCell(colMap.asin).value || "").trim() : "") || options.defaultAsin || "";

    if (sv !== null || !volumeMap.has(norm)) {
      volumeMap.set(norm, {
        keyword: rawKw,
        searchVolume: sv !== null ? Math.round(sv) : null,
        cpc,
      });
    }

    if (asin && (orgRank !== null || spRank !== null)) {
      rankingRows.push({
        marketplace,
        asin: asin.toUpperCase(),
        keyword_norm: norm,
        keyword: rawKw,
        organic_rank: orgRank !== null ? Math.round(orgRank) : null,
        sponsored_rank: spRank !== null ? Math.round(spRank) : null,
        search_volume: sv !== null ? Math.round(sv) : null,
        cpc,
        source: "excel_import",
      });
    }
  }

  // Batch insert vào keyword_search_volumes
  const volArray = Array.from(volumeMap.entries()).map(([kNorm, item]) => ({
    marketplace,
    keyword_norm: kNorm,
    keyword: item.keyword,
    search_volume: item.searchVolume,
    cpc: item.cpc,
    source: "excel_import",
  }));

  for (let i = 0; i < volArray.length; i += 500) {
    const chunk = volArray.slice(i, i + 500);
    await sql`
      INSERT INTO keyword_search_volumes ${sql(chunk)}
      ON CONFLICT (marketplace, keyword_norm) DO UPDATE SET
        search_volume = COALESCE(EXCLUDED.search_volume, keyword_search_volumes.search_volume),
        cpc = COALESCE(EXCLUDED.cpc, keyword_search_volumes.cpc),
        source = EXCLUDED.source,
        fetched_at = NOW()
    `;
  }

  // Batch insert vào ppc_asin_keyword_rankings
  for (let i = 0; i < rankingRows.length; i += 500) {
    const chunk = rankingRows.slice(i, i + 500);
    await sql`
      INSERT INTO ppc_asin_keyword_rankings ${sql(chunk)}
      ON CONFLICT (marketplace, asin, keyword_norm) DO UPDATE SET
        organic_rank = COALESCE(EXCLUDED.organic_rank, ppc_asin_keyword_rankings.organic_rank),
        sponsored_rank = COALESCE(EXCLUDED.sponsored_rank, ppc_asin_keyword_rankings.sponsored_rank),
        search_volume = COALESCE(EXCLUDED.search_volume, ppc_asin_keyword_rankings.search_volume),
        source = EXCLUDED.source,
        fetched_at = NOW()
    `;
  }

  return {
    importedVolumes: volArray.length,
    importedRankings: rankingRows.length,
  };
}
