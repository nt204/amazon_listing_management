// Hàng chờ quét của ngách người dùng tự thêm (11/12/2026): bấm "Thêm & quét" ở trang Quản lý quét → mỗi ngách một yêu
// cầu (niche_scan_requests). Máy quét lấy yêu cầu mở theo thứ tự thêm, trước mọi ngách quét lại định kỳ
// (watch-store.ts listDueWatchItems). Giao diện (scan-queue.tsx) đọc listScanRequests mỗi vài giây để hiện vị trí
// trong hàng, tiến độ (các bước 1/4 → 4/4 máy quét gửi về) và báo khi xong.
import "server-only";

import { randomUUID } from "node:crypto";
import { getDatabaseClient } from "../db";
import { larkSendingDisabledOnThisMachine, sendLarkTextNotification } from "../lark-notifications";
import { getScannerSettings } from "./scanner-settings";
import type { RunSummary } from "./aggregate";
import { productHeadsCached } from "./product-heads";
import { pickCanonical, requestKey } from "./request-dedupe";
import { normalizeWatchKeyword } from "./watch";
import { overviewDataVersion } from "./overview-version";
import { addWatchItems } from "./watch-store";

/** Lỗi (không phải lỗi mạng / SellerSprite chặn — những lỗi đó tự thử lại) quá số lần này thì yêu cầu thành "Lỗi". */
export const SCAN_REQUEST_MAX_ATTEMPTS = 3;
/** Yêu cầu đã xong / lỗi còn hiện trong hàng chờ chung bấy nhiêu giờ; trang "Yêu cầu của tôi" giữ lâu hơn. */
const FINISHED_VISIBLE_HOURS = 24;
const MINE_VISIBLE_DAYS = 30;
/** Luồng máy quét báo nhịp trong bấy nhiêu phút thì coi là đang chạy. */
const LANE_ALIVE_MINUTES = 15;
/** Chưa đo được thời gian quét gần đây thì ước tính mỗi ngách bấy nhiêu phút. */
const DEFAULT_RUN_MINUTES = 4;

export type ScanRequestStatus = "open" | "done" | "failed" | "cancelled";

export interface ScanRequestView {
  id: string;
  /** Đợt gửi (các cụm từ gửi cùng một lần). */
  batchId: string;
  /** Người gửi là tài khoản đang xem. */
  mine: boolean;
  /** Xong / lỗi mà người gửi chưa mở trang Yêu cầu quét. */
  unseen: boolean;
  /** Có người bấm "Đưa lên đầu" ở hàng chờ chung. */
  pinned: boolean;
  /** Luồng máy quét đang chạy yêu cầu ("us2"), khi đang quét. */
  lane: string | null;
  watchItemId: string;
  keyword: string;
  /** Keyword thật đem đi quét khi khác cụm người dùng gõ ("sister gift" → "sister"). */
  watchKeyword: string | null;
  /** Yêu cầu dùng lại kết quả quét trước đó (không quét mới): thời điểm lượt đó xong. */
  reusedRunAt: string | null;
  requestedById: string;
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
  summary: RunSummary | null;
  attempts: number;
  error: string | null;
  /** Có bật "Lấy cả biến thể con" (mở /dp/ bóc thêm child ASIN) khi quét không. */
  expandVariations?: boolean;
}

