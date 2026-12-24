// Lưu / đọc lượt nghiên cứu ngách và chạy lượt crawl ở nền (route gọi qua `after`, client hỏi lại tiến độ).
import "server-only";

import { getDatabaseClient } from "../db";
import { businessModelLabel, summarizeRun } from "./aggregate";
import { trackAiUsage, type AiUsage } from "./ai-usage";
import { DEFAULT_FILTERS, describeExcluded, type ResearchFilters } from "./filters";
import { applyCachedChildSales, enqueueChildSales, lookupBatchChildSalesNow } from "./child-sales";
import { queueH10Backfill } from "./h10-backfill";
import { carriedRows } from "./merge-scans";
import { runNicheResearch, type NicheResearchOptions } from "./pipeline";
import { NETWORK_ERROR_RE, NETWORK_RETRY_MINUTES } from "./watch";
import { finishScanRequest } from "./scan-requests";
import { finishStoreRequest } from "./store-requests";
import { recordWatchRun } from "./watch-store";
import { recordScanHistory, warnHistory } from "./market-history";
import type { SearchSort } from "./amazon-search";
import type { NicheResearchRow } from "./types";
import type { KnownRelevance } from "./relevance";
import { getRelevanceExamples, getUserRelevance } from "./relevance-feedback";

/** crawled = đã quét xong trang search Amazon, chờ SellerSprite (kết quả search nằm ở niche_watch_resume_hits). */
export type NicheRunStatus = "queued" | "running" | "completed" | "failed" | "crawled";

export interface NicheRunOptions {
  maxPages: number;
  sorts: SearchSort[];
  keywordTop: number;
  /** Lượt cũ (trước khi có bộ lọc) không có trường này = không lọc. */
  filters?: ResearchFilters;
  /** Phôi (ornament, mug…) để AI phân loại đúng loại sản phẩm; trống = ornament. */
  productType?: string;
  /** Lượt máy quét chỉ quét trước Amazon, lưu kết quả search chờ SellerSprite (xoá khi xong). */
  crawlOnly?: boolean;
  /** Keyword trùng nghĩa đã gộp vào keyword này (daddy/father ornament → dad ornament): search thêm rồi gộp ASIN. */
  searchVariants?: string[];
}

