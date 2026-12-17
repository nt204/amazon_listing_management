// API cho máy quét từ xa (vd nceminipc): nhận việc → tự quét Amazon/SellerSprite/AI tại máy → gửi kết quả về đây.
// Chỉ xác thực bằng NICHE_SCANNER_TOKEN (không dùng tài khoản người dùng). Một route, chọn việc bằng "action":
//   wake     → máy quét hỏi lúc khởi động: đang tạm dừng trên web không, bấm "Chạy lại" lúc nào (bỏ giờ nghỉ tự động)
//   claim    → nhận 1 ngách tới hạn (theo trang Cài đặt: tạm dừng, hạn mức/ngày, khung giờ, ngân sách AI, bộ lọc;
//              và "mỗi team một lượt cùng lúc")
//   complete → gửi kết quả lượt đã nhận
//   fail     → báo lượt lỗi (máy quét tự dừng đêm nếu lỗi nặng)
//   token    → xin token SellerSprite của server (máy quét KHÔNG tự đăng nhập SellerSprite)
//   h10-metrics → server tra sales Helium 10 cho ASIN SellerSprite thiếu (cookie H10 không rời server)
//   classify-cache-get / classify-cache-save → đọc/ghi phân loại AI đã có theo ASIN (lần quét sau không gửi AI lại)
//   snapshots   → gửi ảnh chụp (ô kết quả tìm kiếm / trang sản phẩm) dạng JPEG base64
//   shots-claim → nhận danh sách ASIN cần chụp trang sản phẩm (tối đa 2.000 ảnh/đêm; 1.000 nếu vừa bị captcha)
//   shots-captcha → máy quét báo Amazon hiện captcha khi chụp (đêm sau tự giảm một nửa)
//   shots-skip  → báo ASIN không chụp được (trang không tồn tại / ngừng bán) để bỏ khỏi hàng chờ
//   fl-claim / fl-page / fl-done → crawl ASIN cho FL Asin (scripts/fl-asin-crawler.ts, lib/ppc/fl-crawl-queue.ts)
import { dbSellerSpritePacer } from "@/lib/niche-research/sellersprite-pace";
import { addFlCrawlHits, claimFlCrawlJob, getFlCrawlJob } from "@/lib/ppc/fl-crawl-queue";
import type { SearchHit } from "@/lib/niche-research/types";
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeScanner, recordScannerHeartbeat } from "@/lib/niche-research/scanner-auth";
import {
  claimRemoteRun,
  deleteCrawlOnlyRun,
  completeRun,
  markRunCrawled,
  failOrphanedRemoteRuns,
  failRun,
  getKnownRelevance,
  getRemoteRun,
  updateRunProgress,
  withRemoteClaimLock,
} from "@/lib/niche-research/store";
import { parseAiUsage } from "@/lib/niche-research/ai-usage";
import { dbSellerSpriteCache, SS_CACHE_BATCH, type SellerSpriteCacheEntry } from "@/lib/niche-research/sellersprite-cache";
import {
  CLASSIFICATION_CACHE_BATCH,
  dbClassificationCache,
  type ClassificationCacheEntry,
} from "@/lib/niche-research/classification-cache";
import { fetchH10SalesDirect, H10_ASINS_PER_REQUEST, H10UnavailableError } from "@/lib/niche-research/h10-sales";
import { queueH10Backfill } from "@/lib/niche-research/h10-backfill";
import { attachScanRequestRun, hasWaitingUserRequests, openScanRequestFlags } from "@/lib/niche-research/scan-requests";
import { getRelevanceExamples } from "@/lib/niche-research/relevance-feedback";
import { attachStoreRequestRun, claimNextStoreRequest } from "@/lib/niche-research/store-requests";
import { claimDueNrCategory, completeNrRun, countOtherRunningNr, failNrRun, getNrRunNode } from "@/lib/niche-research/new-releases-store";
import type { H10BackfillCandidate } from "@/lib/niche-research/h10-backfill-score";
import type { NicheResearchRow } from "@/lib/niche-research/types";
import {
  aiCostTodayUsd,
  clearResumeHits,
  countRemoteRunsLastHour,
  countResumeHitsStock,
  crawlAheadMax,
  getResumeHits,
  sanitizeResumeHits,
  saveResumeHits,
  countWatchRunsToday,
  listDueWatchItems,
  listSearchVariants,
  prioritizeWatchItems,
} from "@/lib/niche-research/watch-store";
import { getScannerSettings, runOptionsFromSettings, withinScanHours } from "@/lib/niche-research/scanner-settings";
import { DEEP_SCAN_PAGES } from "@/lib/niche-research/watch";
import { listDictionaryProductTypes } from "@/lib/niche-research/dictionary";
import { giftsVariant, productHeads } from "@/lib/niche-research/gifts-variant";
import {
  activeSellerSpriteBlock,
  clearSellerSpriteBlockStreak,
  isSellerSpriteBlockError,
  noteSellerSpriteBlocked,
} from "@/lib/niche-research/sellersprite-block";
import { getSellerSpriteExtensionToken, refreshSellerSpriteExtensionToken } from "@/lib/sellersprite";
import {
  countPageShotsTonight,
  listPageShotCandidates,
  markSnapshotSkips,
  pageShotsLimitTonight,
  recordShotsCaptcha,
  saveSnapshot,
} from "@/lib/niche-research/snapshot-store";

