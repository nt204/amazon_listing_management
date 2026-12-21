// Đọc / ghi quét Amazon "Hot New Releases" theo danh mục (bảng nr_categories, nr_runs, nr_items — migration 219).
// Máy quét xin việc qua /api/niche-research/worker (action "claim" kèm nr: true): danh mục tới hạn được giao TRƯỚC ngách.
import "server-only";

import { getDatabaseClient } from "../db";
import type { AiUsage } from "./ai-usage";
import type { ExcludedCounts } from "./filters";
import { newReleasesUrl } from "./new-releases";
import { recordScanHistory, warnHistory } from "./market-history";
import { salesBasis } from "./sales-basis";
import type { AsinMetrics, NicheResearchRow } from "./types";

const VN_OFFSET_MS = 7 * 3_600_000;
const NR_SCHEDULE_DAYS = new Set([1, 4]); // Thứ 2 (1) & Thứ 5 (4)
const NR_SCHEDULE_HOUR_VN = 4; // 04:30 sáng giờ VN (khung 4h30–7h30)
const NR_SCHEDULE_MINUTE_VN = 30;

/** Mốc lịch quét New Releases gần nhất đã qua: 04:30 sáng Thứ 2 hoặc Thứ 5 (giờ VN). */
export function nrScheduleCutoff(now: Date = new Date()): Date {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  for (let back = 0; back <= 7; back++) {
    const candidateVn = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() - back, NR_SCHEDULE_HOUR_VN, NR_SCHEDULE_MINUTE_VN, 0, 0));
    if (!NR_SCHEDULE_DAYS.has(candidateVn.getUTCDay())) continue;
    const utc = new Date(candidateVn.getTime() - VN_OFFSET_MS);
    if (utc.getTime() <= now.getTime()) return utc;
  }
  return now;
}

/** Mốc lịch quét New Releases kế tiếp sau một thời điểm cho trước. */
export function nextNrScheduleAt(after: Date): Date {
  const vn = new Date(after.getTime() + VN_OFFSET_MS);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const candidateVn = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() + ahead, NR_SCHEDULE_HOUR_VN, NR_SCHEDULE_MINUTE_VN, 0, 0));
    if (!NR_SCHEDULE_DAYS.has(candidateVn.getUTCDay())) continue;
    const utc = new Date(candidateVn.getTime() - VN_OFFSET_MS);
    if (utc.getTime() > after.getTime()) return utc;
  }
  return after;
}

/** Lượt lỗi được quét lại sau chừng này phút (Amazon chen trang xác nhận / mạng chập chờn hay tự hết). */
export const NR_FAILED_RETRY_MINUTES = 20;
/** Lỗi liền nhau từ chừng này lần trở lên (danh mục có vấn đề thật) → thưa ra NR_FAILED_SLOW_RETRY_HOURS. */
const NR_FAILED_SLOW_AFTER = 3;
const NR_FAILED_SLOW_RETRY_HOURS = 6;
/** Lượt "đang chạy" quá lâu = máy quét chết giữa chừng → coi là lỗi, nhả danh mục. */
const NR_ORPHAN_MINUTES = 45;

export interface NrCategory {
  nodeId: string;
  name: string;
  path: string;
  department: string;
  slug: string;
  url: string;
  sortOrder: number;
  podSalesHint: number;
  active: boolean;
  lastRunId: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  priorityAt: string | null;
  /** Lượt hoàn tất gần nhất: số ASIN trên list / số ASIN POD giữ lại. */
  totalFound: number | null;
  kept: number | null;
  /** Đang có lượt chạy (máy quét đang quét danh mục này). */
  running: boolean;
  /** Lần quét kế tiếp (04:30 sáng Thứ 2 hoặc Thứ 5 giờ VN sau lượt gần nhất); null = chưa quét lần nào. */
  nextDueAt: string | null;
}