/** Lượt máy đang quét mà không có yêu cầu đi kèm (ngách định kỳ, bộ ngách nạp sẵn) — chỉ để xem. */
export interface LiveScanRun {
  runId: string;
  keyword: string;
  /** Người đã thêm ngách vào danh sách theo dõi. */
  ownerNames: string[];
  lane: string | null;
  step: number | null;
  progress: string | null;
  startedAt: string;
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

/** Kết quả quét xong trong bấy nhiêu ngày thì yêu cầu gõ cụm từ dùng lại luôn, không quét lại (17/12/2026). */
export const REUSE_FRESH_DAYS = 3;

/**
 * Cụm người dùng gõ → keyword đang có cùng khoá (request-dedupe.ts: "sister gift" ~ "sister"). Không có → không có
 * trong map (tạo keyword mới như cũ).
 */
export async function resolveRequestKeywords(teamId: string, keywords: string[]): Promise<Map<string, { id: string; keyword: string }>> {
  const sql = await getDatabaseClient();
  const heads = await productHeadsCached();
  const rows = await sql<Array<{ id: string; keyword: string; merged_into: string | null; done_at: Date | null; created_at: Date }>>`
    SELECT w.id, w.keyword, w.merged_into, w.created_at,
           CASE WHEN r.status = 'completed' THEN r.finished_at END AS done_at
    FROM niche_watch_items w LEFT JOIN niche_research_runs r ON r.id = w.last_run_id
    WHERE w.team_id = ${teamId}
  `;
  const canonical = pickCanonical(
    rows.map((r) => ({ id: r.id, keyword: r.keyword, mergedInto: r.merged_into, lastDoneAt: r.done_at, createdAt: r.created_at })),
    heads,
  );
  const out = new Map<string, { id: string; keyword: string }>();
  for (const keyword of keywords) {
    const hit = canonical.get(requestKey(keyword, heads));
    if (hit) out.set(keyword, { id: hit.id, keyword: hit.keyword });
  }
  return out;
}

/**
 * Đưa ngách vào hàng chờ quét (ngách đã có yêu cầu mở thì giữ nguyên chỗ cũ). Mọi ngách của một lần gửi chung một
 * đợt (batchId) — cả đợt xong thì báo Lark một lần cho người gửi.
 * `reuseFreshDays`: ngách đã quét xong trong bấy nhiêu ngày → yêu cầu xong ngay với kết quả đó, không quét lại
 * (chỉ dùng khi người dùng gõ cụm từ; bấm "Quét lại" thì quét thật).
 */
export interface AlreadyOpenScanRequest {
  keyword: string;
  existingKeyword: string;
  requestedByName: string;
}

export interface ExistingKeywordPreview {
  keyword: string;
  watchItemId: string;
  existingKeyword: string;
  lastRunId: string | null;
  lastFinishedAt: string | null;
  asinCount: number | null;
  isFresh: boolean;
  openBy: string | null;
}

/**
 * Kiểm tra trước danh sách cụm từ người dùng nhập: cụm nào chưa có, cụm nào đã có lịch sử / đang chờ trong hàng.
 * Không ghi DB.
 */
export async function previewRequestKeywords(
  teamId: string,
  keywords: string[],
): Promise<{
  freshKeywords: string[];
  existingKeywords: ExistingKeywordPreview[];
  mergedInBatch: Array<{ keyword: string; into: string }>;
}> {
  const sql = await getDatabaseClient();
  const heads = await productHeadsCached();
  const rows = await sql<
    Array<{
      id: string;
      keyword: string;
      merged_into: string | null;
      created_at: Date;
      run_id: string | null;
      done_at: Date | null;
      asin_count: number | null;
    }>
  >`
    SELECT w.id, w.keyword, w.merged_into, w.created_at,
           CASE WHEN r.status = 'completed' THEN r.id ELSE NULL END AS run_id,
           CASE WHEN r.status = 'completed' THEN r.finished_at ELSE NULL END AS done_at,
           CASE WHEN r.status = 'completed' THEN r.asin_count ELSE NULL END AS asin_count
    FROM niche_watch_items w LEFT JOIN niche_research_runs r ON r.id = w.last_run_id
    WHERE w.team_id = ${teamId}
  `;
  const canonical = pickCanonical(
    rows.map((r) => ({ id: r.id, keyword: r.keyword, mergedInto: r.merged_into, lastDoneAt: r.done_at, createdAt: r.created_at })),
    heads,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const openRows = await sql<Array<{ watch_item_id: string; requested_by_name: string }>>`
    SELECT watch_item_id, requested_by_name
    FROM niche_scan_requests
    WHERE team_id = ${teamId} AND status = 'open'
  `;
  const openByWatch = new Map(openRows.map((o) => [o.watch_item_id, o.requested_by_name]));

  const freshKeywords: string[] = [];
  const existingKeywords: ExistingKeywordPreview[] = [];
  const mergedInBatch: Array<{ keyword: string; into: string }> = [];
  const claimedByWatchId = new Map<string, string>();
  const freshCutoff = Date.now() - REUSE_FRESH_DAYS * 86_400_000;

  for (const keyword of keywords) {
    const hit = canonical.get(requestKey(keyword, heads));
    if (!hit) {
      freshKeywords.push(keyword);
      continue;
    }
    const prev = claimedByWatchId.get(hit.id);
    if (prev) {
      mergedInBatch.push({ keyword, into: prev });
      continue;
    }
    claimedByWatchId.set(hit.id, keyword);
    const row = byId.get(hit.id);
    const doneAt = row?.done_at ?? null;
    existingKeywords.push({
      keyword,
      watchItemId: hit.id,
      existingKeyword: hit.keyword,
      lastRunId: row?.run_id ?? null,
      lastFinishedAt: doneAt ? doneAt.toISOString() : null,
      asinCount: row?.asin_count ?? null,
      isFresh: Boolean(doneAt && doneAt.getTime() > freshCutoff),
      openBy: openByWatch.get(hit.id) ?? null,
    });
  }
  return { freshKeywords, existingKeywords, mergedInBatch };
}

export async function createScanRequests(
  teamId: string,
  items: Array<{ id: string; keyword: string }>,
  actor: { id: string; name: string },
  options: {
    expandVariations?: boolean;
    reuseFreshDays?: number;
    forceReuseItemIds?: Set<string>;
    forceRecrawlItemIds?: Set<string>;
  } = {},
): Promise<{ created: number; reused: number; batchId: string; alreadyOpen: AlreadyOpenScanRequest[] }> {
  const batchId = randomUUID();
  if (!items.length) return { created: 0, reused: 0, batchId, alreadyOpen: [] };
  const expandVariations = Boolean(options.expandVariations);
  const sql = await getDatabaseClient();
  // Ngách đang ẩn thì bật lại (máy quét chỉ lấy ngách đang theo dõi)
  await sql`UPDATE niche_watch_items SET active = TRUE WHERE team_id = ${teamId} AND id = ANY(${items.map((i) => i.id)}::uuid[])`;
  // "Lấy cả biến thể con" cần quét thật — không dùng lại
  const fresh = new Map<string, { runId: string; asinCount: number | null }>();
  if ((options.reuseFreshDays || options.forceReuseItemIds?.size) && !expandVariations) {
    const forceIds = Array.from(options.forceReuseItemIds ?? []);
    const rows = await sql<Array<{ id: string; run_id: string; asin_count: number | null }>>`
      SELECT w.id, r.id AS run_id, r.asin_count FROM niche_watch_items w
      JOIN niche_research_runs r ON r.id = w.last_run_id
      WHERE w.team_id = ${teamId} AND w.id = ANY(${items.map((i) => i.id)}::uuid[]) AND r.status = 'completed'
        AND (
          w.id = ANY(${forceIds}::uuid[])
          OR (${options.reuseFreshDays ?? 0} > 0 AND r.finished_at > NOW() - make_interval(days => ${options.reuseFreshDays ?? 0}))
        )
    `;
    for (const r of rows) {
      if (!options.forceRecrawlItemIds?.has(r.id)) {
        fresh.set(r.id, { runId: r.run_id, asinCount: r.asin_count });
      }
    }
  }
  let created = 0;
  let reused = 0;
  const conflicted: Array<{ id: string; keyword: string }> = [];
  const toOpen: Array<{ id: string; keyword: string }> = [];
  for (const item of items) {
    const done = fresh.get(item.id);
    if (done) {
      await sql`
        INSERT INTO niche_scan_requests (team_id, watch_item_id, keyword, requested_by, requested_by_name, batch_id,
                                         expand_variations, status, run_id, asin_count, finished_at)
        VALUES (${teamId}, ${item.id}, ${item.keyword}, ${actor.id}, ${actor.name}, ${batchId}, FALSE, 'done',
                ${done.runId}, ${done.asinCount}, NOW())
      `;
      reused += 1;
      continue;
    }
    toOpen.push(item);
  }
  // Ghi cả lô một lần ("Quét cả bộ ngách" gửi hơn 1.000 ngách); created_at / queue_at cộng dần để giữ đúng thứ tự gửi
  for (let i = 0; i < toOpen.length; i += 500) {
    const chunk = toOpen.slice(i, i + 500);
    const rows = await sql<Array<{ watch_item_id: string }>>`
      INSERT INTO niche_scan_requests (team_id, watch_item_id, keyword, requested_by, requested_by_name, batch_id,
                                       expand_variations, created_at, queue_at)
      SELECT ${teamId}, x.id, x.keyword, ${actor.id}, ${actor.name}, ${batchId}::uuid, ${expandVariations},
             statement_timestamp() + x.ord * INTERVAL '1 microsecond', statement_timestamp() + x.ord * INTERVAL '1 microsecond'
      FROM unnest(${chunk.map((c) => c.id)}::uuid[], ${chunk.map((c) => c.keyword)}::text[]) WITH ORDINALITY AS x(id, keyword, ord)
      ORDER BY x.ord
      ON CONFLICT (watch_item_id) WHERE status = 'open' DO NOTHING
      RETURNING watch_item_id
    `;
    created += rows.length;
    const inserted = new Set(rows.map((r) => r.watch_item_id));
    conflicted.push(...chunk.filter((c) => !inserted.has(c.id)));
  }
  const alreadyOpen: AlreadyOpenScanRequest[] = [];
  if (conflicted.length > 0) {
    const openRows = await sql<Array<{ watch_item_id: string; keyword: string; requested_by_name: string }>>`
      SELECT watch_item_id, keyword, requested_by_name
      FROM niche_scan_requests
      WHERE status = 'open' AND watch_item_id = ANY(${conflicted.map((c) => c.id)}::uuid[])
    `;
    const byWatchId = new Map(openRows.map((r) => [r.watch_item_id, r]));
    for (const c of conflicted) {
      const open = byWatchId.get(c.id);
      if (open) alreadyOpen.push({ keyword: c.keyword, existingKeyword: open.keyword, requestedByName: open.requested_by_name });
    }
  }
  if (reused) await notifyBatchIfFinished(batchId).catch(() => {});
  return { created, reused, batchId, alreadyOpen };
}

/** Người gửi mở trang Yêu cầu quét → đánh dấu các yêu cầu đã xong / lỗi là đã xem. */
export async function markScanRequestsSeen(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_scan_requests SET seen_at = NOW()
    WHERE team_id = ${teamId} AND requested_by = ${actorId} AND status IN ('done', 'failed') AND seen_at IS NULL
    RETURNING id
  `;
  return rows.length;
}

/** Số yêu cầu đã xong / lỗi của tài khoản mà chưa xem (số "mới" ở menu). */
export async function countUnseenScanRequests(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM niche_scan_requests
    WHERE team_id = ${teamId} AND requested_by = ${actorId} AND status IN ('done', 'failed') AND seen_at IS NULL
      AND finished_at > NOW() - make_interval(days => ${MINE_VISIBLE_DAYS})
  `;
  return row?.n ?? 0;
}

const larkPrefKey = (teamId: string, actorId: string) => `niche_lark_notify:${teamId}:${actorId}`;

export async function getNicheLarkSetting(teamId: string, actorId: string): Promise<{ linked: boolean; enabled: boolean }> {
  const sql = await getDatabaseClient();
  const [[conn], [pref]] = await Promise.all([
    sql<Array<{ receive_id: string }>>`
      SELECT receive_id FROM lark_user_connections
      WHERE team_id = ${teamId} AND actor_id = ${actorId} AND enabled
      LIMIT 1
    `.catch(() => []),
    sql<Array<{ value: { enabled?: boolean } | null }>>`
      SELECT value FROM app_settings WHERE key = ${larkPrefKey(teamId, actorId)} LIMIT 1
    `.catch(() => []),
  ]);
  return {
    linked: Boolean(conn?.receive_id),
    enabled: pref?.value?.enabled !== false,
  };
}

export async function setNicheLarkSetting(teamId: string, actorId: string, enabled: boolean): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${larkPrefKey(teamId, actorId)}, ${sql.json({ enabled })}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `;
}

export async function cancelAllWaitingScanRequests(teamId: string, actorId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_scan_requests q
    SET status = 'cancelled', finished_at = NOW()
    WHERE q.team_id = ${teamId}
      AND q.requested_by = ${actorId}
      AND q.status = 'open'
      AND NOT EXISTS (
        SELECT 1 FROM niche_research_runs r
        WHERE r.id = q.run_id AND r.status IN ('running', 'queued', 'crawled')
      )
    RETURNING q.id
  `;
  return rows.length;
}

export async function cancelScanRequest(teamId: string, id: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ batch_id: string | null; watch_item_id: string; created_at: Date }>>`
    UPDATE niche_scan_requests SET status = 'cancelled', finished_at = NOW()
    WHERE team_id = ${teamId} AND id = ${id} AND status = 'open'
      AND NOT EXISTS (SELECT 1 FROM niche_research_runs r WHERE r.id = niche_scan_requests.run_id AND r.status IN ('queued', 'running'))
    RETURNING batch_id, watch_item_id, created_at
  `;
  if (!rows.length) return false;
  await retireRequestOnlyItem(rows[0].watch_item_id, rows[0].created_at);
  if (rows[0].batch_id) await notifyBatchIfFinished(rows[0].batch_id).catch(() => { });
  return true;
}