export interface NicheRun {
  id: string;
  seedKeyword: string;
  options: NicheRunOptions;
  status: NicheRunStatus;
  progress: string;
  log: string[];
  asinCount: number;
  error: string | null;
  createdBy: string;
  /** Lượt do danh sách theo dõi tạo (tự động hoặc bấm "Chạy ngay"). */
  watchItemId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface RunRow {
  id: string;
  seed_keyword: string;
  options: NicheRunOptions;
  status: NicheRunStatus;
  progress: string;
  log: string[];
  asin_count: number;
  error: string | null;
  created_by: string;
  watch_item_id: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

/** Đang có lượt khác chạy — route trả 409 kèm thông báo này cho người dùng. */
export class NicheRunBusyError extends Error {}

const LOG_LIMIT = 60;
/**
 * Lượt "running" quá lâu nghĩa là server đã khởi động lại giữa chừng → coi như hỏng để mở khoá. 150 phút: ngách gộp nhiều
 * keyword trùng nghĩa (grandpa ← 9 keyword) search từng keyword đủ trang, có khi chạy hơn 90 phút.
 */
const STALE_RUN_MINUTES = 150;

function toRun(row: RunRow): NicheRun {
  return {
    id: row.id,
    seedKeyword: row.seed_keyword,
    options: row.options,
    status: row.status,
    progress: row.progress,
    log: row.log ?? [],
    asinCount: row.asin_count,
    error: row.error,
    createdBy: row.created_by,
    watchItemId: row.watch_item_id ?? null,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

const staleCheckedAt = new Map<string, number>();
const STALE_CHECK_INTERVAL_MS = 60_000;

async function markStaleRuns(teamId: string) {
  const now = Date.now();
  if (now - (staleCheckedAt.get(teamId) ?? 0) < STALE_CHECK_INTERVAL_MS) return;
  staleCheckedAt.set(teamId, now);
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_research_runs
    SET status = 'failed', error = 'Lượt chạy bị gián đoạn (server khởi động lại).', finished_at = NOW()
    WHERE team_id = ${teamId} AND NOT (COALESCE(options, '{}'::jsonb) ? 'store') AND status IN ('queued', 'running')
      AND created_at < NOW() - make_interval(mins => ${STALE_RUN_MINUTES})
  `;
}

export async function listNicheRuns(teamId: string, limit = 30): Promise<NicheRun[]> {
  await markStaleRuns(teamId);
  const sql = await getDatabaseClient();
  const rows = await sql<RunRow[]>`
    SELECT id, seed_keyword, options, status, progress,
           CASE WHEN status IN ('queued', 'running') THEN log ELSE '[]'::jsonb END AS log,
           asin_count, error, created_by, watch_item_id, created_at, started_at, finished_at
    FROM niche_research_runs
    WHERE team_id = ${teamId} AND NOT (COALESCE(options, '{}'::jsonb) ? 'store')
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows.map(toRun);
}

export async function getNicheRun(teamId: string, runId: string): Promise<NicheRun | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<RunRow[]>`
    SELECT * FROM niche_research_runs WHERE team_id = ${teamId} AND id = ${runId}
  `;
  return rows[0] ? toRun(rows[0]) : null;
}

/** `includeOffTopic`: lấy cả ASIN AI đã loại vì lạc đề keyword (mặc định bỏ — không tính vào ngách). */
export async function getNicheRunItems(runId: string, options: { includeOffTopic?: boolean } = {}): Promise<NicheResearchRow[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ data: NicheResearchRow }[]>`
    SELECT data FROM niche_research_items WHERE run_id = ${runId} ORDER BY monthly_sales DESC NULLS LAST
  `;
  const all = rows.map((r) => r.data);
  return options.includeOffTopic ? all : all.filter((r) => !r.offTopic);
}

/**
 * Kết quả kiểm tra chủ đề của lượt xong gần nhất cùng keyword (mức chấm + phiên bản bộ luật) — quét lại dùng lại theo ASIN,
 * không hỏi AI lần hai. Chỉ đọc vài trường nhỏ trong data của một lượt (vài trăm dòng).
 */
export async function getKnownRelevance(teamId: string, keyword: string): Promise<KnownRelevance> {
  const sql = await getDatabaseClient();
  const rows = await sql<
    { asin: string; off_topic: boolean | null; title: string | null; niche: string | null; level: string | null; version: number | null }[]
  >`
    SELECT i.asin, (i.data->>'offTopic')::boolean AS off_topic, i.niche, i.data->>'relevance' AS level,
           (i.data->>'relevanceVersion')::int AS version,
           COALESCE(NULLIF(i.data->'metrics'->>'title', ''), i.data->'hit'->>'title') AS title
    FROM niche_research_items i
    WHERE i.run_id = (
      SELECT id FROM niche_research_runs
      WHERE team_id = ${teamId} AND NOT (COALESCE(options, '{}'::jsonb) ? 'store') AND seed_keyword = ${keyword} AND status = 'completed'
      ORDER BY finished_at DESC NULLS LAST LIMIT 1
    )
  `;
  const known: KnownRelevance = {};
  // offTopic NULL = lúc đó AI kiểm tra chủ đề lỗi → chưa có kết quả, để AI hỏi lại
  for (const r of rows) {
    if (r.off_topic == null || !r.title) continue;
    known[r.asin] = {
      offTopic: r.off_topic,
      title: r.title,
      niche: r.niche,
      ...(r.level === "exact" || r.level === "close" || r.level === "off" ? { level: r.level } : {}),
      ...(r.version != null ? { version: r.version } : {}),
    };
  }
  // ASIN người dùng bấm X "Lạc đề" — luôn thắng kết luận AI
  Object.assign(known, await getUserRelevance(teamId, keyword).catch(() => ({})));
  return known;
}

export async function deleteNicheRun(teamId: string, runId: string) {
  const sql = await getDatabaseClient();
  await sql`
    DELETE FROM niche_research_runs
    WHERE team_id = ${teamId} AND NOT (COALESCE(options, '{}'::jsonb) ? 'store') AND id = ${runId} AND status NOT IN ('queued', 'running')
  `;
}

/**
 * Tạo lượt mới và trả về hàm chạy nền. Mỗi team chỉ một lượt chạy cùng lúc: crawl Amazon dồn dập
 * dễ bị captcha, và SellerSprite dùng chung một tài khoản.
 */
export async function startNicheRun(input: {
  teamId: string;
  actorId: string;
  seedKeyword: string;
  options: NicheRunOptions;
  watchItemId?: string;
}): Promise<{ runId: string; execute: () => Promise<void> }> {
  await markStaleRuns(input.teamId);
  const sql = await getDatabaseClient();
  const busy = await sql<{ seed_keyword: string }[]>`
    SELECT seed_keyword FROM niche_research_runs
    WHERE team_id = ${input.teamId} AND status IN ('queued', 'running') LIMIT 1
  `;
  if (busy[0]) {
    throw new NicheRunBusyError(`Đang có lượt "${busy[0].seed_keyword}" chạy. Đợi lượt đó xong rồi chạy tiếp.`);
  }
  // Ngách theo dõi đã gộp keyword trùng nghĩa (merged_into): lượt chạy tay cũng search thêm các keyword đó
  if (input.watchItemId && !input.options.searchVariants) {
    const variants = await sql<{ keyword: string }[]>`
      SELECT keyword FROM niche_watch_items
      WHERE team_id = ${input.teamId} AND NOT active AND lower(merged_into) = lower(${input.seedKeyword}) ORDER BY keyword
    `;
    if (variants.length) input = { ...input, options: { ...input.options, searchVariants: variants.map((v) => v.keyword) } };
  }
  const [created] = await sql<{ id: string }[]>`
    INSERT INTO niche_research_runs (team_id, seed_keyword, options, created_by, watch_item_id)
    VALUES (${input.teamId}, ${input.seedKeyword}, ${sql.json(JSON.parse(JSON.stringify(input.options)))}, ${input.actorId},
            ${input.watchItemId ?? null})
    RETURNING id
  `;
  const runId = created.id;

  const execute = async () => {
    const log: string[] = [];
    let lastWrite = 0;
    const onProgress = (message: string) => {
      log.push(`[${new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}] ${message}`);
      if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT);
      // Ghi DB tối đa ~1 lần/giây để không dội update khi log dày
      const now = Date.now();
      if (now - lastWrite < 1000) return;
      lastWrite = now;
      void sql`
        UPDATE niche_research_runs SET progress = ${message}, log = ${sql.json(log)} WHERE id = ${runId}
      `.catch(() => {});
    };

    const aiUsage: AiUsage = {};
    const usageOrNull = () => (Object.keys(aiUsage).length ? aiUsage : null);
    try {
      await sql`UPDATE niche_research_runs SET status = 'running', started_at = NOW() WHERE id = ${runId}`;
      const pipelineOptions: NicheResearchOptions = {
        seedKeyword: input.seedKeyword,
        maxPages: input.options.maxPages,
        sorts: input.options.sorts,
        keywordTop: input.options.keywordTop,
        filters: input.options.filters ?? DEFAULT_FILTERS,
        productType: input.options.productType,
        searchVariants: input.options.searchVariants,
        knownRelevance: await getKnownRelevance(input.teamId, input.seedKeyword).catch(() => undefined),
        relevanceExamples: await getRelevanceExamples(input.teamId, input.seedKeyword).catch(() => []),
        onProgress,
      };
      const { rows, totalFound, excluded, backfill } = await trackAiUsage(aiUsage, () => runNicheResearch(pipelineOptions));
      onProgress("Lưu kết quả…");
      const summary = `Giữ ${rows.length}/${totalFound} ASIN — ${describeExcluded(excluded, pipelineOptions.filters!)}`;
      onProgress(summary);
      await completeRun(runId, rows, summary, log, input.watchItemId, usageOrNull());
      if (backfill.length) {
        await queueH10Backfill({
          teamId: input.teamId,
          keyword: input.seedKeyword,
          productType: input.options.productType ?? null,
          candidates: backfill,
        }).catch(() => {});
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.push(`Lỗi: ${message}`);
      await failRun(runId, message, log, input.watchItemId, usageOrNull());
    }
  };

  return { runId, execute };
}

/** ASIN của lần quét xong ngay trước đó mà lần này không gặp (kết quả ngách = gộp 2 lần quét gần nhất). */
export async function rowsFromPreviousScan(watchItemId: string, runId: string, rows: NicheResearchRow[]): Promise<NicheResearchRow[]> {
  const sql = await getDatabaseClient();
  const [previous] = await sql<{ id: string; at: Date }[]>`
    SELECT id, COALESCE(finished_at, created_at) AS at FROM niche_research_runs
    WHERE id <> ${runId} AND status = 'completed'
      AND (watch_item_id = ${watchItemId} OR id = (SELECT last_run_id FROM niche_watch_items WHERE id = ${watchItemId}))
    ORDER BY created_at DESC LIMIT 1
  `;
  if (!previous) return [];
  return carriedRows(rows, await getNicheRunItems(previous.id, { includeOffTopic: true }), previous.at);
}

/** Lưu kết quả một lượt đã chạy xong (dùng cho cả lượt chạy trên server lẫn máy quét từ xa). */
export async function completeRun(
  runId: string,
  scannedRows: NicheResearchRow[],
  progress: string,
  log: string[],
  watchItemId?: string | null,
  aiUsage?: AiUsage | null,
  storeName?: string | null,
) {
  const sql = await getDatabaseClient();
  // Sales riêng ASIN: số con Xray còn mới thì áp luôn (sửa `rows` tại chỗ), ASIN còn thiếu thì đưa vào hàng chờ sau khi lưu.
  // Lỗi ở đây (vd bảng chưa migrate) không được làm hỏng việc lưu lượt.
  const applied = await applyCachedChildSales(scannedRows).catch((error) => {
    console.warn("[Sales riêng ASIN] không áp được số con:", error instanceof Error ? error.message : String(error));
    return 0;
  });
  if (applied) log.push(`Sales riêng ASIN: dùng lại số con đã tra cho ${applied} ASIN nhiều biến thể`);
  // Nếu là Yêu cầu quét hoặc Quét Store: gọi Xray tra ngay tối đa 50 ASIN (~1 request) để có số riêng luôn khi xong
  const isImmediateRequest = watchItemId
    ? (
        await sql<Array<{ id: string }>>`
          SELECT id FROM niche_scan_requests WHERE watch_item_id = ${watchItemId} AND status = 'open' LIMIT 1
        `.catch(() => [])
      ).length > 0
    : true;
  if (isImmediateRequest) {
    const nowRes = await lookupBatchChildSalesNow(scannedRows, { maxAsins: 50 }).catch((error) => {
      console.warn("[Sales riêng ASIN] Xray ngay lúc xong yêu cầu lỗi:", error instanceof Error ? error.message : String(error));
      return { checked: 0, applied: 0 };
    });
    if (nowRes.applied > 0) {
      log.push(`Sales riêng ASIN (Yêu cầu): Xray tra ngay ${nowRes.applied}/${nowRes.checked} ASIN`);
    }
  }
  const carried = watchItemId
    ? await rowsFromPreviousScan(watchItemId, runId, scannedRows).catch((error) => {
        console.warn("[Gộp 2 lần quét] lỗi, chỉ lưu lần này:", error instanceof Error ? error.message : String(error));
        return [];
      })
    : [];
  if (carried.length) log.push(`Gộp lần quét trước: thêm ${carried.length} ASIN lần này không gặp`);
  const rows = [...scannedRows, ...carried];
  await saveItems(runId, rows);
  // Lịch sử theo ngày + hàng chờ Xray chỉ tính ASIN thật sự gặp ở lần quét này
  await recordScanHistory(sql, scannedRows).catch(warnHistory("lượt quét ngách"));
  await sql`
    UPDATE niche_research_runs
    SET status = 'completed', asin_count = ${rows.filter((r) => !r.offTopic).length}, progress = ${progress},
        seed_keyword = COALESCE(${storeName ?? null}, seed_keyword),
        ai_usage = ${aiUsage ? sql.json(aiUsage) : null},
        log = ${sql.json(log.slice(-LOG_LIMIT))}, finished_at = NOW(), error = NULL,
        summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(rows))))}
    WHERE id = ${runId}
  `;
  let fromRequest = false;
  if (watchItemId) {
    await recordWatchRun(watchItemId, runId, "completed", null, scannedRows.filter((r) => !r.offTopic).length).catch(() => {});
    fromRequest = await finishScanRequest(watchItemId, runId, {
      status: "completed",
      asinCount: rows.filter((r) => !r.offTopic).length,
    }).catch(() => false);
    // Lượt "chờ SellerSprite" của ngách đã được lượt đầy đủ này thay
    await clearCrawledRuns(watchItemId).catch(() => {});
  } else {
    fromRequest = await finishStoreRequest(runId, {
      status: "completed",
      asinCount: rows.filter((r) => !r.offTopic).length,
      storeName,
    }).catch(() => false);
  }
  await enqueueChildSales(
    scannedRows,
    watchItemId ? { fromRequest } : { fromRequest, maxAsins: 40, minGroupSales: 50 },
  ).catch((error) => {
    console.warn("[Sales riêng ASIN] không đưa vào hàng chờ được:", error instanceof Error ? error.message : String(error));
  });
}

export async function failRun(
  runId: string,
  message: string,
  log: string[],
  watchItemId?: string | null,
  aiUsage?: AiUsage | null,
  /** Quét lại ngách lúc này (vd hết giờ nghỉ SellerSprite); không truyền thì lỗi mạng ~10 phút, lỗi khác ~20 giờ. */
  retryAtOverride?: Date,
) {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_research_runs
    SET status = 'failed', error = ${message.slice(0, 2000)}, ai_usage = ${aiUsage ? sql.json(aiUsage) : null}, log = ${sql.json(log.slice(-LOG_LIMIT))}, finished_at = NOW()
    WHERE id = ${runId}
  `.catch(() => {});
  // Lỗi mạng (không phải bị chặn) → quét lại sau vài phút
  const retryAt =
    retryAtOverride ?? (NETWORK_ERROR_RE.test(message) ? new Date(Date.now() + NETWORK_RETRY_MINUTES * 60_000) : null);
  if (watchItemId) {
    await recordWatchRun(watchItemId, runId, "failed", retryAt).catch(() => {});
    await finishScanRequest(watchItemId, runId, { status: "failed", error: message, willRetry: retryAt != null }).catch(() => {});
  } else {
    await finishStoreRequest(runId, { status: "failed", error: message, willRetry: retryAt != null }).catch(() => {});
  }
}

/**
 * Máy quét từ xa nhận việc: tạo lượt "running" cho keyword theo dõi. Team đang có lượt chạy dở (vd ai đó bấm
 * "Quét ngay") thì báo bận — mỗi team chỉ một lượt cùng lúc (Amazon / SellerSprite dùng chung).
 */
/**
 * Số lượt chạy cùng lúc tối đa (mỗi luồng máy quét = 1 IP: mạng nhà + từng proxy). Trước 04/12/2026 chỉ 1 lượt
 * → ~13 ngách/giờ, không kịp quét lại ~1.300 ngách mỗi tuần.
 */
const MAX_PARALLEL_RUNS = Math.max(1, Number(process.env.NICHE_SCANNER_MAX_PARALLEL) || 4);

/** Chạy `fn` khi giữ khoá Postgres chung: 2 luồng xin việc cùng lúc không nhận trùng 1 ngách. */
export async function withRemoteClaimLock<T>(fn: () => Promise<T>): Promise<T> {
  const sql = await getDatabaseClient();
  let result!: T;
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('niche-remote-claim'))`;
    result = await fn();
  });
  return result;
}