export const runtime = "nodejs";

/** Kết quả một ngách ~100 ASIN ≈ 200–400 KB; chặn trên để một request lỗi không làm đầy RAM server. */
const MAX_BODY_BYTES = 20_000_000;
const MAX_ROWS = 2_000;

interface WorkerBody {
  action?: string;
  /** action "claim": máy quét biết chạy việc New Releases (bản cũ không gửi → không được giao). */
  nr?: unknown;
  /** action "claim": máy quét biết chạy việc quét Store (bản cũ không gửi → không được giao). */
  store?: unknown;
  storeName?: unknown;
  /** action "nr-complete": số ASIN trên list + số bị loại theo lý do. */
  totalFound?: unknown;
  excluded?: unknown;
  runId?: string;
  /** action "progress": dòng tiến độ mới nhất của lượt. */
  message?: unknown;
  rows?: unknown;
  progress?: unknown;
  log?: unknown;
  /** Kết quả search Amazon của lượt lỗi sau khi crawl xong (để lần sau chạy tiếp). */
  searchHits?: unknown;
  error?: unknown;
  expiredToken?: unknown;
  items?: unknown;
  limit?: unknown;
  exclude?: unknown;
  withShots?: unknown;
  aiUsage?: unknown;
  /** action "h10-metrics": dùng tài khoản Xray riêng (cho Store yêu cầu). */
  dedicated?: unknown;
  asins?: unknown;
  productType?: unknown;
  entries?: unknown;
  kind?: unknown;
  calls?: unknown;
  maxAgeDays?: unknown;
  query?: unknown;
  backfill?: unknown;
}

const ASIN_RE = /^[A-Z0-9]{10}$/;
const MAX_SNAPSHOTS_PER_REQUEST = 40;
/** JPEG một ảnh tối đa ~3 MB (base64 ~4 MB). */
const MAX_SNAPSHOT_BASE64 = 4_000_000;

const asLog = (value: unknown) =>
  Array.isArray(value) ? value.filter((l): l is string => typeof l === "string").map((l) => l.slice(0, 500)).slice(-60) : [];

function validRows(value: unknown): NicheResearchRow[] {
  if (!Array.isArray(value)) throw new ApiError("Thiếu danh sách ASIN.", 400);
  if (value.length > MAX_ROWS) throw new ApiError(`Quá nhiều ASIN (${value.length} > ${MAX_ROWS}).`, 400);
  for (const row of value) {
    const asin = (row as NicheResearchRow | null)?.hit?.asin;
    if (typeof asin !== "string" || !ASIN_RE.test(asin)) throw new ApiError("Dữ liệu ASIN không hợp lệ.", 400);
  }
  return value as NicheResearchRow[];
}

let headsCache: { at: number; heads: Set<string> } | null = null;
async function productHeadsCached(): Promise<Set<string>> {
  if (headsCache && Date.now() - headsCache.at < 10 * 60_000) return headsCache.heads;
  const types = await listDictionaryProductTypes().catch(() => []);
  headsCache = { at: Date.now(), heads: productHeads(types.map((t) => t.name)) };
  return headsCache.heads;
}