/**
 * Ngách sinh ra chỉ vì một yêu cầu (quét một lần, chưa quét lần nào, tạo cùng lúc với yêu cầu) mà yêu cầu bị huỷ / sửa
 * sang cụm khác → ẩn đi, để máy quét không quét "ngách một lần chưa quét" đó theo lịch thường.
 */
async function retireRequestOnlyItem(watchItemId: string, requestCreatedAt: Date) {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_watch_items SET active = FALSE
    WHERE id = ${watchItemId} AND frequency = 'once' AND last_run_id IS NULL
      AND created_at >= ${requestCreatedAt}::timestamptz - INTERVAL '1 minute'
      AND NOT EXISTS (SELECT 1 FROM niche_scan_requests q WHERE q.watch_item_id = ${watchItemId} AND q.status = 'open')
  `.catch(() => { });
}

/** Yêu cầu còn chờ (chưa luồng nào nhận) của chính người gửi. */
async function waitingOwnRequest(teamId: string, actorId: string, id: string) {
  const sql = await getDatabaseClient();
  const [row] = await sql<Array<{ id: string; watch_item_id: string; keyword: string; created_at: Date; queue_at: Date }>>`
    SELECT q.id, q.watch_item_id, q.keyword, q.created_at, q.queue_at FROM niche_scan_requests q
    LEFT JOIN niche_research_runs r ON r.id = q.run_id
    WHERE q.team_id = ${teamId} AND q.id = ${id} AND q.requested_by = ${actorId} AND q.status = 'open'
      AND COALESCE(r.status, '') NOT IN ('queued', 'running', 'crawled')
  `;
  return row ?? null;
}

export class ScanRequestError extends Error { }

/** Sửa cụm từ của yêu cầu chưa bắt đầu quét (chỉ người gửi). Giữ nguyên chỗ trong hàng. */
export async function editScanRequest(
  teamId: string,
  actor: { id: string; name: string },
  id: string,
  rawKeyword: string,
): Promise<{ keyword: string }> {
  const keyword = normalizeWatchKeyword(rawKeyword);
  if (keyword.length < 3 || keyword.length > 120) throw new ScanRequestError("Cụm từ cần 3–120 ký tự.");
  const req = await waitingOwnRequest(teamId, actor.id, id);
  if (!req) throw new ScanRequestError("Chỉ sửa được yêu cầu của bạn khi chưa bắt đầu quét.");
  if (req.keyword === keyword) return { keyword };
  const sql = await getDatabaseClient();
  const matched = (await resolveRequestKeywords(teamId, [keyword])).get(keyword);
  let watchItemId = matched?.id ?? null;
  if (watchItemId) {
    await sql`UPDATE niche_watch_items SET active = TRUE WHERE team_id = ${teamId} AND id = ${watchItemId}`;
  } else {
    await addWatchItems({ teamId, actorId: actor.id, actorName: actor.name, frequency: "once", items: [{ keyword }] });
    const [item] = await sql<Array<{ id: string }>>`SELECT id FROM niche_watch_items WHERE team_id = ${teamId} AND keyword = ${keyword}`;
    watchItemId = item?.id ?? null;
  }
  if (!watchItemId) throw new ScanRequestError("Không tạo được ngách cho cụm từ mới.");
  try {
    await sql`
      UPDATE niche_scan_requests SET keyword = ${keyword}, watch_item_id = ${watchItemId}, run_id = NULL, error = NULL, attempts = 0
      WHERE id = ${id} AND status = 'open'
    `;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new ScanRequestError(`“${keyword}” (hoặc cụm tương đương) đã có trong hàng chờ.`);
    throw error;
  }
  await retireRequestOnlyItem(req.watch_item_id, req.created_at);
  return { keyword };
}

/**
 * Xếp lại hàng chờ riêng của người gửi: "up" / "down" đổi chỗ với yêu cầu đang chờ kế bên, "first" lên đầu hàng riêng.
 * (Thứ tự chung vẫn chia lượt công bằng giữa người gửi — xếp lại chỉ đổi cụm nào của mình đi trước.)
 */
export async function moveScanRequest(teamId: string, actorId: string, id: string, dir: "up" | "down" | "first") {
  const req = await waitingOwnRequest(teamId, actorId, id);
  if (!req) throw new ScanRequestError("Yêu cầu đã bắt đầu quét hoặc không còn.");
  const sql = await getDatabaseClient();
  const mine = await sql<Array<{ id: string; queue_at: Date }>>`
    SELECT q.id, q.queue_at FROM niche_scan_requests q
    LEFT JOIN niche_research_runs r ON r.id = q.run_id
    WHERE q.team_id = ${teamId} AND q.requested_by = ${actorId} AND q.status = 'open'
      AND COALESCE(r.status, '') NOT IN ('queued', 'running', 'crawled')
    ORDER BY q.queue_at, q.id
  `;
  const i = mine.findIndex((r) => r.id === id);
  if (dir === "first") {
    if (i <= 0) return;
    await sql`UPDATE niche_scan_requests SET queue_at = ${mine[0].queue_at}::timestamptz - INTERVAL '1 millisecond' WHERE id = ${id}`;
    return;
  }
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= mine.length) return;
  const a = mine[i];
  const b = mine[j];
  await sql.begin(async (tx) => {
    await tx`UPDATE niche_scan_requests SET queue_at = ${b.queue_at} WHERE id = ${a.id}`;
    await tx`UPDATE niche_scan_requests SET queue_at = ${a.queue_at} WHERE id = ${b.id}`;
  });
}

/** "Đưa lên đầu" hàng chờ chung (ai trong team cũng bấm được) / bỏ ưu tiên. */
export async function pinScanRequest(teamId: string, id: string, pin: boolean): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_scan_requests SET pinned_at = ${pin ? sql`clock_timestamp()` : null}
    WHERE team_id = ${teamId} AND id = ${id} AND status = 'open'
    RETURNING id
  `;
  return rows.length > 0;
}