interface CategoryRow {
  node_id: string;
  name: string;
  path: string;
  department: string;
  slug: string;
  sort_order: number;
  pod_sales_hint: number;
  active: boolean;
  last_run_id: string | null;
  last_run_at: Date | null;
  last_status: string | null;
  last_error: string | null;
  priority_at: Date | null;
  total_found: number | null;
  kept: number | null;
  running: boolean;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toCategory(r: CategoryRow): NrCategory {
  return {
    nodeId: r.node_id,
    name: r.name,
    path: r.path,
    department: r.department,
    slug: r.slug,
    url: newReleasesUrl(r.slug, r.node_id),
    sortOrder: r.sort_order,
    podSalesHint: r.pod_sales_hint,
    active: r.active,
    lastRunId: r.last_run_id,
    lastRunAt: iso(r.last_run_at),
    lastStatus: r.last_status,
    lastError: r.last_error,
    priorityAt: iso(r.priority_at),
    totalFound: r.total_found,
    kept: r.kept,
    running: r.running,
    nextDueAt: r.last_run_at ? nextNrScheduleAt(r.last_run_at).toISOString() : null,
  };
}

let nrDatesCache: { at: number; dates: string[] } | null = null;
const NR_DATES_CACHE_MS = 5 * 60 * 1000;

export async function listNrAvailableDates(): Promise<string[]> {
  if (nrDatesCache && Date.now() - nrDatesCache.at < NR_DATES_CACHE_MS) {
    return nrDatesCache.dates;
  }
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ d: string }>>`
    SELECT DISTINCT to_char((finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS d
    FROM nr_runs
    WHERE status = 'completed' AND finished_at IS NOT NULL
    ORDER BY d DESC
    LIMIT 180
  `;
  const dates = rows.map((r) => r.d);
  nrDatesCache = { at: Date.now(), dates };
  return dates;
}

export async function listNrCategories(date?: string): Promise<NrCategory[]> {
  const sql = await getDatabaseClient();
  const rows = date
    ? await sql<CategoryRow[]>`
        SELECT c.*,
          done.id AS last_run_id,
          done.finished_at AS last_run_at,
          CASE WHEN done.id IS NOT NULL THEN 'completed' ELSE NULL END AS last_status,
          done.total_found,
          done.kept,
          EXISTS (SELECT 1 FROM nr_runs r WHERE r.node_id = c.node_id AND r.status = 'running') AS running
        FROM nr_categories c
        LEFT JOIN LATERAL (
          SELECT id, finished_at, total_found, kept FROM nr_runs r
          WHERE r.node_id = c.node_id AND r.status = 'completed'
            AND (r.finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ${date}::date
          ORDER BY r.finished_at DESC LIMIT 1
        ) done ON TRUE
        ORDER BY c.sort_order, c.name
      `
    : await sql<CategoryRow[]>`
        SELECT c.*, done.total_found, done.kept,
          EXISTS (SELECT 1 FROM nr_runs r WHERE r.node_id = c.node_id AND r.status = 'running') AS running
        FROM nr_categories c
        LEFT JOIN LATERAL (
          SELECT total_found, kept FROM nr_runs r
          WHERE r.node_id = c.node_id AND r.status = 'completed'
          ORDER BY r.finished_at DESC LIMIT 1
        ) done ON TRUE
        ORDER BY c.sort_order, c.name
      `;
  return rows.map(toCategory);
}

export interface NrRunView {
  runId: string;
  nodeId: string;
  finishedAt: string;
  totalFound: number;
  kept: number;
  excluded: Partial<ExcludedCounts>;
  rows: NicheResearchRow[];
  /** ASIN có trong list lần này mà không có ở lượt hoàn tất trước (mới vào top tuần này). */
  newAsins: string[];
  previousRunAt: string | null;
}

