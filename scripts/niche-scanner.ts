// Máy quét ngách chạy trên máy riêng (vd nceminipc): nhận ngách từ server NCE Hub → tự quét (search Amazon +
// SellerSprite + AI) → gửi kết quả về server. Không kết nối DB; chỉ gọi API /api/niche-research/worker.
//
// Chống lỗi / tràn RAM:
//  - Chỉ 1 tiến trình điều phối chạy cùng lúc (file khoá + flock ở cron).
//  - Mỗi ngách chạy trong 1 TIẾN TRÌNH CON riêng (heap tối đa 1,5 GB, tối đa 15 phút). Xong/quá giờ thì tiến trình
//    con và Chrome của nó bị kết thúc cả nhóm → bộ nhớ trả lại hết sau mỗi ngách, không tích tụ qua đêm.
//  - Trước mỗi ngách kiểm tra RAM còn trống (MemAvailable); thiếu thì chờ, chờ lâu vẫn thiếu thì dừng đêm.
//  - SellerSprite từ chối token / hết lượt, hoặc 3 ngách lỗi liên tiếp → dừng cả đêm (không chạy vô ích).
//  - Token SellerSprite xin từ server; máy quét không tự đăng nhập SellerSprite.
//
// Ảnh minh chứng (gửi về server, máy quét không giữ lại):
//  - Lúc quét ngách: chụp ô kết quả search của mọi ASIN POD giữ lại (không mở thêm trang).
//  - (Tắt mặc định, bật bằng --with-shots) Hết ngách trong đêm: chụp đầu trang sản phẩm của mọi ASIN được giữ
//    (server chọn, tối đa 2.000 ảnh/đêm). Amazon hiện captcha → dừng chụp đêm đó, đêm sau chụp một nửa.
//
// Biến môi trường (file .env cạnh script trên máy quét):
//   NICHE_SCANNER_URL=https://ncehub.net          NICHE_SCANNER_TOKEN=<trùng token trên server>
//   CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET   (Service Token của Cloudflare Access)
//   PLAYWRIGHT_CHROMIUM_PATH=<chromium của Playwright>   + key AI (CHEAPKEYAI_* / OPENAI_* như server)
//
// Chạy:  node niche-scanner.mjs                 (điều phối, dùng trong cron)
//        node niche-scanner.mjs --stop-hour=6   (không nhận ngách mới từ 6h sáng giờ VN; bỏ trống = chạy cả ngày)
//        node niche-scanner.mjs --max=3         (thử 3 ngách)
//        node niche-scanner.mjs --check         (chỉ kiểm tra kết nối server + Chrome + RAM)
//        node niche-scanner.mjs --with-shots    (quét ngách xong thì chụp thêm trang sản phẩm)
//        node niche-scanner.mjs --shots-only --max-shots=5   (thử chụp 5 trang sản phẩm)
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { aiSourceErrors } from "../lib/niche-research/ai-source-errors";
import { NETWORK_ERROR_RE } from "../lib/niche-research/watch";

/** Tối đa cho 1 ngách (mặc định 30 phút; đặt NICHE_SCANNER_JOB_TIMEOUT_MS để đổi). */
// 6 trang search + chụp ô + SellerSprite + AI cho ~280 ASIN mất ~6–8 phút → chừa tới 30 phút
const JOB_TIMEOUT_MS = Number(process.env.NICHE_SCANNER_JOB_TIMEOUT_MS) || 30 * 60_000;
const CHILD_HEAP_MB = 1536;
const MIN_FREE_MB = 1536;
const PAUSE_BETWEEN_MS = 8_000;
// Giãn nhịp để Amazon không chặn IP: mỗi ngách bắt đầu cách ngách trước ≥ 4,5 phút (±30 giây ngẫu nhiên) → ~13 ngách/giờ,
// ~310 ngách/ngày chạy đều cả ngày. 03/12/2026 chạy dồn ~20 ngách/giờ thì sau ~90 ngách bị chặn, nghỉ 3 giờ/lần.
const NICHE_INTERVAL_MS = (Number(process.env.NICHE_SCANNER_INTERVAL_MIN) || 4.5) * 60_000;
const NICHE_INTERVAL_JITTER_MS = 30_000;
// Việc New Releases chỉ mở 2 trang Amazon (ngách mở 6 trang) → giãn ngắn hơn: ≥ 2 phút/danh mục mỗi IP
const NR_INTERVAL_MS = (Number(process.env.NICHE_SCANNER_NR_INTERVAL_MIN) || 2) * 60_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const SHOTS_BATCH = 20;
/** Hết key (AI / SellerSprite) hoặc lỗi liên tiếp: nghỉ 1 giờ rồi thử lại (cron 2 phút/lần khởi động lại). */
const STOP_COOLDOWN_MS = 3_600_000;
/** Amazon chặn IP / captcha (đã chờ 20 giây trang kiểm tra bot mà không qua): nghỉ 1 giờ. */
const CAPTCHA_COOLDOWN_MS = 3_600_000;
/** Lỗi mạng: không nghỉ dài, chỉ chờ 2 → 4 → … tối đa 10 phút rồi quét tiếp (ngách lỗi tự quét lại sau ~10 phút). */
const NETWORK_BACKOFF_STEP_MS = 2 * 60_000;
const NETWORK_BACKOFF_MAX_MS = 10 * 60_000;
/** Gửi ảnh lên server theo mẻ (ô search ~30 KB, trang sản phẩm ~200 KB). */
const CARD_UPLOAD_BATCH = 25;
const PAGE_UPLOAD_BATCH = 5;

function arg(name: string) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
}

const log = (msg: string) =>
  console.log(`[${new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${msg}`);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function vnHour() {
  return Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false })) % 24;
}

/** RAM còn dùng được (MB) theo /proc/meminfo (Linux); máy khác thì bỏ qua kiểm tra. */
function availableMemoryMb(): number | null {
  try {
    const match = readFileSync("/proc/meminfo", "utf8").match(/MemAvailable:\s+(\d+)\s+kB/);
    return match ? Math.round(Number(match[1]) / 1024) : null;
  } catch {
    return null;
  }
}