/** Đưa yêu cầu đang mở của các ngách lên đầu hàng chờ chung (nút quét lại ở trang chi tiết ngách); on = false → bỏ ưu tiên. */
export async function pinOpenRequestsOfItems(teamId: string, watchItemIds: string[], on = true): Promise<number> {
  if (!watchItemIds.length) return 0;
  const sql = await getDatabaseClient();
  const rows = await sql`
    UPDATE niche_scan_requests SET pinned_at = ${on ? sql`clock_timestamp()` : null}
    WHERE team_id = ${teamId} AND watch_item_id = ANY(${watchItemIds}::uuid[]) AND status = 'open'
    RETURNING id
  `;
  return rows.length;
}

/** Máy quét nhận ngách → gắn lượt vào yêu cầu đang mở của ngách (nếu có). */
export async function attachScanRequestRun(watchItemId: string, runId: string) {
  const sql = await getDatabaseClient();
  await sql`UPDATE niche_scan_requests SET run_id = ${runId} WHERE watch_item_id = ${watchItemId} AND status = 'open'`;
}

/** Trả xem ngách có yêu cầu cá nhân đang mở không và có bật bung biến thể không. */
export async function openScanRequestFlags(watchItemId: string): Promise<{ isRequest: boolean; expandVariations: boolean }> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ expand_variations: boolean }>>`
    SELECT expand_variations FROM niche_scan_requests
    WHERE watch_item_id = ${watchItemId} AND status = 'open'
    ORDER BY expand_variations DESC
    LIMIT 1
  `;
  return {
    isRequest: rows.length > 0,
    expandVariations: Boolean(rows[0]?.expand_variations),
  };
}