/** ASIN POD của lượt hoàn tất gần nhất (hoặc theo ngày YYYY-MM-DD / runId) của một danh mục, xếp theo thứ hạng. */
export async function getNrRun(nodeId: string, runId?: string, date?: string): Promise<NrRunView | null> {
  const sql = await getDatabaseClient();
  type RunRow = { id: string; finished_at: Date; total_found: number; kept: number; excluded: Partial<ExcludedCounts> };
  let run: RunRow | undefined;
  let prev: RunRow | null = null;

  if (date && !runId) {
    const [found] = await sql<RunRow[]>`
      SELECT id, finished_at, total_found, kept, excluded FROM nr_runs
      WHERE node_id = ${nodeId} AND status = 'completed'
        AND (finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ${date}::date
      ORDER BY finished_at DESC LIMIT 1
    `;
    run = found;
    if (run) {
      const [before] = await sql<RunRow[]>`
        SELECT id, finished_at, total_found, kept, excluded FROM nr_runs
        WHERE node_id = ${nodeId} AND status = 'completed' AND finished_at < ${run.finished_at}
        ORDER BY finished_at DESC LIMIT 1
      `;
      prev = before ?? null;
    }
  } else {
    const runs = await sql<RunRow[]>`
      SELECT id, finished_at, total_found, kept, excluded FROM nr_runs
      WHERE node_id = ${nodeId} AND status = 'completed'
      ORDER BY finished_at DESC LIMIT 20
    `;
    const index = runId ? runs.findIndex((r) => r.id === runId) : 0;
    run = runs[index];
    prev = runs[index + 1] ?? null;
  }
  if (!run) return null;
  const items = await sql<{ data: NicheResearchRow }[]>`
    SELECT data FROM nr_items WHERE run_id = ${run.id} ORDER BY rank NULLS LAST, asin
  `;
  let newAsins: string[] = [];
  if (prev) {
    const before = new Set(
      (await sql<{ asin: string }[]>`SELECT asin FROM nr_items WHERE run_id = ${prev.id}`).map((r) => r.asin),
    );
    newAsins = items.map((i) => i.data.hit.asin).filter((asin) => !before.has(asin));
  }
  const rows = items.map((i) => i.data);
  if (rows.length > 0) {
    // Ghép số Xray / nhãn bought mới nhất đã có trong DB (từ các lượt quét ngách/store) để thẻ ngoài khớp với Popup chi tiết.
    // Chọn (run_id, asin) mới nhất trước rồi mới JOIN lại lấy i.data, tránh đọc/sort cột JSONB nặng cho toàn bộ lịch sử.
    const asins = rows.map((r) => r.hit.asin);
    const latestRows = await sql<Array<{ asin: string; bought_text: string | null; metrics: AsinMetrics | null }>>`
      SELECT
        x.asin,
        NULLIF(i.data->'hit'->>'boughtText', '') AS bought_text,
        (i.data->'metrics')::jsonb AS metrics
      FROM (
        SELECT DISTINCT ON (i.asin) i.run_id, i.asin
        FROM niche_research_items i
        JOIN niche_research_runs r ON r.id = i.run_id
        WHERE i.asin = ANY(${asins})
          AND r.status = 'completed'
        ORDER BY i.asin, r.finished_at DESC NULLS LAST, r.created_at DESC
      ) x
      JOIN niche_research_items i ON i.run_id = x.run_id AND i.asin = x.asin
    `.catch(() => []);
    const byAsin = new Map(latestRows.map((l) => [l.asin, l]));
    for (const row of rows) {
      const latest = byAsin.get(row.hit.asin);
      if (!latest) continue;
      if (!row.hit.boughtText && latest.bought_text) {
        row.hit = { ...row.hit, boughtText: latest.bought_text };
      }
      if (salesBasis(row) !== "asin" && latest.metrics && salesBasis({ metrics: latest.metrics }) === "asin") {
        const cur = row.metrics;
        const lm = latest.metrics;
        row.metrics = cur
          ? {
              ...cur,
              monthlySales: lm.monthlySales,
              monthlyRevenue: cur.price != null && lm.monthlySales != null ? Math.round(lm.monthlySales * cur.price) : lm.monthlyRevenue,
              parentSales: lm.parentSales ?? cur.parentSales ?? (salesBasis(row) !== "none" ? cur.monthlySales : null),
              salesSource: lm.salesSource,
              salesLevel: lm.salesLevel,
              asinSalesGrowth: lm.asinSalesGrowth ?? cur.asinSalesGrowth,
            }
          : lm;
      }
    }
  }
  return {
    runId: run.id,
    nodeId,
    finishedAt: run.finished_at.toISOString(),
    totalFound: run.total_found,
    kept: run.kept,
    excluded: run.excluded ?? {},
    rows,
    newAsins,
    previousRunAt: prev ? prev.finished_at.toISOString() : null,
  };
}

