// Nhật ký lượt quét (trang "Lượt quét"): danh sách lượt theo khoảng thời gian / trạng thái / nguồn, kèm thời gian chạy
// và chi phí AI; tổng hợp cho cả khoảng đang lọc.
import "server-only";

import { getDatabaseClient } from "../db";
import { aiUsageCostUsd, type AiUsage } from "./ai-usage";

export const RUN_LOG_RANGES = ["today", "24h", "7d", "30d", "all"] as const;
export type RunLogRange = (typeof RUN_LOG_RANGES)[number];
export const RUN_LOG_STATUSES = ["all", "completed", "crawled", "failed", "running"] as const;
export type RunLogStatus = (typeof RUN_LOG_STATUSES)[number];
export const RUN_LOG_SOURCES = ["all", "auto", "manual"] as const;
export type RunLogSource = (typeof RUN_LOG_SOURCES)[number];

export interface RunLogEntry {
  id: string;
  seedKeyword: string;
  productType: string | null;
  /** crawled = bước Amazon xong, chờ SellerSprite. */
  status: "queued" | "running" | "completed" | "failed" | "crawled";
  progress: string;
  error: string | null;
  asinCount: number;
  /** auto = máy quét / worker tự chạy; manual = người bấm. */
  source: "auto" | "manual";
  /** Tên người yêu cầu quét; không ai yêu cầu thì người / nhóm đã thêm ngách (vd "Đang bán"). null = không rõ. */
  sourceName: string | null;
  createdBy: string;
  watchItemId: string | null;
  createdAt: string;
  finishedAt: string | null;
  durationSec: number | null;
  aiCostUsd: number;
}

export interface RunLogTotals {
  count: number;
  completed: number;
  failed: number;
  /** Bước Amazon xong, chờ SellerSprite. */
  crawled: number;
  running: number;
  asins: number;
  avgDurationSec: number | null;
  aiCostUsd: number;
}

interface Row {
  id: string;
  seed_keyword: string;
  options: { productType?: string } | null;
  status: RunLogEntry["status"];
  progress: string;
  error: string | null;
  asin_count: number;
  created_by: string;
  source_name: string | null;
  watch_item_id: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  ai_usage: AiUsage | null;
}

const AUTO_ACTORS = ["watch-worker", "niche-scanner"];