/** Kiểm tra yêu cầu quét đang mở của ngách có bật "Lấy cả biến thể con" không. */
export async function openScanRequestExpandVariations(watchItemId: string): Promise<boolean> {
  return (await openScanRequestFlags(watchItemId)).expandVariations;
}

  /**
   * Lượt của ngách kết thúc → cập nhật yêu cầu mở. Xong → done. Lỗi có hẹn thử lại (mạng, SellerSprite chặn) → vẫn mở;
   * lỗi khác → cộng lần lỗi, đủ SCAN_REQUEST_MAX_ATTEMPTS thì thành failed.
   */
  export async function finishScanRequest(
    watchItemId: string,
    runId: string,
    outcome: { status: "completed"; asinCount: number } | { status: "failed"; error: string; willRetry: boolean },
  ): Promise<boolean> {
    const sql = await getDatabaseClient();
    if (outcome.status === "completed") {
      const done = await sql<Array<{ batch_id: string | null }>>`
      UPDATE niche_scan_requests SET status = 'done', run_id = ${runId}, asin_count = ${outcome.asinCount}, error = NULL,
        finished_at = NOW()
      WHERE watch_item_id = ${watchItemId} AND status = 'open'
      RETURNING batch_id
    `;
      for (const r of done) if (r.batch_id) await notifyBatchIfFinished(r.batch_id);
      return done.length > 0;
    }
    const error = outcome.error.slice(0, 500);
    if (outcome.willRetry) {
      await sql`UPDATE niche_scan_requests SET run_id = ${runId}, error = ${error} WHERE watch_item_id = ${watchItemId} AND status = 'open'`;
      return false;
    }
    const failed = await sql<Array<{ batch_id: string | null; status: string }>>`
    UPDATE niche_scan_requests SET run_id = ${runId}, error = ${error}, attempts = attempts + 1,
      status = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN 'failed' ELSE status END,
      finished_at = CASE WHEN attempts + 1 >= ${SCAN_REQUEST_MAX_ATTEMPTS} THEN NOW() ELSE finished_at END
    WHERE watch_item_id = ${watchItemId} AND status = 'open'
    RETURNING batch_id, status
  `;
    for (const r of failed) if (r.batch_id && r.status === "failed") await notifyBatchIfFinished(r.batch_id);
    return false;
  }

  /**
   * Cả đợt không còn yêu cầu mở (xong / lỗi / huỷ hết) và chưa báo → nhắn Lark riêng cho người gửi (tài khoản Lark đã
   * nối ở Cài đặt → Thông báo Lark). Máy Mac không gửi Lark (lark-notifications.ts) — chỉ in ra log để xem trước.
   */
  /** "10:27 ngày 11/12" (giờ VN). */
  function sentAt(d: Date) {
    const tz = "Asia/Ho_Chi_Minh";
    const hm = d.toLocaleTimeString("vi-VN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
    return `${hm} ngày ${d.toLocaleDateString("vi-VN", { timeZone: tz, day: "2-digit", month: "2-digit" })}`;
  }

  export async function notifyBatchIfFinished(batchId: string) {
    const sql = await getDatabaseClient();
    // Gộp một tin cho mỗi người gửi: chỉ báo khi người đó KHÔNG còn yêu cầu nào đang chờ/đang quét (gửi từng cụm một
    // vẫn chỉ nhận một tin). Giành quyền báo trong cùng câu lệnh để hai luồng xong cùng lúc không nhắn trùng.
    const [owner] = await sql<Array<{ team_id: string; requested_by: string }>>`
    SELECT team_id, requested_by FROM niche_scan_requests WHERE batch_id = ${batchId} LIMIT 1
  `;
    if (!owner) return;
    const claimed = await sql<Array<{ team_id: string; requested_by: string; id: string }>>`
    UPDATE niche_scan_requests SET notified_at = NOW()
    WHERE team_id = ${owner.team_id} AND requested_by = ${owner.requested_by} AND notified_at IS NULL
      AND status IN ('done', 'failed', 'cancelled') AND created_at > NOW() - INTERVAL '3 days'
      AND NOT EXISTS (
        SELECT 1 FROM niche_scan_requests o
        WHERE o.team_id = ${owner.team_id} AND o.requested_by = ${owner.requested_by} AND o.status = 'open'
      )
    RETURNING team_id, requested_by, id
  `;
    if (!claimed.length) return;
    const ids = claimed.map((c) => c.id);
    const rows = await sql<Array<{ keyword: string; status: string; asin_count: number | null; error: string | null; created_at: Date }>>`
    SELECT keyword, status, asin_count, error, created_at FROM niche_scan_requests
    WHERE id IN ${sql(ids)} AND status <> 'cancelled' ORDER BY created_at
  `;
    if (!rows.length) return;
    const { team_id: teamId, requested_by: actorId } = claimed[0];
    const larkSetting = await getNicheLarkSetting(teamId, actorId);
    if (!larkSetting.enabled) return;
    const done = rows.filter((r) => r.status === "done");
    const failed = rows.filter((r) => r.status === "failed");
    const list = rows
      .slice(0, 15)
      .map((r) => (r.status === "done" ? `• ${r.keyword}: ${r.asin_count ?? 0} ASIN` : `• ${r.keyword}: lỗi — ${(r.error ?? "").slice(0, 80)}`));
    const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://ncehub.net").replace(/\/$/, "");
    const text = [
      `🔎 Yêu cầu quét ngách gửi từ ${sentAt(rows[0].created_at)} đã xong hết: ${done.length}/${rows.length} cụm từ có kết quả${failed.length ? `, ${failed.length} lỗi` : ""}.`,
      ...list,
      ...(rows.length > 15 ? [`… và ${rows.length - 15} cụm từ nữa`] : []),
      `Xem kết quả: ${appUrl}/?view=niche&section=requests`,
    ].join("\n");
    const [conn] = await sql<Array<{ receive_id: string; receive_id_type: "email" | "open_id" | "user_id" }>>`
    SELECT receive_id, receive_id_type FROM lark_user_connections
    WHERE team_id = ${teamId} AND actor_id = ${actorId} AND enabled
  `.catch(() => []);
    if (!conn) {
      console.log(`[Yêu cầu quét] ${actorId} chưa nối Lark — không nhắn được:\n${text}`);
      return;
    }
    if (larkSendingDisabledOnThisMachine()) {
      console.log(`[Yêu cầu quét] (máy Mac không gửi Lark) sẽ nhắn ${conn.receive_id}:\n${text}`);
      return;
    }
    await sendLarkTextNotification(text, { receiveId: conn.receive_id, receiveIdType: conn.receive_id_type }).catch((error) =>
      console.warn("[Yêu cầu quét] Không nhắn Lark được:", error instanceof Error ? error.message : error),
    );
  }

  /** "2/4 Tra số liệu SellerSprite" → 2. */
  function stepOf(progress: string | null): number | null {
    const m = progress?.match(/^(\d)\/4\b/);
    return m ? Number(m[1]) : null;
  }

  interface RequestRow {
    id: string;
    pinned_at: Date | null;
    run_host: string | null;
    batch_id: string | null;
    requested_by: string;
    seen_at: Date | null;
    watch_item_id: string;
    keyword: string;
    watch_keyword: string | null;
    requested_by_name: string;
    created_at: Date;
    status: ScanRequestStatus;
    attempts: number;
    run_id: string | null;
    asin_count: number | null;
    error: string | null;
    finished_at: Date | null;
    expand_variations: boolean;
    run_status: string | null;
    run_progress: string | null;
    run_started_at: Date | null;
    run_finished_at: Date | null;
    run_asin_count: number | null;
  }

  /**
   * Tóm tắt của các lượt đã xong, nhớ trong bộ nhớ server: đọc lại ~2.900 tóm tắt mỗi lần trang tự tải mất ~700 ms, không
   * đọc thì ~17 ms (đo production 31/12/2026). Đổi cờ lạc đề hoặc quá 10 phút thì đọc lại hết.
   */
  const SUMMARY_CACHE_MS = 10 * 60_000;
  let summaryCache = { version: -1, at: 0, byRun: new Map<string, RunSummary | null>() };

  async function runSummaries(runIds: string[]): Promise<Map<string, RunSummary | null>> {
    const version = overviewDataVersion();
    if (summaryCache.version !== version || Date.now() - summaryCache.at > SUMMARY_CACHE_MS) {
      summaryCache = { version, at: Date.now(), byRun: new Map() };
    }
    const { byRun } = summaryCache;
    const missing = [...new Set(runIds)].filter((id) => !byRun.has(id));
    if (missing.length) {
      const sql = await getDatabaseClient();
      const rows = await sql<Array<{ id: string; summary: RunSummary | null }>>`
        SELECT r.id, CASE WHEN r.summary IS NULL THEN NULL ELSE jsonb_build_object(
                 'podSales', s."podSales", 'asinCount', s."asinCount", 'avgReviews', s."avgReviews",
                 'top10MedianReviews', s."top10MedianReviews", 'newWinners', s."newWinners", 'medianPrice', s."medianPrice",
                 'fbaPct', s."fbaPct", 'top', COALESCE(s."top", '[]'::jsonb)
               ) END AS summary
        FROM niche_research_runs r
        LEFT JOIN LATERAL jsonb_to_record(r.summary) AS s(
          "podSales" jsonb, "asinCount" jsonb, "avgReviews" jsonb, "top10MedianReviews" jsonb, "newWinners" jsonb,
          "medianPrice" jsonb, "fbaPct" jsonb, "top" jsonb
        ) ON TRUE
        WHERE r.id = ANY(${missing}::uuid[])
      `;
      // Chưa có tóm tắt (đang tính bù ở nền) thì không nhớ, lần sau đọc lại
      for (const r of rows) if (r.summary) byRun.set(r.id, r.summary);
    }
    return byRun;
  }

  /**
   * Hàng chờ của team (yêu cầu mở + xong / lỗi trong 24 giờ), hoặc `mine`: yêu cầu của một tài khoản trong 30 ngày.
   */
  export async function listScanRequests(
    teamId: string,
    /** others: kèm yêu cầu của người khác trong cùng khoảng 30 ngày (trang Ngách của tôi → "Mọi người"). */
    options: { actorId?: string; mine?: boolean; others?: boolean } = {},
  ): Promise<{ requests: ScanRequestView[]; queue: ScanQueueInfo }> {
    const sql = await getDatabaseClient();
    const mineOnly = Boolean(options.mine && options.actorId);
    const [rows, waitingOrder, info] = await Promise.all([
      sql<RequestRow[]>`
      SELECT q.id, q.pinned_at, r.options->>'scannerHost' AS run_host, q.batch_id, q.requested_by, q.seen_at, q.watch_item_id, q.keyword, w.keyword AS watch_keyword, q.requested_by_name, q.created_at, q.status, q.attempts, e.run_id,
             CASE WHEN e.run_id IS DISTINCT FROM q.run_id THEN NULL ELSE q.asin_count END AS asin_count,
             q.error, q.finished_at, q.expand_variations,
             r.status AS run_status, r.progress AS run_progress, r.started_at AS run_started_at,
             r.finished_at AS run_finished_at, r.asin_count AS run_asin_count
      FROM niche_scan_requests q
      LEFT JOIN niche_watch_items w ON w.id = q.watch_item_id
      -- Yêu cầu đã xong của keyword đã gộp vào keyword khác ("sister gift" → "sister"): hiện kết quả mới nhất của
      -- keyword đã giữ lại
      LEFT JOIN LATERAL (
        SELECT CASE
          WHEN q.status = 'done' AND w.keyword IS DISTINCT FROM q.keyword
               AND EXISTS (SELECT 1 FROM niche_research_runs x WHERE x.id = w.last_run_id AND x.status = 'completed')
          THEN w.last_run_id ELSE q.run_id END AS run_id
      ) e ON TRUE
      LEFT JOIN niche_research_runs r ON r.id = e.run_id
      WHERE q.team_id = ${teamId}
        ${mineOnly
          ? sql`${options.others ? sql`` : sql`AND q.requested_by = ${options.actorId!}`} AND q.created_at > NOW() - make_interval(days => ${MINE_VISIBLE_DAYS})`
          : sql`AND (q.status = 'open' OR q.finished_at > NOW() - make_interval(hours => ${FINISHED_VISIBLE_HOURS}))`}
      ORDER BY (q.status = 'open') DESC, q.created_at
    `,
      // Thứ tự chờ chung của mọi team (máy quét dùng chung) — đúng thứ tự máy quét lấy (view niche_scan_request_queue:
      // "Đưa lên đầu" trước, rồi chia lượt công bằng giữa người gửi), bỏ yêu cầu đang quét
      sql<Array<{ id: string }>>`
      SELECT o.id FROM niche_scan_request_queue o
      JOIN niche_scan_requests q ON q.id = o.id
      LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE COALESCE(r.status, '') NOT IN ('running', 'queued')
      ORDER BY o.ord
    `,
      queueInfo(),
    ]);
    const summaries = await runSummaries(rows.flatMap((r) => (r.status === "done" && r.run_id ? [r.run_id] : [])));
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
        batchId: r.batch_id ?? r.id,
        mine: options.actorId != null && r.requested_by === options.actorId,
        unseen: options.actorId != null && r.requested_by === options.actorId && (r.status === "done" || r.status === "failed") && !r.seen_at,
        pinned: r.status === "open" && r.pinned_at != null,
        // "nceminipc/us2" → "us2"
        lane: running && r.run_host ? (r.run_host.split("/").pop() ?? r.run_host) : null,
        watchItemId: r.watch_item_id,
        keyword: r.keyword,
        watchKeyword: r.watch_keyword && r.watch_keyword !== r.keyword ? r.watch_keyword : null,
        reusedRunAt:
          r.status === "done" && r.run_finished_at && r.run_finished_at < r.created_at ? r.run_finished_at.toISOString() : null,
        requestedById: r.requested_by,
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
        summary: r.status === "done" && r.run_id ? (summaries.get(r.run_id) ?? null) : null,
        attempts: r.attempts,
        error: r.status === "done" ? null : r.error,
        expandVariations: Boolean(r.expand_variations),
      };
    });
    // Một keyword một dòng: các yêu cầu đã xong cùng keyword (gõ khác nhau, đã gộp) chỉ giữ yêu cầu mới nhất. Kèm người
    // khác thì giữ theo từng người (thống kê theo người); trình duyệt gộp tiếp khi xem chung (latestPerKeyword)
    const doneKey = (r: ScanRequestView) => (options.others ? `${r.requestedById}|${r.watchItemId}` : r.watchItemId);
    const latestDone = new Map<string, ScanRequestView>();
    for (const r of requests) {
      if (r.stage !== "done") continue;
      const cur = latestDone.get(doneKey(r));
      if (!cur || r.createdAt > cur.createdAt) latestDone.set(doneKey(r), r);
    }
    return { requests: requests.filter((r) => r.stage !== "done" || latestDone.get(doneKey(r)) === r), queue: info };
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