/**
 * Lượt "đang chạy" của chính luồng đang xin việc là lượt mồ côi: mỗi luồng chỉ chạy 1 lượt mỗi lúc, và chỉ xin việc
 * khi đã xong lượt trước — còn lượt cũ nghĩa là tiến trình luồng đã chết giữa chừng (khởi động lại, mất điện…).
 * Báo lỗi ngay (quét lại sau ~10 phút) thay vì giữ chỗ chạy song song tới 90 phút (08/12/2026: 2 lượt mồ côi chặn
 * 2/4 luồng ~1,5 giờ). Lượt tạo trước khi có `scannerHost` không bị đụng.
 */
export async function failOrphanedRemoteRuns(scannerHost: string): Promise<string[]> {
  const sql = await getDatabaseClient();
  const orphans = await sql<{ id: string; seed_keyword: string; watch_item_id: string | null; log: string[]; crawl_only: boolean }[]>`
    SELECT id, seed_keyword, watch_item_id, log, (options ? 'crawlOnly') AS crawl_only FROM niche_research_runs
    WHERE status = 'running' AND created_by = 'watch-worker' AND options->>'scannerHost' = ${scannerHost}
  `;
  for (const run of orphans) {
    // Lượt chỉ quét trước Amazon: không phải lượt thật của ngách → xoá, ngách vẫn tới hạn như cũ
    if (run.crawl_only) {
      await deleteCrawlOnlyRun(run.id);
      continue;
    }
    await failRun(
      run.id,
      "Luồng máy quét khởi động lại giữa chừng (timeout) — quét lại sau ít phút.",
      run.log ?? [],
      run.watch_item_id,
    );
  }
  return orphans.map((r) => r.seed_keyword);
}