export async function POST(request: Request) {
  try {
    const host = authorizeScanner(request);
    const body = (await readJsonBody(request, MAX_BODY_BYTES)) as WorkerBody;

    if (body.action === "fl-claim") {
      const job = await claimFlCrawlJob(25_000);
      return Response.json(job ? { job: { id: job.id, keywords: job.keywords, pages: job.pages } } : { job: null });
    }
    if (body.action === "fl-page" || body.action === "fl-done") {
      const job = getFlCrawlJob(String(body.runId ?? ""));
      if (!job || job.status !== "running") return Response.json({ ok: false });
      if (body.action === "fl-page") {
        const hits = (Array.isArray(body.items) ? body.items : []).filter((h): h is SearchHit => ASIN_RE.test(String((h as SearchHit)?.asin ?? "")));
        addFlCrawlHits(job, String(body.query ?? ""), hits);
      } else {
        if (typeof body.error === "string" && body.error) job.error = body.error.slice(0, 300);
        job.status = job.byAsin.size ? "done" : "error";
      }
      return Response.json({ ok: true });
    }

    if (body.action === "claim") {
      const settings = await getScannerSettings();
      const doneToday = await countWatchRunsToday();
      if (settings.paused) {
        await recordScannerHeartbeat(host, "Máy quét đang tạm dừng (trang Cài đặt)");
        return Response.json({ status: "done", reason: "paused", doneToday });
      }
      if (!withinScanHours(settings)) {
        await recordScannerHeartbeat(host, `Ngoài khung giờ quét ${settings.startHour}h–${settings.endHour}h`);
        return Response.json({ status: "done", reason: "outside_hours", doneToday });
      }
      // New Releases (quét hằng tuần theo danh mục) đi TRƯỚC ngách và không tính vào hạn mức ngách/ngày. Cần SellerSprite
      // tra được + còn ngân sách AI; máy quét bản cũ (không gửi nr) không được giao.
      // Có yêu cầu quét của người dùng đang chờ → New Releases nhường luồng (yêu cầu người dùng luôn đi trước)
      if (body.nr === true && !(await hasWaitingUserRequests().catch(() => false)) && !(await activeSellerSpriteBlock())) {
        const aiOverNr = settings.aiDailyBudgetUsd > 0 && (await aiCostTodayUsd()) >= settings.aiDailyBudgetUsd;
        // Giới hạn số luồng cùng quét New Releases — luồng còn lại quét ngách (kiểm tra trong khoá để không vượt)
        const nrJob = aiOverNr ? null : await withRemoteClaimLock(async () =>
          (await countOtherRunningNr(host)) >= settings.nrMaxLanes ? null : claimDueNrCategory(host));
        if (nrJob) {
          await recordScannerHeartbeat(host, `Đang quét New Releases "${nrJob.name}"`);
          return Response.json({ status: "job", kind: "nr", keyword: `New Releases: ${nrJob.name}`, nr: nrJob, doneToday });
        }
      }
      if (doneToday >= settings.dailyLimit) {
        await recordScannerHeartbeat(host, `Đủ hạn mức ${settings.dailyLimit} ngách hôm nay`);
        return Response.json({ status: "done", reason: "daily_limit", doneToday });
      }
      // SellerSprite tra được không (không bị chặn, chưa đủ giới hạn giờ, còn ngân sách AI)? Không được thì luồng KHÔNG
      // nghỉ: quét trước Amazon cho ngách chưa có kết quả search, lưu lại chờ SellerSprite ("lưu hết ASIN về đã, xử lý sau")
      const ssBlock = await activeSellerSpriteBlock();
      const hourFull = settings.hourlyLimit > 0 && (await countRemoteRunsLastHour()) >= settings.hourlyLimit;
      const aiOver = settings.aiDailyBudgetUsd > 0 && (await aiCostTodayUsd()) >= settings.aiDailyBudgetUsd;
      const processReady = !ssBlock && !hourFull && !aiOver;
      const waitReason = ssBlock
        ? { reason: "sellersprite_blocked", until: ssBlock.until }
        : hourFull
          ? { reason: "hourly_limit" }
          : { reason: "ai_budget" };
      const waitNote = ssBlock
        ? `SellerSprite đang chặn — nghỉ tới ${new Date(ssBlock.until).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })} (lần ${ssBlock.streak} liên tiếp)`
        : hourFull
          ? `Đủ ${settings.hourlyLimit} ngách trong 60 phút qua`
          : `Đủ ngân sách AI $${settings.aiDailyBudgetUsd} hôm nay`;
      const aheadMax = crawlAheadMax();
      if (!processReady && (await countResumeHitsStock()) >= aheadMax) {
        await recordScannerHeartbeat(host, `${waitNote} — đã quét trước đủ ${aheadMax} ngách, chờ`);
        return Response.json({ status: "done", ...waitReason, doneToday });
      }
      // Nhiều luồng quét (mỗi luồng 1 IP) cùng xin việc → chọn ngách + tạo lượt trong 1 khoá, không giao trùng ngách
      const picked = await withRemoteClaimLock(async () => {
        // Luồng này xin việc nghĩa là lượt trước của nó đã kết thúc — còn "đang chạy" thì là mồ côi, nhả chỗ ngay
        const orphans = await failOrphanedRemoteRuns(host);
        if (orphans.length) console.warn(`[niche-scanner] ${host}: nhả ${orphans.length} lượt mồ côi (${orphans.join(", ")})`);
        // Yêu cầu quét Store của người dùng (ưu tiên trước ngách định kỳ khi SellerSprite sẵn sàng)
        if (body.store === true && processReady) {
          const storeReq = await claimNextStoreRequest();
          if (storeReq) {
            const storeOptions = {
              ...runOptionsFromSettings(settings),
              keywordTop: 0,
              personalRequest: true,
              store: { sellerId: storeReq.sellerId, mode: storeReq.mode },
            };
            const label = storeReq.storeName ? `${storeReq.storeName} (${storeReq.sellerId})` : storeReq.sellerId;
            const claimed = await claimRemoteRun({
              teamId: storeReq.teamId,
              watchItemId: null,
              keyword: label,
              options: storeOptions,
              scannerHost: host,
            });
            if ("runId" in claimed) await attachStoreRequestRun(storeReq.id, claimed.runId).catch(() => {});
            return { storeReq, storeOptions, claimed, label };
          }
        }
        // Tra được SellerSprite: ngách đã quét trước Amazon lên trước. Không: chỉ ngách chưa có kết quả search
        const [item] = await listDueWatchItems(1, undefined, processReady ? undefined : "without");
        if (!item) return null;
        const reqFlags = await openScanRequestFlags(item.id);
        const expandVariations = processReady && reqFlags.expandVariations;
        const baseOptions = runOptionsFromSettings(settings);
        // Ngách đã gộp keyword trùng nghĩa (dad ← daddy, father, papa): search thêm các keyword đó, gộp vào một lượt
        const variants = await listSearchVariants(item.teamId, item.keyword).catch(() => [] as string[]);
        // Cụm gõ tay chưa có phôi (vd "hockey prayer") → search thêm "hockey prayer gifts" để ra hàng POD
        if (!item.productType) {
          const gifts = giftsVariant(item.keyword, await productHeadsCached());
          if (gifts && !variants.some((v) => v.toLowerCase() === gifts)) variants.push(gifts);
        }
        // Yêu cầu cá nhân có "gift" (cụm gõ có gift/gifts hoặc được tự thêm "gifts") → 8 + 2 trang: hàng quà tặng nhiều POD
        const giftRequest = reqFlags.isRequest && (/\bgifts?\b/i.test(item.keyword) || variants.some((v) => /\bgifts?\b/i.test(v)));
        // Quét sâu (ngách + phôi đang bán) 10 + 2 trang; yêu cầu cá nhân ít nhất 7 + 1 (có gift: 8 + 2); còn lại theo cài đặt
        const relPages = item.deepScan
          ? Math.max(DEEP_SCAN_PAGES.relevance, settings.relevancePages)
          : reqFlags.isRequest ? Math.max(giftRequest ? 8 : 7, settings.relevancePages) : baseOptions.maxPages;
        const newPages = item.deepScan
          ? Math.max(DEEP_SCAN_PAGES.newest, settings.newestPages)
          : reqFlags.isRequest ? Math.max(giftRequest ? 2 : 1, settings.newestPages) : settings.newestPages;
        const options = {
          ...baseOptions,
          maxPages: relPages,
          sorts: (newPages > 0 ? ["relevance", "newest"] : ["relevance"]) as typeof baseOptions.sorts,
          pagesBySort: { relevance: relPages, ...(newPages > 0 ? { newest: newPages } : {}) },
          filters: {
            ...baseOptions.filters,
            ...(reqFlags.isRequest ? { minRevenue: 3 } : {}),
          },
          productType: item.productType ?? undefined,
          ...(variants.length ? { searchVariants: variants } : {}),
          ...(reqFlags.isRequest ? { personalRequest: true } : {}),
          ...(expandVariations ? { expandVariations: true } : {}),
          ...(processReady ? {} : { crawlOnly: true }),
        };
        const claimed = await claimRemoteRun({
          teamId: item.teamId,
          watchItemId: item.id,
          keyword: item.keyword,
          options,
          scannerHost: host,
        });
        // Ngách người dùng yêu cầu quét: gắn lượt vào yêu cầu để hàng chờ hiện "Đang quét"
        if ("runId" in claimed) await attachScanRequestRun(item.id, claimed.runId).catch(() => {});
        return { item, options, claimed };
      });
      if (!picked) {
        await recordScannerHeartbeat(host, processReady ? "Không còn ngách tới hạn" : `${waitNote} — không còn ngách để quét trước`);
        return Response.json(processReady ? { status: "done", reason: "nothing_due", doneToday } : { status: "done", ...waitReason, doneToday });
      }
      if ("storeReq" in picked && picked.storeReq) {
        const { storeReq, storeOptions, claimed, label } = picked;
        if ("busy" in claimed) {
          await recordScannerHeartbeat(host, `Chờ lượt "${claimed.busy}" chạy xong`);
          return Response.json({ status: "busy", keyword: claimed.busy });
        }
        await recordScannerHeartbeat(host, `Đang quét Store "${label}"`);
        return Response.json({
          status: "job",
          kind: "store",
          runId: claimed.runId,
          keyword: label,
          store: { sellerId: storeReq.sellerId, mode: storeReq.mode },
          options: storeOptions,
          doneToday,
        });
      }
      const { item, options, claimed } = picked;
      if ("busy" in claimed) {
        await recordScannerHeartbeat(host, `Chờ lượt "${claimed.busy}" chạy xong`);
        return Response.json({ status: "busy", keyword: claimed.busy });
      }
      if (options.crawlOnly) {
        await recordScannerHeartbeat(host, `${waitNote} — quét trước Amazon "${item.keyword}"`);
        return Response.json({ status: "job", crawlOnly: true, runId: claimed.runId, keyword: item.keyword, options, doneToday });
      }
      // Đã nhận thì bỏ mốc "đưa lên đầu" (lượt hỏng giữa chừng không bị lấy lại mãi)
      if (item.priorityAt) await prioritizeWatchItems(item.teamId, [item.id], false).catch(() => {});
      await recordScannerHeartbeat(host, `Đang quét "${item.keyword}"`);
      // Kết quả kiểm tra chủ đề của lượt trước — máy quét không hỏi AI lại cho ASIN đã có (lỗi thì gửi rỗng)
      const knownRelevance = await getKnownRelevance(item.teamId, item.keyword).catch(() => ({}));
      // Ca người dùng đã bấm X "Lạc đề" → máy quét đưa vào prompt kiểm tra chủ đề làm ví dụ
      const relevanceExamples = await getRelevanceExamples(item.teamId, item.keyword).catch(() => []);
      // Lần trước lỗi sau khi đã crawl xong Amazon → gửi lại kết quả search, máy quét chạy tiếp từ bước SellerSprite
      const resume = await getResumeHits(item.id).catch(() => null);
      return Response.json({
        status: "job",
        runId: claimed.runId,
        keyword: item.keyword,
        options,
        knownRelevance,
        relevanceExamples,
        resumeHits: resume?.hits,
        resumeHitsAt: resume?.at,
        doneToday,
      });
    }

    if (body.action === "h10-metrics") {
      // Bù sales Helium 10 cho ASIN SellerSprite thiếu — cookie H10 chỉ dùng ở server, không gửi xuống máy quét
      const asins = Array.isArray(body.asins) ? body.asins.filter((a): a is string => typeof a === "string" && ASIN_RE.test(a)) : [];
      if (asins.length === 0 || asins.length > H10_ASINS_PER_REQUEST) {
        throw new ApiError(`Cần 1–${H10_ASINS_PER_REQUEST} ASIN hợp lệ.`, 400);
      }
      try {
        return Response.json({ results: await fetchH10SalesDirect(asins, { allowDedicated: body.dedicated === true }) });
      } catch (error) {
        if (error instanceof H10UnavailableError) throw new ApiError(`Helium 10 không dùng được: ${error.message}`, 409);
        throw error;
      }
    }

    if (body.action === "classify-cache-get" || body.action === "classify-cache-save") {
      const productType = typeof body.productType === "string" ? body.productType.trim().toLowerCase().slice(0, 80) : "";
      if (body.action === "classify-cache-get") {
        const asins = Array.isArray(body.asins) ? body.asins.filter((a): a is string => typeof a === "string" && ASIN_RE.test(a)) : [];
        if (asins.length > CLASSIFICATION_CACHE_BATCH) throw new ApiError(`Tối đa ${CLASSIFICATION_CACHE_BATCH} ASIN.`, 400);
        return Response.json({ entries: await dbClassificationCache.get(asins, productType) });
      }
      const entries = (Array.isArray(body.entries) ? body.entries : [])
        .slice(0, CLASSIFICATION_CACHE_BATCH)
        .filter(
          (e): e is ClassificationCacheEntry =>
            !!e &&
            typeof e === "object" &&
            typeof (e as ClassificationCacheEntry).asin === "string" &&
            typeof (e as ClassificationCacheEntry).title === "string" &&
            !!(e as ClassificationCacheEntry).classification &&
            typeof (e as ClassificationCacheEntry).classification === "object",
        );
      await dbClassificationCache.save(entries, productType);
      return Response.json({ ok: true, saved: entries.length });
    }

    // Bộ nhớ SellerSprite theo ASIN (máy quét không có DB) — lib/niche-research/sellersprite-cache.ts
    if (body.action === "ss-cache-get") {
      const asins = Array.isArray(body.asins) ? body.asins.filter((a): a is string => typeof a === "string" && ASIN_RE.test(a)) : [];
      if (asins.length > SS_CACHE_BATCH) throw new ApiError(`Tối đa ${SS_CACHE_BATCH} ASIN.`, 400);
      const kind = body.kind === "keywords" ? "keywords" : "metrics";
      const maxAge = Math.max(0, Math.min(30, Number(body.maxAgeDays) || 0));
      return Response.json({ entries: await dbSellerSpriteCache.get(asins, kind, maxAge) });
    }
    if (body.action === "ss-cache-save") {
      const entries = (Array.isArray(body.entries) ? body.entries : [])
        .slice(0, SS_CACHE_BATCH)
        .filter(
          (e): e is SellerSpriteCacheEntry =>
            !!e &&
            typeof e === "object" &&
            typeof (e as SellerSpriteCacheEntry).asin === "string" &&
            ASIN_RE.test((e as SellerSpriteCacheEntry).asin) &&
            ((e as SellerSpriteCacheEntry).kind === "metrics" || (e as SellerSpriteCacheEntry).kind === "keywords"),
        );
      await dbSellerSpriteCache.save(entries);
      return Response.json({ ok: true, saved: entries.length });
    }

    // Nhịp gọi SellerSprite chung mọi luồng: máy quét xin suất trước mỗi lượt gọi — lib/niche-research/sellersprite-pace.ts
    if (body.action === "ss-pace") {
      const calls = Math.max(1, Math.min(20, Math.round(Number(body.calls) || 1)));
      return Response.json({ waitMs: await dbSellerSpritePacer(calls) });
    }

    if (body.action === "wake") {
      // Máy quét hỏi mỗi lần cron khởi động (2 phút/lần): đang tạm dừng trên web không, vừa bấm "Chạy lại" lúc nào
      const settings = await getScannerSettings();
      return Response.json({ paused: settings.paused, resumedAt: settings.resumedAt });
    }

    if (body.action === "token") {
      // Chỉ làm mới khi máy quét báo đúng token đang dùng đã hỏng (tránh làm mới dồn dập)
      const expired = typeof body.expiredToken === "string" ? body.expiredToken : "";
      const token = expired ? await refreshSellerSpriteExtensionToken(expired) : await getSellerSpriteExtensionToken();
      return Response.json({ token });
    }

    if (body.action === "snapshots") {
      const items = Array.isArray(body.items) ? body.items.slice(0, MAX_SNAPSHOTS_PER_REQUEST) : [];
      const runId = typeof body.runId === "string" && /^[0-9a-f-]{36}$/i.test(body.runId) ? body.runId : null;
      let saved = 0;
      let skipped = 0;
      for (const raw of items as Array<{ asin?: unknown; kind?: unknown; data?: unknown }>) {
        const asin = typeof raw?.asin === "string" ? raw.asin : "";
        const kind = raw?.kind === "page" || raw?.kind === "card" ? raw.kind : null;
        const data = typeof raw?.data === "string" ? raw.data : "";
        if (!ASIN_RE.test(asin) || !kind || !data || data.length > MAX_SNAPSHOT_BASE64) {
          skipped += 1;
          continue;
        }
        const result = await saveSnapshot({ asin, kind, runId, image: Buffer.from(data, "base64") }).catch((e) => {
          console.warn(`[niche-scanner] Không lưu được ảnh ${kind} ${asin}:`, e instanceof Error ? e.message : e);
          return "skipped" as const;
        });
        if (result === "saved") saved += 1;
        else skipped += 1;
      }
      return Response.json({ saved, skipped });
    }

    if (body.action === "shots-claim") {
      // Team chỉ dùng ảnh ô search: chỉ giao việc chụp trang sản phẩm khi máy quét bật rõ (--with-shots)
      if (body.withShots !== true) {
        return Response.json({ status: "done", reason: "disabled", done: 0 });
      }
      const [done, limitTonight] = await Promise.all([countPageShotsTonight(), pageShotsLimitTonight()]);
      const remaining = limitTonight - done;
      if (remaining <= 0) {
        await recordScannerHeartbeat(host, `Đủ ${limitTonight} ảnh trang sản phẩm đêm nay`);
        return Response.json({ status: "done", reason: "quota", done });
      }
      const limit = Math.min(Number(body.limit) || 20, 50, remaining);
      const exclude = Array.isArray(body.exclude)
        ? body.exclude.filter((a): a is string => typeof a === "string" && ASIN_RE.test(a)).slice(0, 5000)
        : [];
      const asins = await listPageShotCandidates(limit, exclude);
      if (asins.length === 0) {
        await recordScannerHeartbeat(host, "Không còn ASIN cần chụp trang");
        return Response.json({ status: "done", reason: "nothing", done });
      }
      await recordScannerHeartbeat(host, `Đang chụp trang sản phẩm (${done}/${limitTonight} đêm nay)`);
      return Response.json({ status: "job", asins, done, remaining });
    }

    if (body.action === "shots-captcha") {
      await recordShotsCaptcha();
      await recordScannerHeartbeat(host, "Amazon hiện captcha khi chụp — dừng chụp, đêm sau giảm một nửa");
      return Response.json({ ok: true });
    }

    if (body.action === "shots-skip") {
      const items = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
      await markSnapshotSkips(
        (items as Array<{ asin?: unknown; reason?: unknown }>)
          .filter((i) => typeof i?.asin === "string" && ASIN_RE.test(i.asin))
          .map((i) => ({ asin: i.asin as string, reason: typeof i.reason === "string" ? i.reason : "" })),
      );
      return Response.json({ ok: true });
    }

    if (body.action === "nr-complete" || body.action === "nr-fail") {
      const nrRun = body.runId ? await getNrRunNode(String(body.runId)) : null;
      if (!nrRun) throw new ApiError("Không tìm thấy lượt New Releases.", 404);
      if (nrRun.status !== "running") return Response.json({ ok: false, reason: "not_running" });
      if (body.action === "nr-complete") {
        const rows = validRows(body.rows);
        const totalFound = Math.max(rows.length, Math.min(1000, Number(body.totalFound) || 0));
        const excluded = body.excluded && typeof body.excluded === "object" ? (body.excluded as Record<string, number>) : {};
        const progress = typeof body.progress === "string" ? body.progress.slice(0, 300) : `${rows.length} ASIN`;
        await completeNrRun(nrRun.id, { rows, totalFound, excluded, progress, log: asLog(body.log), aiUsage: parseAiUsage(body.aiUsage) });
        await clearSellerSpriteBlockStreak().catch(() => {});
        await recordScannerHeartbeat(host, `Xong New Releases (${rows.length}/${totalFound} ASIN POD)`);
      } else {
        const message = typeof body.error === "string" && body.error ? body.error : "Máy quét báo lỗi không rõ.";
        if (isSellerSpriteBlockError(message)) await noteSellerSpriteBlocked(message);
        await failNrRun(nrRun.id, message, asLog(body.log), parseAiUsage(body.aiUsage));
        await recordScannerHeartbeat(host, `New Releases lỗi: ${message.slice(0, 120)}`);
      }
      return Response.json({ ok: true });
    }

    const run = body.runId ? await getRemoteRun(String(body.runId)) : null;
    if (!run) throw new ApiError("Không tìm thấy lượt của máy quét.", 404);

    // Tiến độ giữa lượt (máy quét gửi bước "1/4 …" → "4/4 …", tối đa ~1 lần/10 giây) — cho hàng chờ quét trên web
    if (body.action === "progress") {
      const message = typeof body.message === "string" ? body.message.trim().slice(0, 300) : "";
      if (message) await updateRunProgress(run.id, message);
      return Response.json({ ok: true });
    }

    // Bước Amazon xong (lượt chỉ quét trước): lưu kết quả search, lượt thành "chờ SellerSprite" trong lịch sử
    if (body.action === "crawled") {
      const searchHits = sanitizeResumeHits(body.searchHits);
      if (run.watch_item_id && searchHits.length) {
        await saveResumeHits(run.watch_item_id, searchHits);
        const asins = new Set(searchHits.map((h) => h.asin)).size;
        await markRunCrawled(run.id, {
          asinCount: asins,
          progress: `Amazon: ${asins} ASIN — chờ SellerSprite`,
          log: asLog(body.log),
          watchItemId: run.watch_item_id,
        });
      } else {
        await deleteCrawlOnlyRun(run.id);
      }
      await recordScannerHeartbeat(host, `Quét trước "${run.seed_keyword}": lưu ${searchHits.length} lượt hiển thị`);
      return Response.json({ ok: true, saved: searchHits.length });
    }

    if (body.action === "complete") {
      const rows = validRows(body.rows);
      const progress = typeof body.progress === "string" ? body.progress.slice(0, 300) : `${rows.length} ASIN`;
      const storeName = typeof body.storeName === "string" && body.storeName.trim() ? body.storeName.trim().slice(0, 120) : null;
      await completeRun(run.id, rows, progress, asLog(body.log), run.watch_item_id, parseAiUsage(body.aiUsage), storeName);
      await clearSellerSpriteBlockStreak().catch(() => {});
      if (run.watch_item_id) await clearResumeHits(run.watch_item_id).catch(() => {});
      // ASIN chưa có số liệu bán nhưng đáng tra H10 ban đêm (máy quét bản cũ không gửi)
      if (Array.isArray(body.backfill) && body.backfill.length) {
        await queueH10Backfill({
          teamId: run.team_id,
          keyword: run.seed_keyword,
          productType: run.options?.productType ?? null,
          candidates: body.backfill as H10BackfillCandidate[],
        }).catch((e) => console.warn("[niche-scanner] Không xếp hàng H10 bù được:", e instanceof Error ? e.message : e));
      }
      await recordScannerHeartbeat(host, `Xong 1 ngách (${rows.length} ASIN)`);
      return Response.json({ ok: true });
    }

    if (body.action === "fail") {
      const message = typeof body.error === "string" && body.error ? body.error : "Máy quét báo lỗi không rõ.";
      // Lượt chỉ quét trước Amazon lỗi (Amazon chậm/chặn): bỏ lượt giữ chỗ, ngách vẫn tới hạn như cũ
      if (run.options?.crawlOnly) {
        await deleteCrawlOnlyRun(run.id);
        await recordScannerHeartbeat(host, `Quét trước lỗi: ${message}`);
        return Response.json({ ok: true });
      }
      // SellerSprite chặn → mọi luồng nghỉ; ngách này quét lại ngay khi hết nghỉ (không đợi ~20 giờ như lỗi thường)
      const ssBlock = isSellerSpriteBlockError(message) ? await noteSellerSpriteBlocked(message) : null;
      // Bước Amazon đã xong (máy quét gửi lại kết quả search, hoặc lượt chạy tiếp từ kết quả đã giữ): không phải lỗi —
      // giữ kết quả search, lượt thành "chờ SellerSprite"; ngách vẫn tới hạn, hết chặn thì chạy tiếp từ bước SellerSprite
      const blockedHits = ssBlock && run.watch_item_id ? sanitizeResumeHits(body.searchHits) : [];
      const kept = ssBlock && run.watch_item_id
        ? blockedHits.length
          ? (await saveResumeHits(run.watch_item_id, blockedHits), blockedHits)
          : (await getResumeHits(run.watch_item_id).catch(() => null))?.hits ?? []
        : [];
      if (ssBlock && kept.length) {
        const asins = new Set(kept.map((h) => h.asin)).size;
        await markRunCrawled(run.id, {
          asinCount: asins,
          progress: `Amazon: ${asins} ASIN — chờ SellerSprite (đang chặn)`,
          log: asLog(body.log),
          aiUsage: parseAiUsage(body.aiUsage),
          watchItemId: run.watch_item_id,
        });
        await recordScannerHeartbeat(host, `SellerSprite chặn — giữ ${asins} ASIN Amazon của "${run.seed_keyword}", chờ SellerSprite`);
        return Response.json({ ok: true });
      }
      const retryAt = ssBlock ? new Date(Date.parse(ssBlock.until) + 60_000) : undefined;
      await failRun(run.id, message, asLog(body.log), run.watch_item_id, parseAiUsage(body.aiUsage), retryAt);
      // Lỗi sau khi đã crawl xong Amazon → giữ kết quả search, lần quét lại không crawl lại Amazon
      const searchHits = sanitizeResumeHits(body.searchHits);
      if (run.watch_item_id && searchHits.length) {
        await saveResumeHits(run.watch_item_id, searchHits).catch((e) =>
          console.warn("[niche-scanner] Không giữ được kết quả search:", e instanceof Error ? e.message : e),
        );
      }
      await recordScannerHeartbeat(host, `Lỗi: ${message}`);
      return Response.json({ ok: true });
    }

    throw new ApiError("action không hợp lệ.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Máy quét: xử lý thất bại.", 500);
  }
}