export interface NrJob {
  runId: string;
  nodeId: string;
  slug: string;
  name: string;
  path: string;
  url: string;
}

/**
 * Danh mục tới hạn tiếp theo → tạo lượt "running" và giao cho máy quét. Gọi trong withRemoteClaimLock (không giao trùng).
 * Tới hạn: bấm "Quét lại ngay" · chưa quét lần nào · lượt gần nhất trước mốc lịch gần nhất (04:30 sáng
 * Thứ 2 hoặc Thứ 5 giờ VN) · lượt gần nhất lỗi quá 20 phút (lỗi liền 3 lần trở lên: 6 giờ). Thứ tự: bấm quét trước, rồi chưa quét, rồi theo sales POD.
 */
/** Số luồng khác đang quét New Releases (lượt running gần đây, không tính luồng đang xin việc). */
export async function countOtherRunningNr(scannerHost: string): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(DISTINCT scanner_host)::int AS n FROM nr_runs
    WHERE status = 'running' AND scanner_host IS DISTINCT FROM ${scannerHost}
      AND started_at > NOW() - make_interval(mins => ${NR_ORPHAN_MINUTES})
  `;
  return row?.n ?? 0;
}

export async function claimDueNrCategory(scannerHost: string): Promise<NrJob | null> {
  const sql = await getDatabaseClient();
  // Lượt của chính máy/luồng này còn "running" = mồ côi (luồng chỉ xin việc khi xong lượt trước); lượt quá lâu cũng vậy
  await sql`
    UPDATE nr_runs SET status = 'failed', finished_at = NOW(), error = 'Máy quét dừng giữa chừng (lượt mồ côi)'
    WHERE status = 'running' AND (scanner_host = ${scannerHost} OR started_at < NOW() - make_interval(mins => ${NR_ORPHAN_MINUTES}))
  `;
  const cutoff = nrScheduleCutoff();
  const [category] = await sql<{ node_id: string; slug: string; name: string; path: string }[]>`
    SELECT c.node_id, c.slug, c.name, c.path FROM nr_categories c
    WHERE c.active
      AND NOT EXISTS (SELECT 1 FROM nr_runs r WHERE r.node_id = c.node_id AND r.status = 'running')
      AND (
        c.priority_at IS NOT NULL
        OR c.last_run_at IS NULL
        OR (
          c.last_status = 'failed'
          AND c.last_run_at < NOW() - CASE
            WHEN (
              SELECT count(*) FROM nr_runs f
              WHERE f.node_id = c.node_id AND f.status = 'failed'
                AND f.started_at > COALESCE(
                  (SELECT max(d.finished_at) FROM nr_runs d WHERE d.node_id = c.node_id AND d.status = 'completed'),
                  '-infinity'::timestamptz
                )
            ) >= ${NR_FAILED_SLOW_AFTER}
            THEN make_interval(hours => ${NR_FAILED_SLOW_RETRY_HOURS})
            ELSE make_interval(mins => ${NR_FAILED_RETRY_MINUTES})
          END
        )
        OR (c.last_status IS DISTINCT FROM 'failed' AND c.last_run_at < ${cutoff})
      )
    ORDER BY c.priority_at DESC NULLS LAST, (c.last_run_at IS NULL) DESC, c.sort_order
    LIMIT 1
  `;
  if (!category) return null;
  const [run] = await sql<{ id: string }[]>`
    INSERT INTO nr_runs (node_id, scanner_host) VALUES (${category.node_id}, ${scannerHost}) RETURNING id
  `;
  return {
    runId: run.id,
    nodeId: category.node_id,
    slug: category.slug,
    name: category.name,
    path: category.path,
    url: newReleasesUrl(category.slug, category.node_id),
  };
}

export async function getNrRunNode(runId: string): Promise<{ id: string; nodeId: string; status: string } | null> {
  const sql = await getDatabaseClient();
  const [run] = await sql<{ id: string; node_id: string; status: string }[]>`
    SELECT id, node_id, status FROM nr_runs WHERE id = ${runId}
  `;
  return run ? { id: run.id, nodeId: run.node_id, status: run.status } : null;
}

export async function completeNrRun(
  runId: string,
  result: { rows: NicheResearchRow[]; totalFound: number; excluded: Partial<ExcludedCounts>; progress: string; log: string[]; aiUsage: AiUsage | null },
): Promise<void> {
  const sql = await getDatabaseClient();
  nrDatesCache = null;
  await sql.begin(async (tx) => {
    const [run] = await tx<{ node_id: string }[]>`
      UPDATE nr_runs SET status = 'completed', finished_at = NOW(), total_found = ${result.totalFound},
        kept = ${result.rows.length}, excluded = ${tx.json(result.excluded as never)}, progress = ${result.progress},
        log = ${tx.json(result.log)}, ai_usage = ${result.aiUsage ? tx.json(result.aiUsage as never) : null}, error = NULL
      WHERE id = ${runId} RETURNING node_id
    `;
    if (!run) return;
    const items = result.rows.map((row) => ({
      run_id: runId,
      asin: row.hit.asin,
      rank: Number.isFinite(row.hit.position) ? row.hit.position : null,
      data: tx.json(JSON.parse(JSON.stringify(row))),
    }));
    for (let i = 0; i < items.length; i += 200) {
      await tx`INSERT INTO nr_items ${tx(items.slice(i, i + 200), "run_id", "asin", "rank", "data")} ON CONFLICT (run_id, asin) DO NOTHING`;
    }
    await tx`
      UPDATE nr_categories SET last_run_id = ${runId}, last_run_at = NOW(), last_status = 'completed', last_error = NULL,
        priority_at = NULL
      WHERE node_id = ${run.node_id}
    `;
  });
  await recordScanHistory(sql, result.rows).catch(warnHistory("lượt New Release"));
}

export async function failNrRun(runId: string, error: string, log: string[], aiUsage: AiUsage | null): Promise<void> {
  const sql = await getDatabaseClient();
  const message = error.slice(0, 500);
  const [run] = await sql<{ node_id: string }[]>`
    UPDATE nr_runs SET status = 'failed', finished_at = NOW(), error = ${message}, log = ${sql.json(log)},
      ai_usage = ${aiUsage ? sql.json(aiUsage as never) : null}
    WHERE id = ${runId} RETURNING node_id
  `;
  if (!run) return;
  // Bấm "Quét lại ngay" mà lỗi thì bỏ mốc ưu tiên (không lấy lại mãi), lịch lỗi bình thường sẽ quét lại
  await sql`
    UPDATE nr_categories SET last_run_at = NOW(), last_status = 'failed', last_error = ${message}, priority_at = NULL
    WHERE node_id = ${run.node_id}
  `;
}

/** "Quét lại ngay" (lên đầu hàng chờ máy quét) hoặc bật / tắt quét tự động của danh mục. */
export interface NrRunSummary {
  id: string;
  nodeId: string;
  name: string;
  status: "running" | "completed" | "failed";
  scannerHost: string | null;
  startedAt: string;
  finishedAt: string | null;
  totalFound: number | null;
  kept: number | null;
  progress: string | null;
  error: string | null;
}

/** Các lượt quét New Releases gần nhất (mới nhất trước) — cho tab Quản lý quét. */
export async function listNrRuns(limit = 200): Promise<NrRunSummary[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<
    {
      id: string;
      node_id: string;
      name: string;
      status: NrRunSummary["status"];
      scanner_host: string | null;
      started_at: Date;
      finished_at: Date | null;
      total_found: number | null;
      kept: number | null;
      progress: string | null;
      error: string | null;
    }[]
  >`
    SELECT r.id, r.node_id, c.name, r.status, r.scanner_host, r.started_at, r.finished_at, r.total_found, r.kept, r.progress, r.error
    FROM nr_runs r JOIN nr_categories c USING (node_id)
    ORDER BY r.started_at DESC LIMIT ${limit}
  `;
  return rows.map((r) => ({
    id: r.id,
    nodeId: r.node_id,
    name: r.name,
    status: r.status,
    scannerHost: r.scanner_host,
    startedAt: r.started_at.toISOString(),
    finishedAt: iso(r.finished_at),
    totalFound: r.total_found,
    kept: r.kept,
    progress: r.progress,
    error: r.error,
  }));
}

/** Log máy quét của một lượt. */
export async function getNrRunLog(runId: string): Promise<string[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ log: string[] | null }[]>`SELECT log FROM nr_runs WHERE id = ${runId}`;
  return rows[0]?.log ?? [];
}

/** Bật/tắt hoặc đưa lên đầu hàng chờ nhiều danh mục một lúc. */
export async function updateNrCategories(nodeIds: string[], patch: { scanNow?: boolean; active?: boolean }): Promise<number> {
  if (!nodeIds.length) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE nr_categories SET
      priority_at = CASE WHEN ${patch.scanNow ?? false}::boolean THEN NOW() ELSE priority_at END,
      active = COALESCE(${patch.active ?? null}::boolean, active)
    WHERE node_id = ANY(${nodeIds})
    RETURNING node_id
  `;
  return rows.length;
}