// ---------- Gọi server ----------
function serverHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${process.env.NICHE_SCANNER_TOKEN ?? ""}`,
    "X-Scanner-Host": process.env.NICHE_SCANNER_LANE ? `${hostname()}/${process.env.NICHE_SCANNER_LANE}` : hostname(),
  };
  if (process.env.CF_ACCESS_CLIENT_ID) headers["CF-Access-Client-Id"] = process.env.CF_ACCESS_CLIENT_ID;
  if (process.env.CF_ACCESS_CLIENT_SECRET) headers["CF-Access-Client-Secret"] = process.env.CF_ACCESS_CLIENT_SECRET;
  return headers;
}

async function callServer<T>(body: Record<string, unknown>, attempts = 3): Promise<T> {
  const url = `${(process.env.NICHE_SCANNER_URL ?? "").replace(/\/$/, "")}/api/niche-research/worker`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: serverHeaders(),
        body: JSON.stringify(body),
        redirect: "manual", // Cloudflare Access chặn thì trả 302 → báo lỗi rõ, không đi theo trang đăng nhập
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Bị Cloudflare Access chặn (HTTP ${res.status}) — kiểm tra CF_ACCESS_CLIENT_ID/SECRET.`);
      }
      const text = await res.text();
      const json = text ? JSON.parse(text) : {};
      if (!res.ok) throw new Error(`Server ${res.status}: ${json.error ?? text.slice(0, 200)}`);
      return json as T;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      // Lỗi xác thực thì thử lại cũng vô ích
      if (/Cloudflare Access|Server 401|Server 503/.test(message) || attempt === attempts) break;
      await sleep(5_000 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// ---------- Tiến trình con: quét đúng 1 ngách ----------
/** Việc New Releases server giao (danh mục Amazon, top 100 = 2 trang). */
interface NrJob {
  runId: string;
  nodeId: string;
  slug: string;
  name: string;
  path: string;
  url: string;
}

interface Job {
  runId: string;
  keyword: string;
  /** "nr" = quét Amazon Hot New Releases; "store" = quét Storefront; trống = ngách. */
  kind?: "nr" | "store";
  nr?: NrJob;
  store?: { sellerId: string; mode: "quick" | "full" };
  options: {
    maxPages: number;
    sorts: string[];
    pagesBySort?: Record<string, number>;
    keywordTop: number;
    filters: { minPrice: number; podOnly: boolean; requireDesign: boolean; minRevenue?: number };
    productType?: string;
    expandVariations?: boolean;
    /** Yêu cầu quét cá nhân (Ngách / Store): nới bộ lọc để không rơi mẫu POD khi AI phân vân (unknown). */
    personalRequest?: boolean;
    /** Keyword trùng nghĩa đã gộp vào keyword này (daddy/father → dad): search thêm rồi gộp ASIN. */
    searchVariants?: string[];
  };
  /** Kết quả kiểm tra chủ đề của lượt trước cùng keyword (server gửi kèm) — ASIN đã có không hỏi AI lại. */
  knownRelevance?: Record<string, { offTopic: boolean; title: string; niche?: string | null; user?: boolean }>;
  /** Ca người dùng đã bấm X "Lạc đề" (server gửi kèm) — đưa vào prompt kiểm tra chủ đề làm ví dụ. */
  relevanceExamples?: Array<{ keyword: string; title: string; niche?: string | null; relevant: boolean }>;
  /** Kết quả search Amazon lần trước (lượt lỗi sau khi crawl xong) — có thì không crawl lại Amazon. */
  resumeHits?: unknown[];
  resumeHitsAt?: string;
  /** SellerSprite đang chặn / đủ giới hạn giờ: chỉ quét trước Amazon, gửi kết quả search về server (xử lý sau). */
  crawlOnly?: boolean;
}

interface Shot {
  asin: string;
  /** JPEG base64 */
  data: string;
}

interface JobResult {
  ok: boolean;
  rows?: unknown[];
  /** Việc New Releases: số ASIN trên list + số bị loại theo lý do. */
  totalFound?: number;
  excluded?: Record<string, number>;
  backfill?: unknown[];
  /** Ảnh ô search của các ASIN được giữ lại. */
  cards?: Shot[];
  progress?: string;
  error?: string;
  /** stop = lỗi nặng (SellerSprite token/hết lượt, Amazon chặn) → dừng cả đêm. */
  stop?: boolean;
  /** Các nguồn dự phòng chưa đủ dữ liệu bán; báo lỗi ngách nhưng tiếp tục hàng chờ. */
  salesUnavailable?: boolean;
  log: string[];
  /** Danh sách gốc search Amazon: lượt lỗi thì server giữ để chạy tiếp, lượt xong thì cất 7 ngày để lọc lại. */
  searchHits?: unknown[];
  /** Lượt này có crawl Amazon không (không → không cần giãn cách IP trước ngách sau). */
  crawled?: boolean;
  /** Token AI đã dùng trong lượt (theo model) — server tính ra tiền. */
  aiUsage?: Record<string, { calls: number; promptTokens: number; completionTokens: number }>;
  storeName?: string | null;
}

const MIN_REVENUE = 5;
const REQUEST_MIN_REVENUE = 3;
const scanFilters = (job: Job) => ({
  ...job.options.filters,
  podOnly: true,
  requireDesign: true,
  minPrice: 0,
  minRevenue: job.options.personalRequest
    ? Math.max(REQUEST_MIN_REVENUE, job.options.filters.minRevenue || 0)
    : Math.max(MIN_REVENUE, job.options.filters.minRevenue || 0),
  allowUnknownPod: true,
  allowUnknownDesign: true,
});

/** File máy quét lúc luồng khởi động; đổi mốc sửa = vừa cài bản mới (đọc lỗi thì coi như không đổi). */
const startedMtime = statSync(process.argv[1]).mtimeMs;
const codeUpdated = () => {
  try {
    return statSync(process.argv[1]).mtimeMs !== startedMtime;
  } catch {
    return false;
  }
};

// Ảnh ô search của lượt "quét trước Amazon" giữ trên máy quét (ASIN nào được giữ chỉ biết khi xử lý xong), lượt xử lý
// sau đó (có thể ở luồng khác) lấy ra gửi kèm. Thư mục chung mọi luồng, cạnh script; quá 48 giờ thì xoá.
const CARD_CACHE_DIR = path.join(path.dirname(process.argv[1] ?? "."), "card-cache");
const CARD_CACHE_MAX_MS = 48 * 3_600_000;

function cacheCard(asin: string, jpeg: Buffer) {
  try {
    mkdirSync(CARD_CACHE_DIR, { recursive: true });
    writeFileSync(path.join(CARD_CACHE_DIR, `${asin}.jpg`), jpeg);
  } catch {
    // thiếu ảnh không làm hỏng lượt
  }
}

function cachedCard(asin: string): Buffer | null {
  try {
    return readFileSync(path.join(CARD_CACHE_DIR, `${asin}.jpg`));
  } catch {
    return null;
  }
}

function pruneCardCache() {
  try {
    for (const name of readdirSync(CARD_CACHE_DIR)) {
      const file = path.join(CARD_CACHE_DIR, name);
      if (Date.now() - statSync(file).mtimeMs > CARD_CACHE_MAX_MS) rmSync(file, { force: true });
    }
  } catch {
    // chưa có thư mục
  }
}

async function runChild(jobFile: string, resultFile: string) {
  const job = JSON.parse(readFileSync(jobFile, "utf8")) as Job;
  const logs: string[] = [];
  // Báo tiến độ về server cho Hàng chờ quét trên web (11/12/2026): bước mới "1/4 …" → "4/4 …" gửi ngay, dòng khác tối
  // đa 1 lần/15 giây. Lỗi gửi thì bỏ qua (không ảnh hưởng lượt quét).
  let lastSent = 0;
  const sendProgress = (message: string) => {
    const isStep = /^\d\/4\b/.test(message);
    if (!job.runId || job.kind === "nr" || (!isStep && Date.now() - lastSent < 15_000)) return;
    lastSent = Date.now();
    void callServer({ action: "progress", runId: job.runId, message }, 1).catch(() => {});
  };
  const onProgress = (message: string) => {
    logs.push(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${message}`);
    if (logs.length > 60) logs.splice(0, logs.length - 60);
    sendProgress(message);
  };
  // Dùng chung cookie phiên Amazon giữa các ngách (mỗi ngách 1 tiến trình con) — xem lib/niche-research/amazon-search.ts
  process.env.NICHE_AMAZON_SESSION_FILE ??= path.join(path.dirname(jobFile), "amazon-session.json");
  const { trackAiUsage, setProcessAiUsage } = await import("../lib/niche-research/ai-usage");
  const aiUsage: NonNullable<JobResult["aiUsage"]> = {};
  setProcessAiUsage(aiUsage);
  const write = (result: JobResult) => writeFileSync(resultFile, JSON.stringify({ ...result, aiUsage }));
  try {
    if (job.crawlOnly) {
      // Chỉ quét Amazon (không SellerSprite, không AI): lưu kết quả search + ảnh ô, xử lý khi SellerSprite tra được
      const { crawlAmazonSearchWithVariants } = await import("../lib/niche-research/amazon-search");
      pruneCardCache();
      onProgress(`Quét trước Amazon (chờ SellerSprite): "${job.keyword}"`);
      const hits = await crawlAmazonSearchWithVariants(job.keyword, job.options.searchVariants, {
        maxPages: job.options.maxPages,
        sorts: job.options.sorts as never,
        pagesBySort: job.options.pagesBySort as never,
        onProgress,
        onCard: (asin, jpeg) => cacheCard(asin, jpeg),
      });
      const progress = `Quét trước: ${hits.length} lượt hiển thị, ${new Set(hits.map((h) => h.asin)).size} ASIN`;
      onProgress(progress);
      write({ ok: true, searchHits: hits, progress, log: logs, crawled: true });
      return;
    }
    const { runNicheResearch } = await import("../lib/niche-research/pipeline");
    const { describeExcluded } = await import("../lib/niche-research/filters");
    const { setSellerSpriteTokenSource } = await import("../lib/niche-research/sellersprite-batch");
    setSellerSpriteTokenSource({
      get: async () => (await callServer<{ token: string }>({ action: "token" })).token,
      refresh: async (expiredToken) => (await callServer<{ token: string }>({ action: "token", expiredToken })).token,
    });
    const { setH10SalesSource } = await import("../lib/niche-research/h10-sales");
    type H10Sales = import("../lib/niche-research/h10-sales").H10Sales;
    // 1 lần thử: H10 hỏng (409) thì pipeline bỏ phần bù H10, không chờ thử lại; Store yêu cầu dùng tài khoản Xray riêng
    setH10SalesSource(async (asins) => (await callServer<{ results: Record<string, H10Sales> }>({ action: "h10-metrics", asins, dedicated: job.kind === "store" }, 1)).results);
    const { setClassificationCacheStore } = await import("../lib/niche-research/classification-cache");
    type CachedClassification = import("../lib/niche-research/classification-cache").CachedClassification;
    // Phân loại AI đã có theo ASIN nằm trên server (máy quét không có DB)
    setClassificationCacheStore({
      get: async (asins, productType) =>
        (await callServer<{ entries: Record<string, CachedClassification> }>({ action: "classify-cache-get", asins, productType }, 2)).entries,
      save: async (entries, productType) => {
        await callServer({ action: "classify-cache-save", entries, productType }, 2);
      },
    });
    // Bộ nhớ SellerSprite theo ASIN nằm trên server: ASIN đã tra vài ngày gần đây thì không gọi SellerSprite lại
    // (server cũ chưa có action → lỗi → pipeline tra SellerSprite như thường)
    const { setSellerSpriteCacheStore } = await import("../lib/niche-research/sellersprite-cache");
    setSellerSpriteCacheStore({
      get: async (asins, kind, maxAgeDays) =>
        (await callServer<{ entries: Record<string, unknown> }>({ action: "ss-cache-get", asins, kind, maxAgeDays }, 2)).entries,
      save: async (entries) => {
        await callServer({ action: "ss-cache-save", entries }, 2);
      },
    });
    // Nhịp gọi SellerSprite chung mọi luồng (server giữ suất) — gọi dồn thì SellerSprite chặn "too many requests"
    const { setSellerSpritePacer } = await import("../lib/niche-research/sellersprite-pace");
    setSellerSpritePacer(async (calls) => (await callServer<{ waitMs: number }>({ action: "ss-pace", calls }, 2)).waitMs);
    if (job.kind === "nr" && job.nr) {
      // New Releases: lấy top 100 của danh mục rồi chạy cùng luồng lọc với ngách từ bước SellerSprite (không H10, không
      // keyword ngược, không kiểm tra chủ đề) — chỉ giữ POD có design quote/text/art, không đòi doanh thu
      const nr = job.nr;
      const { NR_FILTERS } = await import("../lib/niche-research/new-releases");
      let hits = (job.resumeHits as import("../lib/niche-research/types").SearchHit[] | undefined) ?? [];
      if (!hits.length) {
        const { crawlNewReleases } = await import("../lib/niche-research/amazon-new-releases");
        onProgress(`1/4 New Releases: ${nr.path} (${nr.url})`);
        hits = await crawlNewReleases({ slug: nr.slug, nodeId: nr.nodeId, onProgress });
      }
      const filters = { ...NR_FILTERS };
      const { rows, totalFound, excluded } = await trackAiUsage(aiUsage, () => runNicheResearch({
        seedKeyword: nr.name,
        resumeHits: hits,
        keywordTop: 0,
        skipH10: true,
        skipRelevance: true,
        filters,
        productType: nr.name.toLowerCase(),
        onProgress,
      }));
      const { salesBasis } = await import("../lib/niche-research/sales-basis");
      const needBought = rows.filter((r) => !r.hit.boughtText && salesBasis(r) !== "asin").map((r) => r.hit.asin);
      if (needBought.length > 0) {
        const { crawlBoughtTextFromDp } = await import("../lib/niche-research/amazon-new-releases");
        const boughtMap = await crawlBoughtTextFromDp(needBought, { maxAsins: needBought.length, onProgress });
        for (const row of rows) {
          const bt = boughtMap.get(row.hit.asin);
          if (bt) row.hit = { ...row.hit, boughtText: bt };
        }
      }
      const progress = `Giữ ${rows.length}/${totalFound} ASIN POD — ${describeExcluded(excluded, filters)}`;
      onProgress(progress);
      write({ ok: true, rows, totalFound, excluded: excluded as unknown as Record<string, number>, progress, log: logs, crawled: !job.resumeHits?.length });
      return;
    }
    if (job.kind === "store" && job.store) {
      const { crawlAmazonStore, crawlVariationsFromDp } = await import("../lib/niche-research/amazon-store");
      const storeCards = new Map<string, Buffer>();
      onProgress(`1/4 Quét Store Amazon: ${job.store.sellerId} (${job.store.mode})`);
      const storeRes = await crawlAmazonStore(job.store.sellerId, {
        mode: job.store.mode,
        maxPages: job.options.maxPages,
        onProgress,
        onCard: (asin, jpeg) => storeCards.set(asin, jpeg),
      });
      // Store: lấy đủ sản phẩm của store, không lọc theo bought / số đánh giá
      const filters = { ...scanFilters(job), allowNoSales: true, minReviewsNoBought: 0 };
      const { rows, totalFound, excluded, backfill } = await trackAiUsage(aiUsage, () =>
        runNicheResearch({
          seedKeyword: storeRes.storeName ? `${storeRes.storeName} (${job.store!.sellerId})` : job.store!.sellerId,
          resumeHits: storeRes.hits,
          keywordTop: 0,
          skipH10: false,
          skipRelevance: true,
          filters,
          productType: "POD gift or home-decor product",
          ...(job.options.expandVariations ? { expandVariations: (parents) => crawlVariationsFromDp(parents, { maxParents: 30, onProgress }) } : {}),
          onProgress,
        }),
      );
      const progress = `Giữ ${rows.length}/${totalFound} ASIN — ${describeExcluded(excluded, filters)}`;
      onProgress(progress);
      const keptCards = rows.flatMap((row) => {
        const jpeg = storeCards.get(row.hit.asin);
        return jpeg ? [{ asin: row.hit.asin, data: jpeg.toString("base64") }] : [];
      });
      write({
        ok: true,
        rows,
        totalFound,
        excluded: excluded as unknown as Record<string, number>,
        backfill,
        cards: keptCards,
        progress,
        log: logs,
        crawled: true,
        storeName: storeRes.storeName,
      });
      return;
    }
    const cards = new Map<string, Buffer>();
    const { crawlVariationsFromDp } = job.options.expandVariations
      ? await import("../lib/niche-research/amazon-store")
      : { crawlVariationsFromDp: null };
    const { rows, totalFound, excluded, backfill, searchHits } = await trackAiUsage(aiUsage, () => runNicheResearch({
      seedKeyword: job.keyword,
      maxPages: job.options.maxPages,
      sorts: job.options.sorts as never,
      pagesBySort: job.options.pagesBySort as never,
      keywordTop: job.options.keywordTop,
      // Máy quét chỉ giữ sản phẩm POD (FBA hoặc FBM) có design quote/text/art, doanh thu từ $5/tháng, không lọc
      // giá — kể cả khi server gửi tuỳ chọn cũ
      filters: scanFilters(job),
      productType: job.options.productType,
      knownRelevance: job.knownRelevance,
      relevanceExamples: job.relevanceExamples,
      resumeHits: job.resumeHits as never,
      searchVariants: job.options.searchVariants,
      ...(crawlVariationsFromDp ? { expandVariations: (parents) => crawlVariationsFromDp(parents, { maxParents: 15, onProgress }) } : {}),
      onProgress,
      onCard: (asin, jpeg) => cards.set(asin, jpeg),
    }));
    const progress = `Giữ ${rows.length}/${totalFound} ASIN — ${describeExcluded(excluded, scanFilters(job))}`;
    onProgress(progress);
    const keptCards = rows.flatMap((row) => {
      // Lượt chạy tiếp từ kết quả quét trước: ảnh ô nằm trong thư mục giữ ảnh của máy quét
      const jpeg = cards.get(row.hit.asin) ?? cachedCard(row.hit.asin);
      return jpeg ? [{ asin: row.hit.asin, data: jpeg.toString("base64") }] : [];
    });
    write({ ok: true, rows, backfill, searchHits, cards: keptCards, progress, log: logs, crawled: !job.resumeHits?.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onProgress(`Lỗi: ${message}`);
    const kind = (error as { kind?: string }).kind;
    // AI phân loại lỗi (thường do hết tiền CheapKeyAI) cũng dừng cả đêm — chạy tiếp chỉ tốn lượt SellerSprite.
    // SellerSprite chặn (quota) KHÔNG dừng luồng: server cho nghỉ SellerSprite và giao việc quét trước Amazon
    const stop = kind === "auth" || (kind !== "quota" && /captcha|bị chặn|503|AI phân loại lỗi/i.test(message));
    const searchHits = (error as { searchHits?: unknown[] }).searchHits;
    write({
      ok: false,
      error: message,
      stop,
      salesUnavailable: kind === "quota_for_sales" || kind === "quota",
      log: logs,
      searchHits,
      crawled: !job.resumeHits?.length,
    });
  }
}

interface ShotsResult {
  shots: Shot[];
  skips: Array<{ asin: string; reason: string }>;
  /** ASIN lỗi tạm thời (không đánh dấu bỏ qua; đêm nay không thử lại). */
  failed: string[];
  captcha?: boolean;
  error?: string;
}

async function runShotsChild(jobFile: string, resultFile: string) {
  const asins = JSON.parse(readFileSync(jobFile, "utf8")) as string[];
  const result: ShotsResult = { shots: [], skips: [], failed: [] };
  const write = () => writeFileSync(resultFile, JSON.stringify(result));
  try {
    const { captureProductPages, AmazonCaptchaError } = await import("../lib/niche-research/amazon-page-shot");
    try {
      await captureProductPages(asins, {
        onResult: (r) => {
          if (r.ok) result.shots.push({ asin: r.asin, data: r.jpeg.toString("base64") });
          else if (r.skip) result.skips.push({ asin: r.asin, reason: r.reason });
          else result.failed.push(r.asin);
          write(); // ghi dần: tiến trình con bị kết thúc giữa chừng vẫn giữ ảnh đã chụp
        },
      });
    } catch (error) {
      if (error instanceof AmazonCaptchaError) result.captcha = true;
      result.error = error instanceof Error ? error.message : String(error);
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
  write();
}

/** Chạy 1 ngách trong tiến trình con riêng (nhóm tiến trình riêng để kết thúc được cả Chrome khi quá giờ). */
function runJobInChild(job: Job, workDir: string): Promise<JobResult> {
  return runInChild<JobResult>("child", job.runId, job, workDir, (error) => ({ ok: false, error, log: [], crawled: !job.resumeHits?.length }));
}

function runShotsInChild(asins: string[], workDir: string): Promise<ShotsResult> {
  return runInChild<ShotsResult>("shots", `shots-${Date.now()}`, asins, workDir, (error) => ({
    shots: [],
    skips: [],
    failed: [],
    error,
  }));
}

function runInChild<T>(mode: "child" | "shots", id: string, payload: unknown, workDir: string, onError: (error: string) => T): Promise<T> {
  const jobFile = path.join(workDir, `job-${id}.json`);
  const resultFile = path.join(workDir, `result-${id}.json`);
  writeFileSync(jobFile, JSON.stringify(payload));
  rmSync(resultFile, { force: true });

  // Ngách gộp keyword trùng nghĩa: mỗi keyword phụ search đủ trang + nghỉ giữa chừng → thêm 8 phút/keyword
  const variantCount = ((payload as { options?: { searchVariants?: unknown[] } })?.options?.searchVariants ?? []).length;
  const timeoutMs = JOB_TIMEOUT_MS + variantCount * 8 * 60_000;
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${CHILD_HEAP_MB}`, ...process.execArgv.filter((a) => !a.startsWith("--max-old-space-size")), process.argv[1], `--${mode}=${jobFile}`, `--result=${resultFile}`],
      { detached: true, stdio: ["ignore", "inherit", "inherit"], env: process.env },
    );
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // đã thoát
      }
    };
    const timer = setTimeout(() => {
      log(`  quá ${Math.round(timeoutMs / 1000)} giây — kết thúc tiến trình con và Chrome`);
      killGroup();
    }, timeoutMs);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      killGroup(); // dọn Chrome con cháu nếu còn sót
      let result = onError(
        signal ? `Tiến trình con bị dừng (${signal}) — quá giờ hoặc thiếu RAM` : `Tiến trình con thoát mã ${code}`,
      );
      try {
        if (existsSync(resultFile)) result = JSON.parse(readFileSync(resultFile, "utf8")) as T;
      } catch {
        // giữ lỗi mặc định
      }
      rmSync(jobFile, { force: true });
      rmSync(resultFile, { force: true });
      resolve(result);
    });
  });
}

