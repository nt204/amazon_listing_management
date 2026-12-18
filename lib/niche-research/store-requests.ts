// Hàng chờ quét theo Store Amazon (trang "Store của tôi"): người dùng gửi yêu cầu mới crawl.
// Dùng chung hạ tầng máy quét & bảng niche_research_runs (để bấm "Xem" mở trực tiếp NicheResearchView).
import "server-only";

import { randomUUID } from "node:crypto";
import { getDatabaseClient } from "../db";
import { larkSendingDisabledOnThisMachine, sendLarkTextNotification } from "../lark-notifications";
import type { RunSummary } from "./aggregate";
import type { StoreScanMode } from "./amazon-store";
import { getNicheLarkSetting, SCAN_REQUEST_MAX_ATTEMPTS, type ScanQueueInfo, type ScanRequestStatus } from "./scan-requests";
import { getScannerSettings } from "./scanner-settings";

const FINISHED_VISIBLE_HOURS = 24;
const MINE_VISIBLE_DAYS = 30;
const LANE_ALIVE_MINUTES = 15;
const DEFAULT_RUN_MINUTES = 5;

export interface StoreRequestView {
  id: string;
  batchId: string;
  mine: boolean;
  unseen: boolean;
  pinned: boolean;
  lane: string | null;
  sellerId: string;
  storeName: string | null;
  storeUrl: string;
  mode: StoreScanMode;
  expandVariations: boolean;
  requestedByName: string;
  createdAt: string;
  status: ScanRequestStatus;
  stage: "waiting" | "running" | "done" | "failed" | "cancelled";
  position: number | null;
  etaMinutes: number | null;
  step: number | null;
  progress: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  runId: string | null;
  asinCount: number | null;
  summary: RunSummary | null;
  attempts: number;
  error: string | null;
}

export class StoreRequestError extends Error {}

export async function createStoreRequests(
  teamId: string,
  items: Array<{ sellerId: string; storeUrl: string; storeName?: string | null; mode: StoreScanMode }>,
  actor: { id: string; name: string },
  options: { expandVariations?: boolean } = {},
): Promise<{ created: number; batchId: string }> {
  const batchId = randomUUID();
  if (!items.length) return { created: 0, batchId };
  const expandVariations = Boolean(options.expandVariations);
  const sql = await getDatabaseClient();
  let created = 0;
  for (const item of items) {
    const rows = await sql`
      INSERT INTO niche_store_requests (
        team_id, seller_id, store_name, store_url, mode, expand_variations, requested_by, requested_by_name, batch_id
      )
      VALUES (
        ${teamId}, ${item.sellerId}, ${item.storeName ?? null}, ${item.storeUrl}, ${item.mode}, ${expandVariations},
        ${actor.id}, ${actor.name}, ${batchId}
      )
      ON CONFLICT (team_id, seller_id) WHERE status = 'open' DO NOTHING
      RETURNING id
    `;
    created += rows.length;
  }
  return { created, batchId };
}

export async function markStoreRequestsSeen(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_store_requests SET seen_at = NOW()
    WHERE team_id = ${teamId} AND requested_by = ${actorId} AND status IN ('done', 'failed') AND seen_at IS NULL
    RETURNING id
  `;
  return rows.length;
}

export async function countUnseenStoreRequests(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM niche_store_requests
    WHERE team_id = ${teamId} AND requested_by = ${actorId} AND status IN ('done', 'failed') AND seen_at IS NULL
      AND finished_at > NOW() - make_interval(days => ${MINE_VISIBLE_DAYS})
  `;
  return row?.n ?? 0;
}

export async function cancelStoreRequest(teamId: string, actorId: string, id: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_store_requests SET status = 'cancelled', finished_at = NOW()
    WHERE id = ${id} AND team_id = ${teamId} AND requested_by = ${actorId} AND status = 'open'
      AND NOT EXISTS (SELECT 1 FROM niche_research_runs r WHERE r.id = niche_store_requests.run_id AND r.status IN ('queued', 'running'))
    RETURNING id
  `;
  return rows.length > 0;
}

export async function cancelAllWaitingStoreRequests(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_store_requests q
    SET status = 'cancelled', finished_at = NOW()
    WHERE q.team_id = ${teamId}
      AND q.requested_by = ${actorId}
      AND q.status = 'open'
      AND NOT EXISTS (
        SELECT 1 FROM niche_research_runs r
        WHERE r.id = q.run_id AND r.status IN ('queued', 'running')
      )
    RETURNING q.id
  `;
  return rows.length;
}