export async function claimRemoteRun(input: {
  teamId: string;
  watchItemId?: string | null;
  keyword: string;
  options: NicheRunOptions & { store?: { sellerId: string; mode: "quick" | "full" } };
  /** Luồng máy quét nhận lượt ("nceminipc/us2") — để nhận ra lượt mồ côi của luồng. */
  scannerHost?: string;
}): Promise<{ runId: string } | { busy: string }> {
  await markStaleRuns(input.teamId);
  const sql = await getDatabaseClient();
  const busy = await sql<{ seed_keyword: string }[]>`
    SELECT seed_keyword FROM niche_research_runs
    WHERE team_id = ${input.teamId} AND status IN ('queued', 'running')
    ORDER BY created_at
  `;
  if (busy.length >= MAX_PARALLEL_RUNS) return { busy: busy[0].seed_keyword };
  const [created] = await sql<{ id: string }[]>`
    INSERT INTO niche_research_runs
      (team_id, seed_keyword, options, status, progress, created_by, watch_item_id, started_at)
    VALUES (${input.teamId}, ${input.keyword},
            ${sql.json(JSON.parse(JSON.stringify({ ...input.options, scannerHost: input.scannerHost })))}, 'running',
            'Máy quét từ xa đang chạy…', 'watch-worker', ${input.watchItemId ?? null}, NOW())
    RETURNING id
  `;
  return { runId: created.id };
}