// ---------- Tiến trình điều phối ----------
function acquireLock(lockFile: string): boolean {
  try {
    const fd = openSync(lockFile, "wx");
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch {
    // Khoá cũ của tiến trình đã chết → lấy lại
    const pid = Number(readFileSync(lockFile, "utf8").trim());
    try {
      if (pid) process.kill(pid, 0);
      return false;
    } catch {
      rmSync(lockFile, { force: true });
      return acquireLock(lockFile);
    }
  }
}

async function check() {
  log(`Server: ${process.env.NICHE_SCANNER_URL || "(chưa đặt NICHE_SCANNER_URL)"}`);
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  log(`Chrome: ${chrome && existsSync(chrome) ? chrome : "KHÔNG THẤY — đặt PLAYWRIGHT_CHROMIUM_PATH"}`);
  log(`RAM còn dùng được: ${availableMemoryMb() ?? "?"} MB`);
  const proxy = process.env.NICHE_AMAZON_PROXY;
  log(`Đi Amazon qua: ${proxy ? `proxy ${new URL(proxy).host}` : "mạng của máy (không proxy)"}`);
  const res = await callServer<{ token: string }>({ action: "token" });
  log(`Server trả token SellerSprite: ${res.token ? "có" : "KHÔNG"} → kết nối server OK`);
}

async function main() {
  const childJob = arg("child");
  if (childJob) {
    await runChild(childJob, arg("result")!);
    return 0;
  }
  const shotsJob = arg("shots");
  if (shotsJob) {
    await runShotsChild(shotsJob, arg("result")!);
    return 0;
  }
  const missing = ["NICHE_SCANNER_URL", "NICHE_SCANNER_TOKEN"].filter((name) => !process.env[name]?.trim());
  if (missing.length) {
    log(`Thiếu biến môi trường: ${missing.join(", ")} — xem hướng dẫn đầu file.`);
    return 1;
  }
  // Luồng quét (--lane=us1): đi Amazon qua proxy NICHE_PROXY_US1 trong .env, khoá / giờ nghỉ / phiên Amazon riêng
  // → chạy song song với luồng chính (mạng của máy), mỗi IP giữ nhịp 4,5 phút/ngách như cũ
  const lane = arg("lane");
  if (lane) {
    if (!/^[a-z0-9-]{1,20}$/.test(lane)) {
      log(`Tên luồng "${lane}" không hợp lệ (chỉ a-z, 0-9, -).`);
      return 1;
    }
    const envName = `NICHE_PROXY_${lane.toUpperCase().replace(/-/g, "_")}`;
    const proxy = process.env[envName]?.trim();
    if (!proxy) {
      log(`Luồng ${lane}: thiếu ${envName} trong .env — không chạy (tránh đi thẳng, trùng IP luồng chính).`);
      return 1;
    }
    process.env.NICHE_AMAZON_PROXY = proxy; // tiến trình con kế thừa
    process.env.NICHE_SCANNER_LANE = lane;
  }
  if (process.argv.includes("--check")) {
    await check();
    return 0;
  }

  const workDir = path.join(tmpdir(), lane ? `niche-scanner-${lane}` : "niche-scanner");
  mkdirSync(workDir, { recursive: true });
  const lockFile = path.join(workDir, "scanner.lock");
  // Cron khởi động mỗi 2 phút → các lần thoát vì không có việc chỉ ghi log 1 lần/giờ cho đỡ rác log
  const hourlyLog = (message: string) => {
    if (new Date().getMinutes() < 2) log(message);
  };
  if (!acquireLock(lockFile)) return 0; // đang có máy quét chạy
  const release = () => rmSync(lockFile, { force: true });
  // Hỏi server: tạm dừng trên web? vừa bấm "Chạy lại"? (server lỗi thì chạy như bình thường)
  const wake = await callServer<{ paused: boolean; resumedAt: string }>({ action: "wake" }, 1).catch(() => null);
  if (wake?.paused) {
    hourlyLog("Máy quét đang tạm dừng trên web — chờ bấm Chạy lại.");
    release();
    return 0;
  }
  // Vừa dừng vì lỗi nặng thì nghỉ cho hết hạn (lỗi liên tiếp / hết key 1 giờ, Amazon chặn 3 giờ) —
  // trừ khi người dùng bấm "Chạy lại" trên web sau lúc bắt đầu nghỉ
  const cooldownFile = path.join(workDir, "resume-at");
  if (existsSync(cooldownFile)) {
    const resumeAt = Number(readFileSync(cooldownFile, "utf8")) || 0;
    const pausedSince = statSync(cooldownFile).mtimeMs;
    const resumedByUser = !!wake?.resumedAt && Date.parse(wake.resumedAt) > pausedSince;
    if (resumedByUser) {
      log("Đã bấm Chạy lại trên web — bỏ giờ nghỉ tự động, chạy luôn.");
    } else if (Date.now() < resumeAt) {
      hourlyLog(
        `Đang nghỉ vì lỗi nặng — chạy lại sau ${new Date(resumeAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}.`,
      );
      release();
      return 0;
    }
    rmSync(cooldownFile, { force: true });
  }
  const markStopped = (ms: number) => writeFileSync(cooldownFile, String(Date.now() + ms));
  process.on("exit", release);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(130));

  const max = Number(arg("max") ?? Infinity);
  const stopHour = arg("stop-hour") != null ? Number(arg("stop-hour")) : null;
  let done = 0;
  let failedInRow = 0;
  let networkFailsInRow = 0;
  let amazonBlocked = false;
  const shotsOnly = process.argv.includes("--shots-only");

  while (!shotsOnly && done < max) {
    // Vừa cập nhật code: tiến trình con nạp bản mới ngay nhưng luồng này vẫn là bản cũ (30/12/2026: gửi thiếu danh sách
    // gốc) → dừng giữa hai ngách, cron 2 phút/lần bật lại bằng bản mới
    if (codeUpdated()) {
      log("Có bản máy quét mới — dừng để khởi động lại bằng bản mới.");
      break;
    }
    if (stopHour != null && vnHour() >= stopHour && vnHour() < 12) {
      log(`Tới ${stopHour}h — dừng nhận ngách mới.`);
      break;
    }

    // Đợi RAM: tối đa 10 lần × 60 giây
    let free = availableMemoryMb();
    for (let wait = 0; free != null && free < MIN_FREE_MB && wait < 10; wait++) {
      log(`RAM còn ${free} MB < ${MIN_FREE_MB} MB — chờ 60 giây`);
      await sleep(60_000);
      free = availableMemoryMb();
    }
    if (free != null && free < MIN_FREE_MB) {
      log("RAM vẫn thiếu sau 10 phút — dừng đêm nay để không ảnh hưởng hệ thống khác trên máy.");
      break;
    }

    const claim = await callServer<
      | { status: "done"; reason: string; doneToday: number; until?: string }
      | { status: "busy"; keyword: string }
      | ({ status: "job"; doneToday: number } & Job)
      | { status: "job"; kind: "nr"; keyword: string; nr: NrJob; doneToday: number }
    >({ action: "claim", nr: true, store: true });

    if (claim.status === "done") {
      const message =
        claim.reason === "daily_limit"
          ? `Đủ hạn mức hôm nay (${claim.doneToday} ngách).`
          : claim.reason === "paused"
            ? "Máy quét đang tạm dừng trên web."
            : claim.reason === "outside_hours"
              ? "Ngoài khung giờ quét (trang Cấu hình)."
              : claim.reason === "ai_budget"
                ? "Hết ngân sách AI hôm nay (trang Cấu hình)."
                : claim.reason === "sellersprite_blocked"
                  ? `SellerSprite đang chặn — server cho nghỉ tới ${claim.until ? new Date(claim.until).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "?"}.`
                  : claim.reason === "hourly_limit"
                    ? "Đủ số ngách/giờ (trang Cấu hình) — chờ."
                    : "Không còn ngách tới hạn.";
      if (done > 0) log(message);
      else hourlyLog(message);
      break;
    }
    if (claim.status === "busy") {
      log(`Server đang chạy lượt "${claim.keyword}" — chờ 60 giây`);
      await sleep(60_000);
      continue;
    }
    const nrJob = "kind" in claim && claim.kind === "nr" ? claim.nr : undefined;
    const job: Job & { doneToday: number } =
      nrJob
        ? {
            runId: nrJob.runId,
            keyword: claim.keyword,
            kind: "nr",
            nr: nrJob,
            doneToday: claim.doneToday,
            options: { maxPages: 2, sorts: [], keywordTop: 0, filters: { minPrice: 0, podOnly: true, requireDesign: true } },
          }
        : (claim as Job & { doneToday: number });

    log(
      job.kind === "nr"
        ? `▶ ${job.keyword} — ${job.nr?.url}`
        : job.crawlOnly
        ? `▶ quét trước Amazon: ${job.keyword} (SellerSprite chưa tra được — lưu kết quả, xử lý sau)`
        : `▶ ${job.keyword} (hôm nay đã quét ${job.doneToday})` +
            (job.resumeHits?.length ? ` — chạy tiếp từ kết quả search Amazon đã quét (${job.resumeHits.length} lượt hiển thị)` : ""),
    );
    const started = Date.now();
    let result = await runJobInChild(job, workDir);
    let crawledAmazon = !!result.crawled;
    // Lỗi mạng tạm thời (Amazon tải chậm, mất kết nối) → thử lại ngay 1 lần sau 30 giây, không bỏ ngách tới đêm sau
    if (!result.ok && !result.stop && NETWORK_ERROR_RE.test(result.error ?? "")) {
      log(`  lỗi mạng tạm thời (${(result.error ?? "").split("\n")[0].slice(0, 120)}) — thử lại 1 lần sau 30 giây`);
      await sleep(30_000);
      const firstUsage = result.aiUsage ?? {};
      // Đã crawl xong Amazon rồi mới lỗi → lần thử lại dùng luôn kết quả search đó
      const retryJob = result.searchHits?.length ? { ...job, resumeHits: result.searchHits } : job;
      result = await runJobInChild(retryJob, workDir);
      crawledAmazon ||= !!result.crawled;
      // Cộng token AI của lần chạy hỏng vào lần thử lại (tiền vẫn đã tốn)
      for (const [model, u] of Object.entries(firstUsage)) {
        const entry = ((result.aiUsage ??= {})[model] ??= { calls: 0, promptTokens: 0, completionTokens: 0 });
        entry.calls += u.calls;
        entry.promptTokens += u.promptTokens;
        entry.completionTokens += u.completionTokens;
      }
    }
    const secs = Math.round((Date.now() - started) / 1000);

    if (result.ok && job.kind === "nr") {
      await callServer({
        action: "nr-complete",
        runId: job.runId,
        rows: result.rows ?? [],
        totalFound: result.totalFound,
        excluded: result.excluded,
        progress: result.progress,
        log: result.log,
        aiUsage: result.aiUsage,
      });
      log(`  xong sau ${secs}s — ${result.progress}`);
      failedInRow = 0;
      networkFailsInRow = 0;
    } else if (result.ok && job.crawlOnly) {
      const saved = await callServer<{ saved: number }>({ action: "crawled", runId: job.runId, searchHits: result.searchHits ?? [] });
      log(`  quét trước xong sau ${secs}s — ${result.progress} (server lưu ${saved.saved})`);
      failedInRow = 0;
      networkFailsInRow = 0;
    } else if (result.ok) {
      await callServer({
        action: "complete",
        runId: job.runId,
        rows: result.rows,
        backfill: result.backfill ?? [],
        // Lượt chạy tiếp từ kết quả đã giữ thì server tự chép bản đó (giữ đúng ngày crawl)
        searchHits: crawledAmazon ? result.searchHits : undefined,
        progress: result.progress,
        log: result.log,
        aiUsage: result.aiUsage,
        storeName: result.storeName,
      });
      log(`  xong sau ${secs}s — ${result.progress}`);
      const cardsSaved = await uploadShots("card", result.cards ?? [], CARD_UPLOAD_BATCH, job.runId);
      if (result.cards?.length) log(`  ảnh ô search: lưu ${cardsSaved}/${result.cards.length}`);
      failedInRow = 0;
      networkFailsInRow = 0;
    } else {
      await callServer({
        action: job.kind === "nr" ? "nr-fail" : "fail",
        runId: job.runId,
        error: result.error,
        log: result.log,
        aiUsage: result.aiUsage,
        searchHits: result.searchHits,
      }).catch((e) =>
        log(`  không báo lỗi được về server: ${e instanceof Error ? e.message : e}`),
      );
      const networkError = !result.stop && NETWORK_ERROR_RE.test(result.error ?? "");
      log(`  LỖI sau ${secs}s: ${result.error}`);
      if (/AI phân loại lỗi/.test(result.error ?? "")) for (const line of aiSourceErrors(result.log)) log(`    ${line}`);
      if (networkError) {
        // Lỗi mạng không tính vào "3 lỗi liên tiếp → nghỉ 1 giờ": chờ ngắn rồi quét tiếp, ngách này tự quét lại sau ~10 phút
        networkFailsInRow += 1;
        const wait = Math.min(NETWORK_BACKOFF_MAX_MS, NETWORK_BACKOFF_STEP_MS * networkFailsInRow);
        log(`  lỗi mạng — chờ ${Math.round(wait / 60_000)} phút rồi quét tiếp (ngách này sẽ được quét lại sau ~10 phút)`);
        done += 1;
        await sleep(wait);
        continue;
      }
      if (!result.salesUnavailable) failedInRow += 1;
      if (result.stop) {
        amazonBlocked = /captcha|bị chặn/i.test(result.error ?? "");
        log(
          amazonBlocked
            ? "Amazon chặn / captcha — dừng, nghỉ 1 giờ."
            : "Hết key / lỗi nặng (AI hoặc SellerSprite) — dừng, 1 giờ sau thử lại.",
        );
        markStopped(amazonBlocked ? CAPTCHA_COOLDOWN_MS : STOP_COOLDOWN_MS);
        break;
      }
      if (failedInRow >= MAX_CONSECUTIVE_FAILURES) {
        log(`${failedInRow} ngách lỗi liên tiếp — dừng, 1 giờ sau thử lại.`);
        markStopped(STOP_COOLDOWN_MS);
        break;
      }
    }
    done += 1;
    // Lượt không crawl Amazon (chạy tiếp từ kết quả search đã giữ) thì không cần giãn cách IP
    const target = crawledAmazon
      ? (job.kind === "nr" ? NR_INTERVAL_MS : NICHE_INTERVAL_MS) + (Math.random() * 2 - 1) * NICHE_INTERVAL_JITTER_MS
      : 0;
    await sleep(Math.max(PAUSE_BETWEEN_MS, started + target - Date.now()));
  }
  if (!shotsOnly && done > 0) log(`Kết thúc quét ngách: đã xử lý ${done} ngách.`);

  // Team chỉ dùng ảnh ô search (chụp lúc quét ngách) — chụp trang sản phẩm chỉ khi bật rõ
  if (!process.argv.includes("--with-shots") && !shotsOnly) return 0;
  if (amazonBlocked) {
    log("Amazon đang chặn — bỏ chụp trang sản phẩm đêm nay.");
    return 0;
  }
  await shotsPhase(workDir, stopHour, Number(arg("max-shots") ?? Infinity));
  return 0;
}