/** Thêm danh mục New Releases mới (hoặc bật lại & đưa lên đầu hàng chờ nếu đã có nodeId). */
export async function addNrCategory(input: {
  nodeId: string;
  slug: string;
  name: string;
  scanNow?: boolean;
}): Promise<{ category: NrCategory; created: boolean }> {
  const sql = await getDatabaseClient();
  const scanNow = input.scanNow !== false;
  const name = input.name.trim();
  const [inserted] = await sql<{ node_id: string; created: boolean }[]>`
    INSERT INTO nr_categories (node_id, name, path, department, slug, sort_order, active, priority_at)
    VALUES (
      ${input.nodeId},
      ${name},
      ${name},
      '',
      ${input.slug},
      0,
      TRUE,
      ${scanNow ? sql`NOW()` : null}
    )
    ON CONFLICT (node_id) DO UPDATE SET
      active = TRUE,
      priority_at = CASE WHEN ${scanNow}::boolean THEN NOW() ELSE nr_categories.priority_at END
    RETURNING node_id, (xmax = 0) AS created
  `;
  const list = await listNrCategories();
  const category = list.find((c) => c.nodeId === inserted.node_id)!;
  return { category, created: inserted.created };
}

/** Tiền AI các lượt New Releases hôm nay (giờ VN) — cộng vào ngân sách AI chung của máy quét. */
export async function nrAiUsageToday(): Promise<AiUsage[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ ai_usage: AiUsage }[]>`
    SELECT ai_usage FROM nr_runs
    WHERE ai_usage IS NOT NULL
      AND finished_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'
  `.catch(() => []);
  return rows.map((r) => r.ai_usage);
}
