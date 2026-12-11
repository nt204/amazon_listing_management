// Hàng chờ quét của ngách người dùng tự thêm (11/12/2026): bấm "Thêm & quét" ở trang Quản lý quét → mỗi ngách một yêu
// cầu (niche_scan_requests). Máy quét lấy yêu cầu mở theo thứ tự thêm, trước mọi ngách quét lại định kỳ
// (watch-store.ts listDueWatchItems). Giao diện (scan-queue.tsx) đọc listScanRequests mỗi vài giây để hiện vị trí
// trong hàng, tiến độ (các bước 1/4 → 4/4 máy quét gửi về) và báo khi xong.
import "server-only";

import { getDatabaseClient } from "../db";
import { getScannerSettings } from "./scanner-settings";

/** Lỗi (không phải lỗi mạng / SellerSprite chặn — những lỗi đó tự thử lại) quá số lần này thì yêu cầu thành "Lỗi". */
export const SCAN_REQUEST_MAX_ATTEMPTS = 3;
/** Yêu cầu đã xong / lỗi còn hiện trong hàng chờ bấy nhiêu giờ. */
const FINISHED_VISIBLE_HOURS = 24;
/** Luồng máy quét báo nhịp trong bấy nhiêu phút thì coi là đang chạy. */
const LANE_ALIVE_MINUTES = 15;
/** Chưa đo được thời gian quét gần đây thì ước tính mỗi ngách bấy nhiêu phút. */
const DEFAULT_RUN_MINUTES = 4;

export type ScanRequestStatus = "open" | "done" | "failed" | "cancelled";

export interface ScanRequestView {
  id: string;
  watchItemId: string;
  keyword: string;
  requestedByName: string;
  createdAt: string;
  status: ScanRequestStatus;
  /** Trạng thái hiển thị: chờ trong hàng / đang quét / đã quét Amazon, chờ SellerSprite / xong / lỗi / huỷ. */
  stage: "waiting" | "running" | "crawled" | "done" | "failed" | "cancelled";
  /** Vị trí trong hàng chờ chung (mọi team, 1 = sắp tới lượt); chỉ khi đang chờ. */
  position: number | null;
  /** Ước tính số phút tới lúc bắt đầu quét (chỉ khi đang chờ). */
  etaMinutes: number | null;
  /** Bước hiện tại 0–4 (máy quét báo "1/4 …" → 1) và dòng tiến độ mới nhất. */
  step: number | null;
  progress: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  runId: string | null;
  asinCount: number | null;
  attempts: number;
  error: string | null;
}

export interface ScanQueueInfo {
  paused: boolean;
  /** Số luồng máy quét đang chạy (báo nhịp gần đây). */
  lanes: number;
  /** Số phút trung vị một ngách gần đây. */
  runMinutes: number;
  hourlyLimit: number;
  /** Ghi chú chung (SellerSprite đang chặn tới…, đủ hạn mức giờ…). */
  note: string | null;
}

/** Đưa ngách vào hàng chờ quét (ngách đã có yêu cầu mở thì giữ nguyên chỗ cũ). Trả số yêu cầu mới. */
export async function createScanRequests(
  teamId: string,
  items: Array<{ id: string; keyword: string }>,
  actor: { id: string; name: string },
): Promise<number> {
  if (!items.length) return 0;
  const sql = await getDatabaseClient();
  // Ngách đang ẩn thì bật lại (máy quét chỉ lấy ngách đang theo dõi)
  await sql`UPDATE niche_watch_items SET active = TRUE WHERE team_id = ${teamId} AND id = ANY(${items.map((i) => i.id)}::uuid[])`;
  let created = 0;
  // Từng dòng để created_at (clock_timestamp) tăng dần đúng thứ tự người dùng thêm
  for (const item of items) {
    const rows = await sql`
      INSERT INTO niche_scan_requests (team_id, watch_item_id, keyword, requested_by, requested_by_name)
      VALUES (${teamId}, ${item.id}, ${item.keyword}, ${actor.id}, ${actor.name})
      ON CONFLICT (watch_item_id) WHERE status = 'open' DO NOTHING
      RETURNING id
    `;
    created += rows.length;
  }
  return created;
}