/** Gửi ảnh lên server theo mẻ; lỗi một mẻ thì bỏ mẻ đó (không làm hỏng lượt quét). Trả số ảnh đã lưu. */
async function uploadShots(kind: "card" | "page", shots: Shot[], batchSize: number, runId?: string): Promise<number> {
  let saved = 0;
  for (let i = 0; i < shots.length; i += batchSize) {
    const items = shots.slice(i, i + batchSize).map((s) => ({ ...s, kind }));
    try {
      saved += (await callServer<{ saved: number }>({ action: "snapshots", runId, items })).saved;
    } catch (error) {
      log(`  không gửi được ${items.length} ảnh ${kind}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return saved;
}

/** Chụp trang sản phẩm theo hàng chờ của server tới khi hết việc / đủ 500 ảnh / tới giờ dừng / Amazon chặn. */
async function shotsPhase(workDir: string, stopHour: number | null, maxShots: number) {
  const tried = new Set<string>();
  let shot = 0;
  log("— Chụp trang sản phẩm (mọi ASIN được giữ) —");
  while (shot < maxShots) {
    if (stopHour != null && vnHour() >= stopHour && vnHour() < 12) {
      log(`Tới ${stopHour}h — dừng chụp.`);
      break;
    }
    const free = availableMemoryMb();
    if (free != null && free < MIN_FREE_MB) {
      log(`RAM còn ${free} MB — dừng chụp đêm nay.`);
      break;
    }
    const claim = await callServer<
      { status: "done"; reason: string; done: number } | { status: "job"; asins: string[]; done: number; remaining: number }
    >({ action: "shots-claim", withShots: true, limit: Math.min(SHOTS_BATCH, maxShots - shot), exclude: Array.from(tried) });
    if (claim.status === "done") {
      log(
        claim.reason === "quota"
          ? `Đủ hạn mức ảnh đêm nay (${claim.done}).`
          : claim.reason === "disabled"
            ? "Server không bật chụp trang sản phẩm."
            : "Không còn ASIN cần chụp.",
      );
      break;
    }
    claim.asins.forEach((a) => tried.add(a));
    const started = Date.now();
    const result = await runShotsInChild(claim.asins, workDir);
    const saved = await uploadShots("page", result.shots, PAGE_UPLOAD_BATCH);
    if (result.skips.length) {
      await callServer({ action: "shots-skip", items: result.skips }).catch(() => {});
    }
    shot += result.shots.length;
    log(
      `  mẻ ${claim.asins.length} ASIN sau ${Math.round((Date.now() - started) / 1000)}s: lưu ${saved}, bỏ ${result.skips.length}, lỗi ${result.failed.length}` +
        ` (đêm nay ${claim.done + saved})`,
    );
    if (result.captcha) {
      log("Amazon hiện captcha — dừng chụp đêm nay (đêm sau chụp một nửa).");
      await callServer({ action: "shots-captcha" }).catch(() => {});
      break;
    }
    if (result.error && result.shots.length === 0) {
      log(`Mẻ chụp lỗi: ${result.error} — dừng chụp đêm nay.`);
      break;
    }
    await sleep(PAUSE_BETWEEN_MS);
  }
  log(`Kết thúc chụp: ${shot} trang sản phẩm.`);
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error("[niche-scanner] Lỗi:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