/**
 * Bước Amazon xong (quét trước khi SellerSprite chặn / đủ giới hạn giờ, hoặc SellerSprite chặn giữa lượt): lượt thành
 * "chờ SellerSprite" trong lịch sử. Kết quả search nằm ở niche_watch_resume_hits; ngách vẫn tới hạn như cũ (không
 * ghi trạng thái ngách) → khi SellerSprite tra được, máy quét lấy ngách có sẵn kết quả search trước, chạy tiếp từ
 * bước SellerSprite. Mỗi ngách chỉ giữ một lượt "chờ" mới nhất; lượt đầy đủ xong thì xoá (clearCrawledRuns).
 */
/** Tiến độ giữa lượt máy quét từ xa (chỉ lượt đang chạy). */
export async function updateRunProgress(runId: string, progress: string) {
  const sql = await getDatabaseClient();
  await sql`UPDATE niche_research_runs SET progress = ${progress.slice(0, 300)} WHERE id = ${runId} AND status = 'running'`;
}

export async function markRunCrawled(
  runId: string,
  input: { asinCount: number; progress: string; log?: string[]; aiUsage?: AiUsage | null; watchItemId?: string | null },
) {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_research_runs
    SET status = 'crawled', asin_count = ${input.asinCount}, progress = ${input.progress.slice(0, 300)}, error = NULL,
        ai_usage = ${input.aiUsage ? sql.json(input.aiUsage) : null},
        log = ${input.log ? sql.json(input.log.slice(-LOG_LIMIT)) : sql`log`}, finished_at = NOW()
    WHERE id = ${runId}
  `;
  if (input.watchItemId) await clearCrawledRuns(input.watchItemId, runId);
}

/** Xoá lượt "chờ SellerSprite" của ngách (trừ `keepRunId`). */
export async function clearCrawledRuns(watchItemId: string, keepRunId?: string) {
  const sql = await getDatabaseClient();
  await sql`
    DELETE FROM niche_research_runs
    WHERE watch_item_id = ${watchItemId} AND status = 'crawled' AND id IS DISTINCT FROM ${keepRunId ?? null}::uuid
  `;
}

/**
 * Lượt "chỉ quét trước Amazon" đang giữ chỗ mà hỏng (Amazon lỗi / luồng chết giữa chừng): xoá — không vào lịch sử,
 * không đổi trạng thái ngách.
 */
export async function deleteCrawlOnlyRun(runId: string) {
  const sql = await getDatabaseClient();
  await sql`DELETE FROM niche_research_runs WHERE id = ${runId} AND created_by = 'watch-worker' AND options ? 'crawlOnly'`;
}

/** Lượt đang chạy của máy quét từ xa (để nhận kết quả / báo lỗi đúng lượt, kèm keyword theo dõi). */
export async function getRemoteRun(runId: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<
    { id: string; status: string; watch_item_id: string | null; team_id: string; seed_keyword: string; options: NicheRunOptions | null }[]
  >`
    SELECT id, status, watch_item_id, team_id, seed_keyword, options
    FROM niche_research_runs WHERE id = ${runId} AND created_by = 'watch-worker'
  `;
  return rows[0] ?? null;
}

async function saveItems(runId: string, rows: NicheResearchRow[]) {
  const sql = await getDatabaseClient();
  const records = rows.map((row) => ({
    run_id: runId,
    asin: row.hit.asin,
    niche: row.classification?.niche ?? null,
    business_model: businessModelLabel(row),
    monthly_sales: row.metrics?.monthlySales != null ? Math.round(row.metrics.monthlySales) : null,
    data: JSON.parse(JSON.stringify(row)),
  }));
  for (let i = 0; i < records.length; i += 200) {
    await sql`
      INSERT INTO niche_research_items ${sql(records.slice(i, i + 200))}
      ON CONFLICT (run_id, asin) DO UPDATE
      SET niche = EXCLUDED.niche, business_model = EXCLUDED.business_model,
          monthly_sales = EXCLUDED.monthly_sales, data = EXCLUDED.data
    `;
  }
}

/** Nạp kết quả đã crawl bằng lệnh (file JSON) vào DB như một lượt đã xong — để xem trên web. */
export async function importNicheRun(input: {
  teamId: string;
  actorId: string;
  seedKeyword: string;
  crawledAt: Date;
  options: NicheRunOptions;
  rows: NicheResearchRow[];
  /** Dòng tóm tắt hiển thị trên web; mặc định "Nhập từ file: N ASIN". */
  summary?: string;
}) {
  const sql = await getDatabaseClient();
  const [created] = await sql<{ id: string }[]>`
    INSERT INTO niche_research_runs
      (team_id, seed_keyword, options, status, progress, asin_count, created_by, created_at, started_at, finished_at)
    VALUES (${input.teamId}, ${input.seedKeyword}, ${sql.json(JSON.parse(JSON.stringify(input.options)))}, 'completed',
            ${input.summary ?? `Nhập từ file: ${input.rows.length} ASIN`}, ${input.rows.length}, ${input.actorId},
            ${input.crawledAt}, ${input.crawledAt}, ${input.crawledAt})
    RETURNING id
  `;
  await saveItems(created.id, input.rows);
  await recordScanHistory(sql, input.rows, input.crawledAt).catch(warnHistory("nhập lượt từ file"));
  await sql`
    UPDATE niche_research_runs SET summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(input.rows))))}
    WHERE id = ${created.id}
  `;
  return created.id;
}