export async function cancelScanRequest(teamId: string, id: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_scan_requests SET status = 'cancelled', finished_at = NOW()
    WHERE team_id = ${teamId} AND id = ${id} AND status = 'open'
    RETURNING id
  `;
  return rows.length > 0;
}

/** Máy quét nhận ngách → gắn lượt vào yêu cầu đang mở của ngách (nếu có). */
export async function attachScanRequestRun(watchItemId: string, runId: string) {
  const sql = await getDatabaseClient();
  await sql`UPDATE niche_scan_requests SET run_id = ${runId} WHERE watch_item_id = ${watchItemId} AND status = 'open'`;
}

/**
 * Lượt của ngách kết thúc → cập nhật yêu cầu mở. Xong → done. Lỗi có hẹn thử lại (mạng, SellerSprite chặn) → vẫn mở;
 * lỗi khác → cộng lần lỗi, đủ SCAN_REQUEST_MAX_ATTEMPTS thì thành failed.
 */
export async function finishScanRequest(
  watchItemId: string,
  runId: string,
  outcome: { status: "completed"; asinCount: number } | { status: "failed"; error: string; willRetry: boolean },
) {
  const sql = await getDatabaseClient();
  if (outcome.status === "completed") {
    await sql`
      UPDATE niche_scan_requests SET status = 'done', run_id = ${runId}, asin_count = ${outcome.asinCount}, error = NULL,
        finished_at = NOW()
      WHERE watch_item_id = ${watchItemId} AND status = 'open'
    `;
    return;
  }
  const error = outcome.error.slice(0, 500);
  if (outcome.willRetry) {
    await sql`UPDATE niche_scan_requests SET run_id = ${runId}, error = ${error} WHERE watch_item_id = ${watchItemId} AND status = 'open'`;
    return;
  }
  await sql`
    UPDATE niche_scan_requests SET run_id = ${runId}, error = ${error}, attempts = attempts + 1,
      status = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN 'failed' ELSE status END,
      finished_at = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN NOW() ELSE finished_at END
    WHERE watch_item_id = ${watchItemId} AND status = 'open'
  `;
}

/** "2/4 Tra số liệu SellerSprite" → 2. */
function stepOf(progress: string | null): number | null {
  const m = progress?.match(/^(\d)\/4\b/);
  return m ? Number(m[1]) : null;
}

interface RequestRow {
  id: string;
  watch_item_id: string;
  keyword: string;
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
  run_finished_at: Date | null;
  run_asin_count: number | null;
}

export async function listScanRequests(teamId: string): Promise<{ requests: ScanRequestView[]; queue: ScanQueueInfo }> {
  const sql = await getDatabaseClient();
  const [rows, waitingOrder, info] = await Promise.all([
    sql<RequestRow[]>`
      SELECT q.id, q.watch_item_id, q.keyword, q.requested_by_name, q.created_at, q.status, q.attempts, q.run_id,
             q.asin_count, q.error, q.finished_at,
             r.status AS run_status, r.progress AS run_progress, r.started_at AS run_started_at,
             r.finished_at AS run_finished_at, r.asin_count AS run_asin_count
      FROM niche_scan_requests q
      LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.team_id = ${teamId}
        AND (q.status = 'open' OR q.finished_at > NOW() - make_interval(hours => ${FINISHED_VISIBLE_HOURS}))
      ORDER BY (q.status = 'open') DESC, q.created_at
      LIMIT 300
    `,
    // Thứ tự chờ chung của mọi team (máy quét dùng chung): yêu cầu mở chưa có lượt đang chạy, thêm trước đứng trước
    sql<Array<{ id: string }>>`
      SELECT q.id FROM niche_scan_requests q
      LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.status = 'open' AND COALESCE(r.status, '') NOT IN ('running', 'queued')
      ORDER BY q.created_at
    `,
    queueInfo(),
  ]);
  const position = new Map(waitingOrder.map((r, i) => [r.id, i + 1]));
  // Mỗi luồng quét song song; không nhanh hơn hạn mức ngách/giờ
  const perNiche = Math.max(info.runMinutes / Math.max(1, info.lanes), info.hourlyLimit > 0 ? 60 / info.hourlyLimit : 0);
  const requests = rows.map((r): ScanRequestView => {
    const running = r.status === "open" && (r.run_status === "running" || r.run_status === "queued");
    const crawled = r.status === "open" && r.run_status === "crawled";
    const stage: ScanRequestView["stage"] =
      r.status === "done" ? "done" : r.status === "failed" ? "failed" : r.status === "cancelled" ? "cancelled" : running ? "running" : crawled ? "crawled" : "waiting";
    const pos = stage === "waiting" ? (position.get(r.id) ?? null) : null;
    return {
      id: r.id,
      watchItemId: r.watch_item_id,
      keyword: r.keyword,
      requestedByName: r.requested_by_name,
      createdAt: r.created_at.toISOString(),
      status: r.status,
      stage,
      position: pos,
      etaMinutes: pos != null && !info.paused ? Math.max(1, Math.round((pos - 1) * perNiche + perNiche / 2)) : null,
      step: running ? stepOf(r.run_progress) : stage === "crawled" ? 1 : null,
      progress: running || crawled ? r.run_progress : null,
      startedAt: running ? (r.run_started_at?.toISOString() ?? null) : null,
      finishedAt: (r.finished_at ?? null)?.toISOString() ?? null,
      runId: r.run_id,
      asinCount: r.asin_count ?? (r.status === "done" ? r.run_asin_count : null),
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
  const [duration] = await sql<Array<{ minutes: number | null }>>`
    SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM finished_at - started_at) / 60) AS minutes
    FROM niche_research_runs
    WHERE created_by = 'watch-worker' AND status = 'completed' AND finished_at > NOW() - INTERVAL '3 hours'
      AND started_at IS NOT NULL
  `;
  const [block] = await sql<Array<{ value: { until?: string } | null }>>`
    SELECT value FROM app_settings WHERE key = 'niche_sellersprite_block'
  `;
  const blockUntil = block?.value?.until && Date.parse(block.value.until) > Date.now() ? block.value.until : null;
  const note = settings.paused
    ? "Máy quét đang tạm dừng (trang Cài đặt)."
    : blockUntil
      ? `SellerSprite đang chặn — máy quét vẫn quét trước Amazon, tra số liệu sau ${new Date(blockUntil).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })}.`
      : alive.length === 0
        ? "Chưa thấy luồng máy quét nào chạy trong 15 phút qua."
        : null;
  return {
    paused: settings.paused,
    lanes: alive.length,
    runMinutes: Math.max(1, Math.round((duration?.minutes ?? DEFAULT_RUN_MINUTES) * 10) / 10),
    hourlyLimit: settings.hourlyLimit,
    note,
  };
}