/** Máy đang quét gì ngoài các yêu cầu đang mở — để "Tiến độ & hàng chờ" không trống khi máy vẫn chạy. */
export async function listLiveRunsWithoutRequest(teamId: string): Promise<LiveScanRun[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<
    Array<{ id: string; seed_keyword: string; owner_names: string[] | null; host: string | null; progress: string | null; at: Date }>
  >`
    SELECT r.id, r.seed_keyword, w.owner_names, r.options->>'scannerHost' AS host, r.progress, COALESCE(r.started_at, r.created_at) AS at
    FROM niche_research_runs r
    LEFT JOIN niche_watch_items w ON w.id = r.watch_item_id
    WHERE r.team_id = ${teamId} AND r.created_at > NOW() - INTERVAL '6 hours' AND r.status IN ('queued', 'running')
      AND NOT EXISTS (SELECT 1 FROM niche_scan_requests q WHERE q.watch_item_id = r.watch_item_id AND q.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM niche_store_requests s WHERE s.run_id = r.id)
    ORDER BY r.created_at
    LIMIT 20
  `;
  return rows.map((r) => ({
    runId: r.id,
    keyword: r.seed_keyword,
    ownerNames: r.owner_names ?? [],
    lane: r.host ? (r.host.split("/").pop() ?? r.host) : null,
    step: stepOf(r.progress),
    progress: r.progress,
    startedAt: r.at.toISOString(),
  }));
}

/** Có yêu cầu quét của người dùng (cụm từ hoặc store) đang chờ chưa ai nhận không — New Releases nhường luồng khi có. */
export async function hasWaitingUserRequests(): Promise<boolean> {
  const sql = await getDatabaseClient();
  const [row] = await sql<Array<{ waiting: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM niche_scan_requests q LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.status = 'open' AND COALESCE(r.status, '') NOT IN ('queued', 'running', 'completed')
    ) OR EXISTS (
      SELECT 1 FROM niche_store_requests q LEFT JOIN niche_research_runs r ON r.id = q.run_id
      WHERE q.status = 'open' AND COALESCE(r.status, '') NOT IN ('queued', 'running')
    ) AS waiting
  `;
  return Boolean(row?.waiting);
}