export async function pinStoreRequest(teamId: string, id: string, pin: boolean): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_store_requests SET pinned_at = ${pin ? sql`clock_timestamp()` : null}
    WHERE id = ${id} AND team_id = ${teamId} AND status = 'open'
    RETURNING id
  `;
  return rows.length > 0;
}

/** Lấy 1 yêu cầu store đang chờ để máy quét chạy (ưu tiên pinned, sau đó FIFO). */
export async function claimNextStoreRequest(): Promise<{
  id: string;
  teamId: string;
  sellerId: string;
  storeName: string | null;
  storeUrl: string;
  mode: StoreScanMode;
  expandVariations: boolean;
} | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<
    Array<{
      id: string;
      team_id: string;
      seller_id: string;
      store_name: string | null;
      store_url: string;
      mode: string;
      expand_variations: boolean;
    }>
  >`
    SELECT q.id, q.team_id, q.seller_id, q.store_name, q.store_url, q.mode, q.expand_variations
    FROM niche_store_requests q
    LEFT JOIN niche_research_runs r ON r.id = q.run_id
    WHERE q.status = 'open'
      AND COALESCE(r.status, '') NOT IN ('queued', 'running')
    ORDER BY q.pinned_at DESC NULLS LAST, q.queue_at ASC
    LIMIT 1
  `;
  if (!row) return null;
  return {
    id: row.id,
    teamId: row.team_id,
    sellerId: row.seller_id,
    storeName: row.store_name,
    storeUrl: row.store_url,
    mode: row.mode === "full" ? "full" : "quick",
    expandVariations: Boolean(row.expand_variations),
  };
}

export async function attachStoreRequestRun(requestId: string, runId: string) {
  const sql = await getDatabaseClient();
  await sql`UPDATE niche_store_requests SET run_id = ${runId} WHERE id = ${requestId} AND status = 'open'`;
}

export async function finishStoreRequest(
  runId: string,
  outcome:
    | { status: "completed"; asinCount: number; storeName?: string | null }
    | { status: "failed"; error: string; willRetry: boolean },
): Promise<boolean> {
  const sql = await getDatabaseClient();
  if (outcome.status === "completed") {
    const done = await sql<Array<{ batch_id: string | null }>>`
      UPDATE niche_store_requests
      SET status = 'done',
          asin_count = ${outcome.asinCount},
          store_name = COALESCE(${outcome.storeName ?? null}, store_name),
          error = NULL,
          finished_at = NOW()
      WHERE run_id = ${runId} AND status = 'open'
      RETURNING batch_id
    `;
    for (const r of done) if (r.batch_id) await notifyStoreBatchIfFinished(r.batch_id);
    return done.length > 0;
  }
  const error = outcome.error.slice(0, 500);
  if (outcome.willRetry) {
    await sql`UPDATE niche_store_requests SET error = ${error} WHERE run_id = ${runId} AND status = 'open'`;
    return false;
  }
  const failed = await sql<Array<{ batch_id: string | null; status: string }>>`
    UPDATE niche_store_requests
    SET error = ${error},
        attempts = attempts + 1,
        status = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN 'failed' ELSE status END,
        finished_at = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN NOW() ELSE finished_at END
    WHERE run_id = ${runId} AND status = 'open'
    RETURNING batch_id, status
  `;
  for (const r of failed) if (r.batch_id && r.status === "failed") await notifyStoreBatchIfFinished(r.batch_id);
  return false;
}

function sentAt(d: Date) {
  const tz = "Asia/Ho_Chi_Minh";
  const hm = d.toLocaleTimeString("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  return `${hm} ngày ${d.toLocaleDateString("vi-VN", { timeZone: tz, day: "2-digit", month: "2-digit" })}`;
}

export async function notifyStoreBatchIfFinished(batchId: string) {
  const sql = await getDatabaseClient();
  // Gộp một tin cho mỗi người gửi: chỉ báo khi người đó KHÔNG còn store nào đang chờ/đang quét (gửi từng store một
  // vẫn chỉ nhận một tin). Giành quyền báo trong cùng câu lệnh để hai luồng xong cùng lúc không nhắn trùng.
  const [owner] = await sql<Array<{ team_id: string; requested_by: string }>>`
    SELECT team_id, requested_by FROM niche_store_requests WHERE batch_id = ${batchId} LIMIT 1
  `;
  if (!owner) return;
  const claimed = await sql<Array<{ team_id: string; requested_by: string; id: string }>>`
    UPDATE niche_store_requests SET notified_at = NOW()
    WHERE team_id = ${owner.team_id} AND requested_by = ${owner.requested_by} AND notified_at IS NULL
      AND status IN ('done', 'failed', 'cancelled') AND created_at > NOW() - INTERVAL '3 days'
      AND NOT EXISTS (
        SELECT 1 FROM niche_store_requests o
        WHERE o.team_id = ${owner.team_id} AND o.requested_by = ${owner.requested_by} AND o.status = 'open'
      )
    RETURNING team_id, requested_by, id
  `;
  if (!claimed.length) return;
  const ids = claimed.map((c) => c.id);
  const rows = await sql<
    Array<{ seller_id: string; store_name: string | null; status: string; asin_count: number | null; error: string | null; created_at: Date }>
  >`
    SELECT seller_id, store_name, status, asin_count, error, created_at FROM niche_store_requests
    WHERE id IN ${sql(ids)} AND status <> 'cancelled' ORDER BY created_at
  `;
  if (!rows.length) return;
  const { team_id: teamId, requested_by: actorId } = claimed[0];
  const larkSetting = await getNicheLarkSetting(teamId, actorId);
  if (!larkSetting.enabled) return;
  const done = rows.filter((r) => r.status === "done");
  const failed = rows.filter((r) => r.status === "failed");
  const labelOf = (r: (typeof rows)[number]) => (r.store_name ? `${r.store_name} (${r.seller_id})` : r.seller_id);
  const list = rows
    .slice(0, 15)
    .map((r) => (r.status === "done" ? `• ${labelOf(r)}: ${r.asin_count ?? 0} ASIN` : `• ${labelOf(r)}: lỗi — ${(r.error ?? "").slice(0, 80)}`));
  const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://ncehub.net").replace(/\/$/, "");
  const text = [
    `🏪 Yêu cầu quét Store gửi từ ${sentAt(rows[0].created_at)} đã xong hết: ${done.length}/${rows.length} store có kết quả${failed.length ? `, ${failed.length} lỗi` : ""}.`,
    ...list,
    ...(rows.length > 15 ? [`… và ${rows.length - 15} store nữa`] : []),
    `Xem kết quả: ${appUrl}/?view=niche&section=stores`,
  ].join("\n");
  const [conn] = await sql<Array<{ receive_id: string; receive_id_type: "email" | "open_id" | "user_id" }>>`
    SELECT receive_id, receive_id_type FROM lark_user_connections
    WHERE team_id = ${teamId} AND actor_id = ${actorId} AND enabled
  `.catch(() => []);
  if (!conn) return;
  if (larkSendingDisabledOnThisMachine()) {
    console.log(`[Soi Store] (máy Mac không gửi Lark) sẽ nhắn ${conn.receive_id}:\n${text}`);
    return;
  }
  await sendLarkTextNotification(text, { receiveId: conn.receive_id, receiveIdType: conn.receive_id_type }).catch((error) =>
    console.warn("[Soi Store] Không nhắn Lark được:", error instanceof Error ? error.message : error),
  );
}

function stepOf(progress: string | null): number | null {
  const m = progress?.match(/^(\d)\/4\b/);
  return m ? Number(m[1]) : null;
}

interface StoreRequestRow {
  id: string;
  pinned_at: Date | null;
  run_host: string | null;
  batch_id: string;
  requested_by: string;
  seen_at: Date | null;
  seller_id: string;
  store_name: string | null;
  store_url: string;
  mode: string;
  expand_variations: boolean;
  requested_by_name: string;
  created_at: Date;
  status: ScanRequestStatus;
  attempts: number;
  run_id: string | null;
  asin_count: number | null;
  error: string | null;
  finished_at: Date | null;
  run_status: string | null;
  run_progress: string | null;
  run_started_at: Date | null;
  run_asin_count: number | null;
  run_summary: RunSummary | null;
}

export async function listStoreRequests(
  teamId: string,
  options: { actorId?: string; mine?: boolean; others?: boolean } = {},
): Promise<{ requests: StoreRequestView[]; queue: ScanQueueInfo }> {
  const sql = await getDatabaseClient();
  const mineOnly = Boolean(options.mine && options.actorId);
  const [rows, waitingOrder, info] = await Promise.all([
    sql<StoreRequestRow[]>`
      SELECT q.id, q.pinned_at, r.options->>'scannerHost' AS run_host, q.batch_id, q.requested_by, q.seen_at,
             q.seller_id, q.store_name, q.store_url, q.mode, q.expand_variations, q.requested_by_name, q.created_at, q.status,
             q.attempts, q.run_id, q.asin_count, q.error, q.finished_at,
             r.status AS run_status, r.progress AS run_progress, r.started_at AS run_started_at,
             r.asin_count AS run_asin_count, r.summary AS run_summary
      FROM niche_store_requests q
      LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.team_id = ${teamId}
        ${mineOnly
          ? sql`${options.others ? sql`` : sql`AND q.requested_by = ${options.actorId!}`} AND q.created_at > NOW() - make_interval(days => ${MINE_VISIBLE_DAYS})`
          : sql`AND (q.status = 'open' OR q.finished_at > NOW() - make_interval(hours => ${FINISHED_VISIBLE_HOURS}))`}
      ORDER BY (q.status = 'open') DESC, q.created_at
      LIMIT 1000
    `,
    sql<Array<{ id: string }>>`
      SELECT q.id FROM niche_store_requests q
      LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.status = 'open' AND COALESCE(r.status, '') NOT IN ('running', 'queued')
      ORDER BY q.pinned_at DESC NULLS LAST, q.queue_at ASC
    `,
    queueInfo(),
  ]);
  const position = new Map(waitingOrder.map((r, i) => [r.id, i + 1]));
  const perStore = Math.max(info.runMinutes / Math.max(1, info.lanes), info.hourlyLimit > 0 ? 60 / info.hourlyLimit : 0);
  const requests = rows.map((r): StoreRequestView => {
    const running = r.status === "open" && (r.run_status === "running" || r.run_status === "queued");
    const stage: StoreRequestView["stage"] =
      r.status === "done" ? "done" : r.status === "failed" ? "failed" : r.status === "cancelled" ? "cancelled" : running ? "running" : "waiting";
    const pos = stage === "waiting" ? (position.get(r.id) ?? null) : null;
    return {
      id: r.id,
      batchId: r.batch_id,
      mine: options.actorId != null && r.requested_by === options.actorId,
      unseen: options.actorId != null && r.requested_by === options.actorId && (r.status === "done" || r.status === "failed") && !r.seen_at,
      pinned: r.status === "open" && r.pinned_at != null,
      lane: running && r.run_host ? (r.run_host.split("/").pop() ?? r.run_host) : null,
      sellerId: r.seller_id,
      storeName: r.store_name,
      storeUrl: r.store_url,
      mode: r.mode === "full" ? "full" : "quick",
      expandVariations: Boolean(r.expand_variations),
      requestedByName: r.requested_by_name,
      createdAt: r.created_at.toISOString(),
      status: r.status,
      stage,
      position: pos,
      etaMinutes: pos != null && !info.paused ? Math.max(1, Math.round((pos - 1) * perStore + perStore / 2)) : null,
      step: running ? stepOf(r.run_progress) : null,
      progress: running ? r.run_progress : null,
      startedAt: running ? (r.run_started_at?.toISOString() ?? null) : null,
      finishedAt: (r.finished_at ?? null)?.toISOString() ?? null,
      runId: r.run_id,
      asinCount: r.asin_count ?? (r.status === "done" ? r.run_asin_count : null),
      summary: r.status === "done" ? r.run_summary : null,
      attempts: r.attempts,
      error: r.status === "done" ? null : r.error,
    };
  });
  return { requests, queue: info };
}

async function queueInfo(): Promise<ScanQueueInfo> {
  const sql = await getDatabaseClient();
  const settings = await getScannerSettings();
  const [heartbeats] = await sql<Array<{ value: Record<string, { at?: string; note?: string }> | null }>>`
    SELECT value FROM app_settings WHERE key = 'niche_scanner_heartbeats'
  `;
  const alive = Object.values(heartbeats?.value ?? {}).filter(
    (h) => h?.at && Date.now() - Date.parse(h.at) < LANE_ALIVE_MINUTES * 60_000,
  );
  const note = settings.paused
    ? "Máy quét đang tạm dừng (trang Cài đặt)."
    : alive.length === 0
      ? "Chưa thấy luồng máy quét nào chạy trong 15 phút qua."
      : null;
  return {
    paused: settings.paused,
    lanes: alive.length,
    runMinutes: DEFAULT_RUN_MINUTES,
    hourlyLimit: settings.hourlyLimit,
    note,
  };
}