export async function listRunLog(
  teamId: string,
  filter: { range: RunLogRange; status: RunLogStatus; source: RunLogSource; query: string; limit: number; offset: number },
): Promise<{ entries: RunLogEntry[]; totals: RunLogTotals; total: number }> {
  const sql = await getDatabaseClient();
  const since =
    filter.range === "today"
      ? sql`created_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`
      : filter.range === "24h"
        ? sql`created_at > NOW() - INTERVAL '24 hours'`
        : filter.range === "7d"
          ? sql`created_at > NOW() - INTERVAL '7 days'`
          : filter.range === "30d"
            ? sql`created_at > NOW() - INTERVAL '30 days'`
            : sql`TRUE`;
  const status =
    filter.status === "all"
      ? sql`TRUE`
      : filter.status === "running"
        ? sql`status IN ('queued', 'running')`
        : sql`status = ${filter.status}`;
  const source =
    filter.source === "all"
      ? sql`TRUE`
      : filter.source === "auto"
        ? sql`created_by = ANY(${AUTO_ACTORS})`
        : sql`NOT (created_by = ANY(${AUTO_ACTORS}))`;
  const q = filter.query.trim().toLowerCase();
  const query = q ? sql`seed_keyword ILIKE ${`%${q.replace(/[%_\\]/g, "\\$&")}%`}` : sql`TRUE`;

  // Tổng hợp cả khoảng đang lọc (chỉ đọc vài cột nhỏ, không đọc log)
  const all = await sql<Pick<Row, "status" | "asin_count" | "started_at" | "finished_at" | "ai_usage">[]>`
    SELECT status, asin_count, started_at, finished_at, ai_usage FROM niche_research_runs
    WHERE team_id = ${teamId} AND ${since} AND ${status} AND ${source} AND ${query}
  `;
  let durationSum = 0;
  let durationCount = 0;
  const totals: RunLogTotals = { count: all.length, completed: 0, failed: 0, crawled: 0, running: 0, asins: 0, avgDurationSec: null, aiCostUsd: 0 };
  for (const r of all) {
    if (r.status === "completed") totals.completed += 1;
    else if (r.status === "failed") totals.failed += 1;
    else if (r.status === "crawled") {
      // Chỉ mới có kết quả search Amazon (chưa lọc) — không cộng vào ASIN thu được / thời gian TB
      totals.crawled += 1;
      totals.aiCostUsd += aiUsageCostUsd(r.ai_usage);
      continue;
    } else totals.running += 1;
    totals.asins += r.asin_count ?? 0;
    totals.aiCostUsd += aiUsageCostUsd(r.ai_usage);
    if (r.started_at && r.finished_at) {
      durationSum += (r.finished_at.getTime() - r.started_at.getTime()) / 1000;
      durationCount += 1;
    }
  }
  totals.avgDurationSec = durationCount ? Math.round(durationSum / durationCount) : null;

  const rows = await sql<Row[]>`
    WITH page AS (
      SELECT id, seed_keyword, options, status, progress, error, asin_count, created_by, watch_item_id,
             created_at, started_at, finished_at, ai_usage
      FROM niche_research_runs
      WHERE team_id = ${teamId} AND ${since} AND ${status} AND ${source} AND ${query}
      ORDER BY created_at DESC
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    )
    SELECT p.*, COALESCE(
      -- Yêu cầu còn mở lúc lượt này bắt đầu (run_id của yêu cầu chỉ giữ lượt gần nhất nên không đủ cho các lượt lỗi trước đó)
      (SELECT NULLIF(q.requested_by_name, '') FROM niche_scan_requests q
       WHERE q.team_id = ${teamId} AND q.watch_item_id = p.watch_item_id AND q.created_at <= p.created_at
         AND (q.finished_at IS NULL OR q.finished_at >= p.created_at)
       ORDER BY q.created_at DESC LIMIT 1),
      (SELECT NULLIF(s.requested_by_name, '') FROM niche_store_requests s
       WHERE s.team_id = ${teamId} AND s.run_id = p.id LIMIT 1),
      (SELECT NULLIF(array_to_string(w.owner_names, ', '), '') FROM niche_watch_items w WHERE w.id = p.watch_item_id)
    ) AS source_name
    FROM page p
    ORDER BY p.created_at DESC
  `;
  const entries = rows.map((r) => ({
    id: r.id,
    seedKeyword: r.seed_keyword,
    productType: r.options?.productType ?? null,
    status: r.status,
    progress: r.progress,
    error: r.error,
    asinCount: r.asin_count ?? 0,
    source: AUTO_ACTORS.includes(r.created_by) ? ("auto" as const) : ("manual" as const),
    sourceName: r.source_name,
    createdBy: r.created_by,
    watchItemId: r.watch_item_id,
    createdAt: r.created_at.toISOString(),
    finishedAt: r.finished_at?.toISOString() ?? null,
    durationSec: r.started_at && r.finished_at ? Math.round((r.finished_at.getTime() - r.started_at.getTime()) / 1000) : null,
    aiCostUsd: aiUsageCostUsd(r.ai_usage),
  }));
  return { entries, totals, total: all.length };
}

/** Dừng/huỷ các lượt đang chờ hoặc đang chạy; đồng thời huỷ yêu cầu quét liên quan. */
export async function cancelRuns(teamId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; watch_item_id: string | null }[]>`
    UPDATE niche_research_runs
    SET status = 'failed', error = 'Đã dừng bởi người dùng.', finished_at = NOW()
    WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) AND status IN ('queued', 'running')
    RETURNING id, watch_item_id
  `;
  if (rows.length > 0) {
    const runIds = rows.map((r) => r.id);
    const watchIds = rows.map((r) => r.watch_item_id).filter((v): v is string => Boolean(v));
    await sql`
      UPDATE niche_scan_requests
      SET status = 'cancelled', finished_at = NOW()
      WHERE team_id = ${teamId} AND run_id = ANY(${runIds}::uuid[]) AND status IN ('queued', 'running')
    `.catch(() => {});
    if (watchIds.length > 0) {
      await sql`
        UPDATE niche_watch_items
        SET priority_at = NULL
        WHERE team_id = ${teamId} AND id = ANY(${watchIds}::uuid[])
      `.catch(() => {});
    }
  }
  return rows.length;
}

/** Xoá nhiều lượt đã xong / lỗi (lượt đang chạy giữ lại). */
export async function deleteRuns(teamId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    DELETE FROM niche_research_runs
    WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) AND status NOT IN ('queued', 'running')
    RETURNING id
  `;
  return rows.length;
}
