// Đọc / ghi danh sách theo dõi + từ điển ngách (bảng niche_watch_items, niche_taxonomy).
import "server-only";

import { getAppSetting, getDatabaseClient } from "../db";
import { aiUsageCostUsd, type AiUsage } from "./ai-usage";
import { fbmKeyword } from "./fbm-keyword";
import { GIFTS_PRODUCT_TYPE, pickGiftsTabIds } from "./gifts-tab";
import { productHeadsCached } from "./product-heads";
import type { SearchHit } from "./types";
import {
  buildWatchKeyword,
  DEAD_NICHE_EMPTY_RUNS,
  DEAD_NICHE_RESCAN_DAYS,
  dueIntervalHours,
  weeklyDueCutoff,
  FAILED_RETRY_HOURS,
  normalizeWatchKeyword,
  type TaxonomyEntry,
  type WatchFrequency,
  type WatchItem,
} from "./watch";

interface WatchRow {
  id: string;
  team_id: string;
  keyword: string;
  niche: string | null;
  niche_group: string | null;
  product_type: string | null;
  frequency: WatchFrequency;
  active: boolean;
  owner_ids: string[];
  owner_names: string[];
  last_run_id: string | null;
  last_run_at: Date | null;
  last_status: string | null;
  last_error?: string | null;
  priority_at?: Date | null;
  deep_scan?: boolean;
  created_at: Date;
}

function toItem(row: WatchRow): WatchItem {
  return {
    id: row.id,
    keyword: row.keyword,
    niche: row.niche,
    nicheGroup: row.niche_group,
    productType: row.product_type,
    frequency: row.frequency,
    active: row.active,
    ownerIds: row.owner_ids ?? [],
    ownerNames: row.owner_names ?? [],
    lastRunId: row.last_run_id,
    lastRunAt: row.last_run_at?.toISOString() ?? null,
    lastStatus: row.last_status,
    ...(row.last_error !== undefined ? { lastError: row.last_error } : {}),
    ...(row.priority_at ? { priorityAt: row.priority_at.toISOString() } : {}),
    ...(row.deep_scan ? { deepScan: true } : {}),
    createdAt: row.created_at.toISOString(),
  };
}

export async function listTaxonomy(): Promise<TaxonomyEntry[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ group_name: string; niche: string }[]>`
    SELECT group_name, niche FROM niche_taxonomy ORDER BY group_name, id
  `;
  return rows.map((r) => ({ group: r.group_name, niche: r.niche }));
}

export async function listWatchItems(teamId: string): Promise<WatchItem[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<WatchRow[]>`
    SELECT w.*, CASE WHEN w.last_status = 'failed' THEN r.error END AS last_error
    FROM niche_watch_items w
    LEFT JOIN niche_research_runs r ON r.id = w.last_run_id
    WHERE w.team_id = ${teamId} ORDER BY w.created_at DESC
  `;
  return rows.map(toItem);
}

/**
 * "Quét lại tất cả ngách lỗi": xoá mốc lần chạy của ngách lỗi đang bật → máy quét lấy chúng ngay lượt tới
 * (listDueWatchItems ưu tiên ngách lỗi trước), không phải đợi đủ FAILED_RETRY_HOURS. Trả về các ngách đó.
 */
export async function retryFailedWatchItems(teamId: string): Promise<Array<{ id: string; keyword: string }>> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string; keyword: string }>>`
    UPDATE niche_watch_items SET last_run_at = NULL
    WHERE team_id = ${teamId} AND active AND last_status = 'failed'
    RETURNING id, keyword
  `;
  return rows.map((r) => ({ id: r.id, keyword: r.keyword }));
}

export async function getWatchItem(teamId: string, id: string): Promise<WatchItem | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<WatchRow[]>`SELECT * FROM niche_watch_items WHERE team_id = ${teamId} AND id = ${id}`;
  return rows[0] ? toItem(rows[0]) : null;
}

export interface WatchInput {
  keyword?: string;
  niche?: string | null;
  nicheGroup?: string | null;
  productType?: string | null;
  /** Quét FBM: keyword "personalized <ngách> <phôi>", vẫn gắn ngách + phôi để nằm đúng tab phôi ở Khám phá ngách. */
  fbm?: boolean;
}

/**
 * Thêm keyword vào danh sách theo dõi. Keyword đã có (người khác chọn trùng) thì chỉ thêm người theo dõi,
 * không tạo bản thứ hai — mỗi keyword chỉ chạy một lần mỗi kỳ.
 */
export async function addWatchItems(input: {
  teamId: string;
  actorId: string;
  actorName: string;
  frequency: WatchFrequency;
  items: WatchInput[];
}): Promise<number> {
  const sql = await getDatabaseClient();
  let added = 0;
  for (const item of input.items) {
    const base = item.niche && item.productType
      ? buildWatchKeyword(item.niche, item.productType)
      : normalizeWatchKeyword(item.keyword ?? "");
    const keyword = item.fbm ? fbmKeyword(base) : base;
    if (keyword.length < 3 || keyword.length > 120) continue;
    await sql`
      INSERT INTO niche_watch_items
        (team_id, keyword, niche, niche_group, product_type, frequency, owner_ids, owner_names)
      VALUES (${input.teamId}, ${keyword}, ${item.niche ?? null}, ${item.nicheGroup ?? null},
              ${item.productType ? normalizeWatchKeyword(item.productType) : null}, ${input.frequency},
              ${[input.actorId]}, ${[input.actorName]})
      ON CONFLICT (team_id, keyword) DO UPDATE SET
        -- Keyword đã gộp vào keyword khác (merged_into): giữ ẩn — dòng chính đã search cả keyword này
        active = CASE WHEN niche_watch_items.merged_into IS NOT NULL THEN niche_watch_items.active ELSE TRUE END,
        owner_ids = CASE WHEN ${input.actorId} = ANY(niche_watch_items.owner_ids) THEN niche_watch_items.owner_ids
                         ELSE niche_watch_items.owner_ids || ${input.actorId}::text END,
        owner_names = CASE WHEN ${input.actorId} = ANY(niche_watch_items.owner_ids) THEN niche_watch_items.owner_names
                           ELSE niche_watch_items.owner_names || ${input.actorName}::text END,
        -- Ai chọn hằng ngày thì keyword chạy hằng ngày
        frequency = CASE WHEN ${input.frequency} = 'daily' THEN 'daily' ELSE niche_watch_items.frequency END
    `;
    added += 1;
  }
  return added;
}

export async function updateWatchItem(
  teamId: string,
  id: string,
  patch: { active?: boolean; frequency?: WatchFrequency },
) {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_watch_items SET
      active = COALESCE(${patch.active ?? null}::boolean, active),
      frequency = COALESCE(${patch.frequency ?? null}::text, frequency)
    WHERE team_id = ${teamId} AND id = ${id}
  `;
}

/**
 * Thao tác hàng loạt trên các ngách đã chọn ở trang "Quản lý quét". retry = xoá mốc lần chạy để máy quét lấy lại
 * sớm (chỉ ngách đang bật). Trả về số ngách bị đổi.
 */
export async function bulkUpdateWatchItems(
  teamId: string,
  ids: string[],
  action: "pause" | "resume" | "retry" | "frequency",
  frequency?: WatchFrequency,
): Promise<number> {
  if (ids.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows =
    action === "retry"
      ? await sql`UPDATE niche_watch_items SET last_run_at = NULL
          WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) AND active RETURNING id`
      : action === "frequency"
        ? await sql`UPDATE niche_watch_items SET frequency = ${frequency ?? "once"}
            WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) RETURNING id`
        : await sql`UPDATE niche_watch_items SET active = ${action === "resume"}
            WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) RETURNING id`;
  return rows.length;
}

/** Bỏ theo dõi: gỡ người này; không còn ai theo dõi thì xoá keyword (các lượt đã chạy vẫn giữ). */
export async function unfollowWatchItem(teamId: string, id: string, actorId: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<{ owner_ids: string[]; owner_names: string[] }[]>`
    SELECT owner_ids, owner_names FROM niche_watch_items WHERE team_id = ${teamId} AND id = ${id}
  `;
  if (!rows[0]) return;
  const index = rows[0].owner_ids.indexOf(actorId);
  const ownerIds = rows[0].owner_ids.filter((_, i) => i !== index);
  const ownerNames = rows[0].owner_names.filter((_, i) => i !== index);
  if (index < 0 || ownerIds.length === 0) {
    await sql`DELETE FROM niche_watch_items WHERE team_id = ${teamId} AND id = ${id}`;
    return;
  }
  await sql`
    UPDATE niche_watch_items SET owner_ids = ${ownerIds}, owner_names = ${ownerNames}
    WHERE team_id = ${teamId} AND id = ${id}
  `;
}

/** Ghi kết quả lượt chạy gần nhất lên keyword theo dõi. */
/**
 * Ngách hằng tuần chưa "chết": ngách 0 ASIN DEAD_NICHE_EMPTY_RUNS lượt liền chỉ tới hạn lại sau DEAD_NICHE_RESCAN_DAYS
 * ngày (đỡ tốn SellerSprite + AI). Dùng trong điều kiện tới hạn hằng tuần.
 */
function notDead(sql: Awaited<ReturnType<typeof getDatabaseClient>>) {
  return sql`(empty_streak < ${DEAD_NICHE_EMPTY_RUNS} OR last_run_at < NOW() - make_interval(days => ${DEAD_NICHE_RESCAN_DAYS}))`;
}

/**
 * Ghi lượt chạy gần nhất của ngách. asinCount (lượt xong): số ASIN đúng chủ đề — 0 thì cộng empty_streak, có thì về 0.
 */
export async function recordWatchRun(
  watchItemId: string,
  runId: string,
  status: string,
  retryAt: Date | null = null,
  asinCount: number | null = null,
) {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_watch_items SET last_run_id = ${runId}, last_run_at = NOW(), last_status = ${status}, priority_at = NULL,
      retry_at = ${retryAt},
      empty_streak = CASE WHEN ${asinCount}::int IS NULL THEN empty_streak
                          WHEN ${asinCount}::int = 0 THEN empty_streak + 1 ELSE 0 END
    WHERE id = ${watchItemId}
  `;
}

/**
 * Keyword tới hạn chạy lại (mọi team): chưa chạy lần nào trước, rồi hằng ngày, rồi lâu chưa chạy nhất.
 * hits: "with" = chỉ ngách đã có sẵn kết quả search Amazon (quét trước, chờ SellerSprite); "without" = chỉ ngách chưa có
 * (để quét trước Amazon); bỏ trống = mọi ngách, ngách có sẵn kết quả search lên trước (xử lý nhanh, không cần Amazon).
 */
/**
 * Đảo lỗi sang luồng khác (17/12: proxy us1 hỏng, us1 lỗi nhanh nên rảnh trước, nhận lại đúng yêu cầu đứng đầu
 * hàng chờ 9 lần liền). Khi có luồng khác vừa chạy xong tốt trong 60 phút qua thì luồng đang xin việc:
 * - bỏ qua ngách chính nó đã quét lỗi trong 6 giờ qua (luồng khác thử lại);
 * - nếu 3 lượt gần nhất của nó (trong 2 giờ) đều lỗi: không nhận yêu cầu quét của người dùng.
 * Lỗi SellerSprite không tính (31/12: SellerSprite chập chờn, cả 4 luồng dùng chung một tài khoản nên đều "lỗi 3 lượt" → yêu cầu
 * người dùng bị gạt, máy đi quét danh sách nền): đổi luồng cũng không hết, cứ theo đúng hàng chờ.
 * Không còn luồng nào chạy tốt thì giữ như cũ (mọi luồng cùng thử), để không treo hàng chờ.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function laneAvoid(sql: Awaited<ReturnType<typeof getDatabaseClient>>, host: string, openRequest: any) {
  const otherLaneOk = sql`EXISTS (
    SELECT 1 FROM niche_research_runs o
    WHERE o.status = 'completed' AND o.finished_at > NOW() - INTERVAL '60 minutes'
      AND o.options->>'scannerHost' IS DISTINCT FROM ${host} AND o.options ? 'scannerHost'
  )`;
  const laneFailing = sql`(
    SELECT count(*) = 3 AND bool_and(x.status = 'failed') FROM (
      SELECT status FROM niche_research_runs
      WHERE options->>'scannerHost' = ${host} AND created_at > NOW() - INTERVAL '2 hours' AND status IN ('completed', 'crawled', 'failed')
        AND NOT (status = 'failed' AND COALESCE(error, '') ILIKE '%sellersprite%')
      ORDER BY created_at DESC LIMIT 3
    ) x
  )`;
  return sql`AND NOT (${otherLaneOk} AND (
    EXISTS (
      SELECT 1 FROM niche_research_runs f
      WHERE f.watch_item_id = niche_watch_items.id AND f.status = 'failed'
        AND f.options->>'scannerHost' = ${host} AND f.created_at > NOW() - INTERVAL '6 hours'
        AND COALESCE(f.error, '') NOT ILIKE '%sellersprite%'
    )
    OR (${openRequest} IS NOT NULL AND ${laneFailing})
  ))`;
}

export async function listDueWatchItems(
  limit: number,
  teamId?: string,
  hits?: "with" | "without",
  /** Luồng quét đang xin việc: ngách luồng này vừa quét lỗi thì để luồng khác thử lại (khi có luồng khác đang chạy tốt). */
  laneHost?: string,
): Promise<Array<WatchItem & { teamId: string }>> {
  const sql = await getDatabaseClient();
  const hasHits = sql`EXISTS (
    SELECT 1 FROM niche_watch_resume_hits h
    WHERE h.watch_item_id = niche_watch_items.id AND h.saved_at > NOW() - make_interval(hours => ${RESUME_HITS_MAX_HOURS})
  )`;
  // Yêu cầu quét đang mở của ngách (trang Yêu cầu quét / "Thêm & quét", scan-requests.ts): thứ tự trong hàng chờ —
  // chia lượt công bằng giữa người gửi, "Đưa lên đầu" trước hết (view niche_scan_request_queue, migration 219)
  const openRequest = sql`(SELECT rq.ord FROM rq WHERE rq.watch_item_id = niche_watch_items.id)`;
  const rows = await sql<WatchRow[]>`
    WITH rq AS (SELECT watch_item_id, MIN(ord) AS ord FROM niche_scan_request_queue GROUP BY watch_item_id)
    SELECT * FROM niche_watch_items
    WHERE active AND (${teamId ?? null}::text IS NULL OR team_id = ${teamId ?? null})
      ${hits === "with" ? sql`AND ${hasHits}` : hits === "without" ? sql`AND NOT ${hasHits}` : sql``}
      -- Ngách đang được luồng quét khác chạy thì bỏ qua (nhiều luồng chạy song song)
      AND NOT EXISTS (
        SELECT 1 FROM niche_research_runs r
        WHERE r.watch_item_id = niche_watch_items.id AND r.status IN ('queued', 'running')
      )
      AND (
      priority_at IS NOT NULL
      -- Người dùng yêu cầu quét (lỗi mạng / SellerSprite chặn thì theo giờ hẹn thử lại)
      OR (${openRequest} IS NOT NULL AND (retry_at IS NULL OR retry_at <= NOW()))
      OR last_run_at IS NULL
      OR (frequency = 'daily' AND last_run_at < NOW() - make_interval(hours => ${dueIntervalHours("daily")}))
      OR (frequency = 'weekly' AND last_run_at < ${weeklyDueCutoff()} AND ${notDead(sql)})
      -- Lần gần nhất lỗi (Amazon chặn, quá giờ…) → thử lại sau ~20 giờ (cả ngách "một lần"), không đợi tới tuần sau
      OR (last_status = 'failed' AND last_run_at < NOW() - make_interval(hours => ${FAILED_RETRY_HOURS}))
      -- Lỗi do mạng → quét lại sau ~10 phút
      OR (retry_at IS NOT NULL AND retry_at <= NOW())
      -- Bước Amazon đã xong, chờ SellerSprite → luôn tới hạn (trừ khi vừa lỗi vì lý do khác: theo nhịp thử lại như trên)
      OR (${hasHits} AND COALESCE(last_status, '') <> 'failed')
    )
    -- Ngách người dùng yêu cầu quét trước (thêm trước quét trước), rồi ngách đã quét xong Amazon chỉ chờ SellerSprite
    -- (không tốn lượt Amazon; 17/12 để sau "đưa lên đầu" thì 512 ngách đưa lên đầu làm ~150 lượt chờ kẹt cả ngày), rồi
    -- ngách được "đưa lên đầu" (đưa sau thì đứng sau), rồi ngách lỗi tới hạn quét lại, rồi ngách đã có dữ liệu nhưng cần
    -- quét lại (bộ lọc đổi), rồi ngách chưa quét lần nào, rồi ngách quét lâu nhất
    ${laneHost ? laneAvoid(sql, laneHost, openRequest) : sql``}
    ORDER BY ${openRequest} NULLS LAST, ${hasHits} DESC, priority_at NULLS LAST, COALESCE(last_status = 'failed', FALSE) DESC, (last_run_at IS NULL AND last_run_id IS NOT NULL) DESC,
      last_run_at NULLS FIRST, (frequency = 'daily') DESC, created_at
    LIMIT ${limit}
  `;
  return rows.map((r) => ({ ...toItem(r), teamId: r.team_id }));
}

/** Số ngách đang tới hạn của team (hàng đợi máy quét). */
export async function countDueWatchItems(teamId: string): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_watch_items
    WHERE team_id = ${teamId} AND active AND (
      priority_at IS NOT NULL
      OR last_run_at IS NULL
      OR (frequency = 'daily' AND last_run_at < NOW() - make_interval(hours => ${dueIntervalHours("daily")}))
      OR (frequency = 'weekly' AND last_run_at < ${weeklyDueCutoff()} AND ${notDead(sql)})
      OR (last_status = 'failed' AND last_run_at < NOW() - make_interval(hours => ${FAILED_RETRY_HOURS}))
      -- Lỗi do mạng → quét lại sau ~10 phút
      OR (retry_at IS NOT NULL AND retry_at <= NOW())
    )
  `;
  return row?.n ?? 0;
}

/** Đưa ngách lên đầu hàng đợi (on = true) hoặc bỏ ưu tiên. Ngách tạm dừng thì bật lại luôn khi đưa lên đầu. */
export async function prioritizeWatchItems(teamId: string, ids: string[], on: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const sql = await getDatabaseClient();
  const rows = on
    ? await sql`UPDATE niche_watch_items SET priority_at = clock_timestamp(), active = TRUE
        WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) RETURNING id`
    : await sql`UPDATE niche_watch_items SET priority_at = NULL
        WHERE team_id = ${teamId} AND id = ANY(${ids}::uuid[]) RETURNING id`;
  return rows.length;
}

/**
 * Nạp hàng loạt ngách trong từ điển × phôi vào danh sách theo dõi (vd mọi ngách × "ornament").
 * groups trống = mọi nhóm; excludeGroups bỏ nhóm quá rộng (vd U.S. CITIES). Keyword đã có thì chỉ thêm người theo dõi.
 */
export async function seedWatchFromTaxonomy(input: {
  teamId: string;
  actorId: string;
  actorName: string;
  productType: string;
  frequency: WatchFrequency;
  groups?: string[];
  excludeGroups?: string[];
  /** Quét FBM: mỗi ngách thành "personalized <ngách> <phôi>". */
  fbm?: boolean;
}): Promise<{ added: number; unscanned: Array<{ id: string; keyword: string }> }> {
  const sql = await getDatabaseClient();
  const productType = normalizeWatchKeyword(input.productType);
  const taxonomy = (await listTaxonomy()).filter(
    (t) =>
      (!input.groups?.length || input.groups.includes(t.group)) && !(input.excludeGroups ?? []).includes(t.group),
  );
  const seen = new Set<string>();
  const records = [];
  for (const t of taxonomy) {
    const base = buildWatchKeyword(t.niche, productType);
    const keyword = input.fbm ? fbmKeyword(base) : base;
    if (keyword.length < 3 || keyword.length > 120 || seen.has(keyword)) continue;
    seen.add(keyword);
    records.push({ keyword, niche: t.niche, niche_group: t.group });
  }
  for (let i = 0; i < records.length; i += 500) {
    const chunk = records.slice(i, i + 500);
    await sql`
      INSERT INTO niche_watch_items (team_id, keyword, niche, niche_group, product_type, frequency, owner_ids, owner_names)
      SELECT ${input.teamId}, x.keyword, x.niche, x.niche_group, ${productType}, ${input.frequency},
             ARRAY[${input.actorId}::text], ARRAY[${input.actorName}::text]
      FROM jsonb_to_recordset(${sql.json(chunk)}) AS x(keyword text, niche text, niche_group text)
      ON CONFLICT (team_id, keyword) DO UPDATE SET
        -- Keyword đã gộp vào keyword khác (merged_into): giữ ẩn — dòng chính đã search cả keyword này
        active = CASE WHEN niche_watch_items.merged_into IS NOT NULL THEN niche_watch_items.active ELSE TRUE END,
        owner_ids = CASE WHEN ${input.actorId} = ANY(niche_watch_items.owner_ids) THEN niche_watch_items.owner_ids
                         ELSE niche_watch_items.owner_ids || ${input.actorId}::text END,
        owner_names = CASE WHEN ${input.actorId} = ANY(niche_watch_items.owner_ids) THEN niche_watch_items.owner_names
                           ELSE niche_watch_items.owner_names || ${input.actorName}::text END
    `;
  }
  // Ngách chưa quét lần nào → nơi gọi ghi thành yêu cầu quét mang tên người bấm (ngách đã có kết quả thì không quét lại)
  const unscanned = await sql<Array<{ id: string; keyword: string }>>`
    SELECT id, keyword FROM niche_watch_items
    WHERE team_id = ${input.teamId} AND keyword = ANY(${records.map((r) => r.keyword)}::text[])
      AND active AND merged_into IS NULL AND last_run_id IS NULL
    ORDER BY created_at, keyword
  `;
  return { added: records.length, unscanned: unscanned.map((r) => ({ id: r.id, keyword: r.keyword })) };
}

type RunSummary = import("./aggregate").RunSummary;
type AgeSummary = import("./aggregate").AgeSummary;
export type OverviewAge = import("./aggregate").ListingAgeWindow | "all";
export type OverviewSummary = Omit<RunSummary, "byAge"> & { byAge?: Partial<NonNullable<RunSummary["byAge"]>> };

export interface MarketOverviewRow {
  watchItemId: string;
  keyword: string;
  niche: string | null;
  nicheGroup: string | null;
  productType: string | null;
  /** Keyword trùng nghĩa đã gộp vào dòng này (ẩn khỏi bảng, vẫn được search) — ô tìm kiếm khớp cả các keyword này. */
  variants: string[];
  active: boolean;
  lastRunId: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  /** Đã cắt theo mốc tuổi được hỏi (listMarketOverview): byAge chỉ còn mốc đó, các số ngoài byAge chỉ còn phần màn hình cần. */
  summary: OverviewSummary | null;
  /** Tóm tắt bản cũ, thiếu trường mới → API tính bù ở nền. */
  stale?: true;
  /** Tóm tắt (rút gọn) của lượt quét xong ngay trước lượt gần nhất — để tính xu hướng ngách. */
  previous: {
    runAt: string | null;
    podSales: number | null;
    totalSales: number | null;
    /** Cùng số theo từng mốc tuổi listing (null khi tóm tắt lượt trước chưa có phần byAge). */
    byAge: Record<string, { podSales: number | null; totalSales: number | null }> | null;
  } | null;
}

/** Keyword trùng nghĩa đã gộp vào keyword này (merged_into, migration 244) — lượt quét search thêm các keyword đó. */
export async function listSearchVariants(teamId: string, keyword: string): Promise<string[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ keyword: string }>>`
    SELECT keyword FROM niche_watch_items
    WHERE team_id = ${teamId} AND NOT active AND lower(merged_into) = lower(${keyword})
    ORDER BY keyword
  `;
  return rows.map((r) => r.keyword);
}

/**
 * Id lượt quét xong gần nhất của mỗi ngách theo dõi (cùng cách chọn với listMarketOverview).
 * `before`: chỉ tính lượt xong trước mốc này (xem lại bản chụp cuối tháng cũ).
 */
export async function latestCompletedRunIds(teamId: string, before: Date | null = null): Promise<string[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ id: string }>>`
    SELECT DISTINCT ON (r.watch_item_id) r.id
    FROM niche_research_runs r
    JOIN niche_watch_items w ON w.id = r.watch_item_id AND w.team_id = ${teamId}
    WHERE r.team_id = ${teamId} AND r.status = 'completed'
      ${before ? sql`AND r.created_at < ${before} AND r.finished_at < ${before}` : sql``}
    ORDER BY r.watch_item_id, r.created_at DESC
  `;
  return rows.map((r) => r.id);
}

/**
 * ASIN POD không lạc đề của từng lượt quét, mã hoá thành số nguyên dùng chung cho cả lần gọi
 * (một ASIN nằm ở nhiều ngách mang cùng một số). Trả Map runId → danh sách số.
 */
export async function listPodAsinIds(runIds: string[]): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (!runIds.length) return result;
  const sql = await getDatabaseClient();
  // Điều kiện WHERE khớp đúng index idx_niche_items_pod_ontopic (migration 240) — sửa ở đây thì sửa cả index
  const rows = await sql<Array<{ run_id: string; asins: string[] }>>`
    SELECT run_id, array_agg(UPPER(asin)) AS asins
    FROM niche_research_items
    WHERE run_id = ANY(${runIds}::uuid[])
      AND business_model LIKE 'POD%'
      AND COALESCE(data->>'offTopic', 'false') <> 'true'
    GROUP BY run_id
  `;
  const ids = new Map<string, number>();
  for (const row of rows) {
    result.set(
      row.run_id,
      row.asins.map((asin) => {
        let id = ids.get(asin);
        if (id == null) ids.set(asin, (id = ids.size));
        return id;
      }),
    );
  }
  return result;
}

/**
 * Tổng quan thị trường: mỗi keyword theo dõi một dòng + tóm tắt lượt chạy gần nhất đã xong.
 * Chỉ lấy số liệu của một mốc tuổi listing (`age`): gửi đủ cả 3 mốc + số toàn bộ thì ~7.000 ngách nặng 28 MB
 * (đo production 24/12/2026). Lượt chưa có mốc đó thì trả số toàn bộ. jsonb_to_record để mỗi summary chỉ giải nén một lần.
 * `before`: chỉ tính lượt xong trước mốc này → bảng như cuối tháng đó (snapshot-month.ts). Lọc thêm created_at để đi đúng
 * khoảng của index, không đọc các lượt quét sau mốc.
 */
export async function listMarketOverview(teamId: string, age: OverviewAge, before: Date | null = null): Promise<MarketOverviewRow[]> {
  const sql = await getDatabaseClient();
  const until = before ? sql`AND created_at < ${before} AND finished_at < ${before}` : sql``;
  const rows = await sql<
    Array<{
      id: string;
      keyword: string;
      niche: string | null;
      niche_group: string | null;
      product_type: string | null;
      active: boolean;
      last_run_id: string | null;
      last_run_at: Date | null;
      last_status: string | null;
      run_id: string | null;
      run_finished_at: Date | null;
      summary: OverviewSummary | null;
      stale: boolean | null;
      prev_finished_at: Date | null;
      prev_basis: string | null;
      prev_pod_sales: number | null;
      prev_total_sales: number | null;
      prev_aged: Pick<AgeSummary, "podSales" | "totalSales"> | null;
      variants: string[] | null;
    }>
  >`
    WITH variants_by_target AS (
      SELECT merged_into AS target_keyword, array_agg(keyword ORDER BY keyword) AS variants
      FROM niche_watch_items
      WHERE team_id = ${teamId} AND merged_into IS NOT NULL AND NOT active
      GROUP BY merged_into
    )
    SELECT w.id, w.keyword, w.niche, w.niche_group, w.product_type, w.active,
           vt.variants,
           w.last_run_id, w.last_run_at, w.last_status,
           r.id AS run_id, r.finished_at AS run_finished_at,
           CASE
             WHEN r.summary IS NULL THEN NULL
             WHEN s."byAge"->${age}::text IS NULL THEN r.summary - 'byAge'
             ELSE jsonb_build_object(
               'asinCount', s."asinCount", 'podCount', s."podCount", 'offTopicPct', s."offTopicPct",
               'unknownAgeCount', s."unknownAgeCount", 'byAge', jsonb_build_object(${age}::text, s."byAge"->${age}::text)
             )
           END AS summary,
           r.summary IS NOT NULL AND NOT (
             r.summary ?& ARRAY['points', 'avgReviews', 'offTopicPct', 'byAge', 'ownUnits'] AND s."salesBasis" IS NOT DISTINCT FROM 'parent'
           ) AS stale,
           p.finished_at AS prev_finished_at, ps."salesBasis" AS prev_basis,
           ps."podSales" AS prev_pod_sales, ps."totalSales" AS prev_total_sales,
           CASE WHEN ps."byAge"->${age}::text IS NOT NULL THEN jsonb_build_object(
             'podSales', ps."byAge"->${age}::text->'podSales', 'totalSales', ps."byAge"->${age}::text->'totalSales'
           ) END AS prev_aged
    FROM niche_watch_items w
    LEFT JOIN variants_by_target vt ON vt.target_keyword = w.keyword
    -- Lấy 2 lượt hoàn tất gần nhất qua idx_niche_research_runs_watch (watch_item_id, created_at DESC), tránh sort toàn bộ lịch sử
    LEFT JOIN LATERAL (
      SELECT id, finished_at, summary
      FROM niche_research_runs
      WHERE team_id = ${teamId} AND status = 'completed' AND watch_item_id = w.id ${until}
      ORDER BY created_at DESC
      LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL jsonb_to_record(r.summary) AS s(
      "asinCount" jsonb, "podCount" jsonb, "offTopicPct" jsonb, "unknownAgeCount" jsonb, "salesBasis" text, "byAge" jsonb
    ) ON true
    LEFT JOIN LATERAL (
      SELECT finished_at, summary
      FROM niche_research_runs
      WHERE team_id = ${teamId} AND status = 'completed' AND watch_item_id = w.id ${until}
      ORDER BY created_at DESC
      OFFSET 1 LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL jsonb_to_record(p.summary) AS ps(
      "salesBasis" text, "podSales" float8, "totalSales" float8, "byAge" jsonb
    ) ON true
    -- Keyword trùng nghĩa đã gộp vào keyword khác mà còn tắt → ẩn (dòng đích đã đại diện; migration 244)
    WHERE w.team_id = ${teamId} AND (w.active OR w.merged_into IS NULL)
    ORDER BY w.keyword
  `;
  // Keyword người dùng yêu cầu được search kèm "gifts" → tab Gifts nếu tab đó chưa có ngách cùng nghĩa
  const giftsIds = pickGiftsTabIds(
    rows.map((r) => ({
      id: r.id,
      keyword: r.keyword,
      productType: r.product_type,
      variants: r.variants ?? [],
      podCount: r.summary?.podCount,
    })),
    await productHeadsCached(),
  );
  return rows.map((r) => ({
    watchItemId: r.id,
    keyword: r.keyword,
    niche: r.niche,
    nicheGroup: r.niche_group,
    productType: giftsIds.has(r.id) ? GIFTS_PRODUCT_TYPE : r.product_type,
    variants: r.variants ?? [],
    active: r.active,
    lastRunId: r.run_id,
    lastRunAt: r.run_finished_at?.toISOString() ?? null,
    lastStatus: r.last_status,
    summary: r.summary,
    ...(r.stale ? { stale: true as const } : {}),
    // Tóm tắt cũ cộng sales theo ASIN con (chưa gộp ASIN cha) → không so được, bỏ qua
    previous: r.prev_basis === "parent"
      ? {
          runAt: r.prev_finished_at?.toISOString() ?? null,
          podSales: r.prev_pod_sales,
          totalSales: r.prev_total_sales,
          byAge: r.prev_aged ? { [age]: { podSales: r.prev_aged.podSales ?? null, totalSales: r.prev_aged.totalSales ?? null } } : null,
        }
      : null,
  }));
}

/** Số lượt worker theo dõi đã tạo hôm nay (giờ VN) — để không vượt hạn mức ngách/ngày khi chạy lại worker. */
export async function countWatchRunsToday(): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_research_runs
    WHERE created_by = 'watch-worker' AND NOT (COALESCE(options, '{}'::jsonb) ? 'crawlOnly')
      AND created_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'
  `;
  return row?.n ?? 0;
}

/** Chi phí AI ước tính hôm nay (giờ VN) của mọi lượt có ghi token — dùng cho ngân sách AI mỗi ngày. */
export async function aiCostTodayUsd(): Promise<number> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ ai_usage: AiUsage }[]>`
    SELECT ai_usage FROM niche_research_runs
    WHERE ai_usage IS NOT NULL
      AND finished_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'
  `.catch(() => []);
  // Lượt quét New Releases (bảng riêng nr_runs) cũng tính vào ngân sách AI chung
  const { nrAiUsageToday } = await import("./new-releases-store");
  const nr = await nrAiUsageToday().catch(() => []);
  return rows.reduce((sum, r) => sum + aiUsageCostUsd(r.ai_usage), 0) + nr.reduce((sum, u) => sum + aiUsageCostUsd(u), 0);
}

export interface ScanStatus {
  todayDone: number;
  dailyLimit: number;
  /** Ngách đang theo dõi (bật), đã có dữ liệu, chưa chạy lần nào, lần gần nhất lỗi. */
  active: number;
  crawled: number;
  neverRun: number;
  failed: number;
  paused: number;
  running: { keyword: string; progress: string; startedAt: string | null } | null;
  lastFinishedAt: string | null;
  /** Máy quét từ xa báo gần nhất (tên máy, lúc nào, đang làm gì) — null nếu chưa có máy quét từ xa. */
  scanner: { host: string; at: string; note: string } | null;
  recentFailures: Array<{ keyword: string; at: string | null; error: string | null }>;
  /** Chi phí AI (USD, ước tính theo bảng giá) của các lượt có ghi token — tổng tất cả / hôm nay (giờ VN). */
  aiCost: { todayUsd: number; totalUsd: number; runs: number; avgUsd: number };
  /**
   * Tốc độ quét: số ngách xong trong 60 phút / 24 giờ qua, thời gian TB một ngách (giây) và số luồng máy quét
   * đã trả kết quả trong 60 phút qua.
   */
  speed: { lastHour: number; last24h: number; avgSeconds: number | null; lanes: number };
  /** Số ASIN POD (FBA + FBM) duy nhất trong kho — một ASIN có ở nhiều ngách / nhiều lượt quét chỉ tính một lần. */
  podAsins: number;
  /** Giải thích chi tiết ASIN POD: đã quét trong kho, đúng chủ đề (bỏ lạc đề), đang hiển thị ở Khám phá ngách. */
  podStats?: { scanned: number; onTopic: number; excluded: number; displayed: number };
}

/**
 * Kết quả search Amazon chờ SellerSprite giữ tối đa chừng này giờ; quá hạn thì bỏ (thứ hạng/sản phẩm đã đổi) — crawl
 * lại. 10/12/2026: 48 giờ → 14 ngày — SellerSprite chặn lâu không làm mất phần Amazon đã quét.
 */
export const RESUME_HITS_MAX_HOURS = 14 * 24;
const RESUME_HITS_MAX = 3000;
const ASIN_PATTERN = /^[A-Z0-9]{10}$/;

/** Lọc kết quả search máy quét gửi lên (dữ liệu từ ngoài): chỉ giữ dòng đúng dạng, tối đa 3.000 dòng. */
export function sanitizeResumeHits(raw: unknown): SearchHit[] {
  if (!Array.isArray(raw)) return [];
  const out: SearchHit[] = [];
  for (const item of raw.slice(0, RESUME_HITS_MAX)) {
    const h = item as Record<string, unknown>;
    if (!h || typeof h.asin !== "string" || !ASIN_PATTERN.test(h.asin)) continue;
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    out.push({
      asin: h.asin,
      title: str(h.title, 400),
      image: str(h.image, 400),
      priceText: str(h.priceText, 40),
      boughtText: str(h.boughtText, 80),
      sponsored: h.sponsored === true,
      sort: str(h.sort, 30),
      page: num(h.page) ?? 1,
      position: num(h.position) ?? 0,
      ratingCount: num(h.ratingCount),
      rating: num(h.rating),
    });
  }
  return out;
}

/** Giữ kết quả search của lượt lỗi trên ngách (ghi đè bản cũ). */
export async function saveResumeHits(watchItemId: string, hits: SearchHit[]) {
  if (!hits.length) return;
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO niche_watch_resume_hits (watch_item_id, hits, saved_at)
    VALUES (${watchItemId}, ${sql.json(JSON.parse(JSON.stringify(hits)))}, NOW())
    ON CONFLICT (watch_item_id) DO UPDATE SET hits = EXCLUDED.hits, saved_at = EXCLUDED.saved_at
  `;
  // Dọn bản quá hạn của ngách khác (không còn dùng)
  await sql`DELETE FROM niche_watch_resume_hits WHERE saved_at < NOW() - make_interval(hours => ${RESUME_HITS_MAX_HOURS})`;
}

/** Kết quả search còn dùng được của ngách (chưa quá 48 giờ), không có thì null. */
export async function getResumeHits(watchItemId: string): Promise<{ hits: SearchHit[]; at: string } | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ hits: SearchHit[]; saved_at: Date }[]>`
    SELECT hits, saved_at FROM niche_watch_resume_hits
    WHERE watch_item_id = ${watchItemId} AND saved_at > NOW() - make_interval(hours => ${RESUME_HITS_MAX_HOURS})
  `;
  if (!row?.hits?.length) return null;
  return { hits: row.hits, at: row.saved_at.toISOString() };
}

export async function clearResumeHits(watchItemId: string) {
  const sql = await getDatabaseClient();
  await sql`DELETE FROM niche_watch_resume_hits WHERE watch_item_id = ${watchItemId}`;
}

/** Danh sách gốc Amazon của lượt đã xong giữ chừng này ngày để lọc lại khi đổi bộ lọc; quá hạn tự xoá. */
export const ARCHIVE_HITS_DAYS = 7;

/**
 * Lượt quét xong: cất danh sách gốc Amazon (mỗi ngách một bản, ghi đè bản cũ). `hits` trống = lượt chạy tiếp từ kết quả
 * search đã giữ → chép từ đó, giữ nguyên ngày crawl. Phải gọi TRƯỚC clearResumeHits.
 */
export async function archiveSearchHits(watchItemId: string, hits: SearchHit[]) {
  const sql = await getDatabaseClient();
  if (hits.length) {
    await sql`
      INSERT INTO niche_search_hits_archive (watch_item_id, hits, saved_at)
      VALUES (${watchItemId}, ${sql.json(JSON.parse(JSON.stringify(hits)))}, NOW())
      ON CONFLICT (watch_item_id) DO UPDATE SET hits = EXCLUDED.hits, saved_at = EXCLUDED.saved_at
    `;
  } else {
    await sql`
      INSERT INTO niche_search_hits_archive (watch_item_id, hits, saved_at)
      SELECT watch_item_id, hits, saved_at FROM niche_watch_resume_hits WHERE watch_item_id = ${watchItemId}
      ON CONFLICT (watch_item_id) DO UPDATE SET hits = EXCLUDED.hits, saved_at = EXCLUDED.saved_at
    `;
  }
  await sql`DELETE FROM niche_search_hits_archive WHERE saved_at < NOW() - make_interval(days => ${ARCHIVE_HITS_DAYS})`;
}

/**
 * Lọc lại không crawl Amazon: đưa danh sách gốc còn hạn về chỗ "chờ SellerSprite" để máy quét chạy tiếp từ đó. Ngách
 * đang có sẵn kết quả search chờ thì giữ nguyên (bản đó mới hơn). Trả về id các ngách đã đưa về.
 */
export async function restoreArchivedHits(watchItemIds: string[]): Promise<string[]> {
  if (!watchItemIds.length) return [];
  const sql = await getDatabaseClient();
  const rows = await sql<{ watch_item_id: string }[]>`
    INSERT INTO niche_watch_resume_hits (watch_item_id, hits, saved_at)
    SELECT watch_item_id, hits, saved_at FROM niche_search_hits_archive
    WHERE watch_item_id = ANY(${watchItemIds}::uuid[]) AND saved_at > NOW() - make_interval(days => ${ARCHIVE_HITS_DAYS})
    ON CONFLICT (watch_item_id) DO NOTHING
    RETURNING watch_item_id
  `;
  return rows.map((r) => r.watch_item_id);
}

/** Số lượt máy quét từ xa (mọi luồng) bắt đầu trong 60 phút qua — để giới hạn ngách/giờ (SellerSprite dùng chung). */
export async function countRemoteRunsLastHour(): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_research_runs
    WHERE created_at > NOW() - INTERVAL '60 minutes' AND watch_item_id IS NOT NULL AND options ? 'scannerHost'
      AND NOT (options ? 'crawlOnly')
  `;
  return row?.n ?? 0;
}

/** Hàng đợi máy quét chia theo lý do (đúng thứ tự listDueWatchItems) — cho ô "Hàng đợi" màn Quản lý quét. */
export interface QueueBuckets {
  /** Lần 1 chưa chuẩn (chưa quét / thiếu số / lỗi) mà đã quét trước Amazon, chờ SellerSprite + AI. */
  crawled: number;
  /** Lượt gần nhất lỗi, đã tới giờ thử lại. */
  failedDue: number;
  /** Lượt gần nhất lỗi, chưa tới giờ thử lại. */
  failedWaiting: number;
  /** Đã có lượt nhưng được đưa lại hàng đợi (thiếu số / bộ lọc đổi). */
  requeued: number;
  /** Chưa quét lần nào. */
  neverRun: number;
  /** Hằng tuần tới hạn (gồm cả ngách quét lại đã quét trước Amazon, chờ SellerSprite). */
  weekly: number;
  /** Theo phôi: ngách cần lần 1 chuẩn (thiếu số + chưa quét + lỗi). */
  firstPassByType: Record<string, number>;
}

export async function getQueueBuckets(teamId: string): Promise<QueueBuckets> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ bucket: string; product_type: string | null; n: number }[]>`
    WITH due AS (
      SELECT w.*, EXISTS (
        SELECT 1 FROM niche_watch_resume_hits h
        WHERE h.watch_item_id = w.id AND h.saved_at > NOW() - make_interval(hours => ${RESUME_HITS_MAX_HOURS})
      ) AS has_hits
      FROM niche_watch_items w
      WHERE w.team_id = ${teamId} AND w.active
    )
    SELECT CASE
        -- Đã quét trước Amazon cho lượt quét lại hằng tuần (lần 1 đã xong, đủ số) → không tính vào "lần 1"
        WHEN has_hits AND last_run_at IS NOT NULL AND last_status = 'completed' THEN 'weekly'
        WHEN has_hits THEN 'crawled'
        WHEN last_status = 'failed' AND NOT (
          (last_run_at < NOW() - make_interval(hours => ${FAILED_RETRY_HOURS})) OR (retry_at IS NOT NULL AND retry_at <= NOW())
        ) THEN 'failedWaiting'
        WHEN last_status = 'failed' THEN 'failedDue'
        WHEN last_run_at IS NULL AND last_run_id IS NOT NULL THEN 'requeued'
        WHEN last_run_at IS NULL THEN 'neverRun'
        WHEN frequency = 'weekly' AND last_run_at < ${weeklyDueCutoff()} AND ${notDead(sql)} THEN 'weekly'
        WHEN frequency = 'daily' AND last_run_at < NOW() - make_interval(hours => ${dueIntervalHours("daily")}) THEN 'weekly'
        ELSE 'notDue'
      END AS bucket, product_type, COUNT(*)::int AS n
    FROM due GROUP BY 1, 2
  `;
  const out: QueueBuckets = { crawled: 0, failedDue: 0, failedWaiting: 0, requeued: 0, neverRun: 0, weekly: 0, firstPassByType: {} };
  for (const r of rows) {
    if (r.bucket === "notDue") continue;
    out[r.bucket as Exclude<keyof QueueBuckets, "firstPassByType">] += r.n;
    if (r.bucket !== "weekly") {
      const type = r.product_type || "ornament";
      out.firstPassByType[type] = (out.firstPassByType[type] ?? 0) + r.n;
    }
  }
  return out;
}

/**
 * Quét trước Amazon tối đa bấy nhiêu ngách chờ SellerSprite (~26 kB/ngách → 5.000 ngách ~130 MB). 10/12/2026: bỏ giới
 * hạn theo ngách/giờ (trước ngách/giờ × 24 = 960) — bước Amazon quét hết ngách tới hạn, không đứng chờ SellerSprite.
 */
export function crawlAheadMax(): number {
  return 5000;
}

/** Số ngách đang có sẵn kết quả search Amazon (chờ SellerSprite + AI). */
export async function countResumeHitsStock(): Promise<number> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_watch_resume_hits
    WHERE saved_at > NOW() - make_interval(hours => ${RESUME_HITS_MAX_HOURS})
  `;
  return row?.n ?? 0;
}

const POD_STATS_CACHE_MS = 3 * 60_000;
const podStatsCache = new Map<
  string,
  { at: number; value: { scanned: number; onTopic: number; excluded: number; displayed: number } }
>();

/** Đếm ASIN POD (không trùng): trong kho / đúng chủ đề / lạc đề / đang hiển thị ở Khám phá ngách (cache 3 phút). */
async function getCachedPodAsinStats(teamId: string) {
  const hit = podStatsCache.get(teamId);
  if (hit && Date.now() - hit.at < POD_STATS_CACHE_MS) return hit.value;
  const sql = await getDatabaseClient();
  // Đọc từ index idx_niche_items_pod_asin và idx_niche_items_pod_ontopic (migration 240; điều kiện WHERE phải khớp index).
  const [[allRow], [onTopicRow], [displayedRow]] = await Promise.all([
    sql<{ n: number }[]>`
      SELECT count(DISTINCT i.asin)::int AS n FROM niche_research_items i
      JOIN niche_research_runs r ON r.id = i.run_id
      WHERE r.team_id = ${teamId} AND i.business_model LIKE 'POD%'
    `,
    sql<{ n: number }[]>`
      SELECT count(DISTINCT i.asin)::int AS n FROM niche_research_items i
      JOIN niche_research_runs r ON r.id = i.run_id
      WHERE r.team_id = ${teamId}
        AND i.business_model LIKE 'POD%'
        AND COALESCE(i.data->>'offTopic', 'false') <> 'true'
    `,
    sql<{ n: number }[]>`
      SELECT count(DISTINCT i.asin)::int AS n FROM niche_research_items i
      WHERE i.run_id = ANY(
        SELECT DISTINCT ON (r.watch_item_id) r.id
        FROM niche_research_runs r
        JOIN niche_watch_items w ON w.id = r.watch_item_id AND w.team_id = ${teamId} AND w.active
        WHERE r.team_id = ${teamId} AND r.status = 'completed'
        ORDER BY r.watch_item_id, r.created_at DESC
      )
      AND i.business_model LIKE 'POD%'
      AND COALESCE(i.data->>'offTopic', 'false') <> 'true'
    `,
  ]);
  const scanned = allRow?.n ?? 0;
  const onTopic = onTopicRow?.n ?? 0;
  const value = {
    scanned,
    onTopic,
    excluded: Math.max(0, scanned - onTopic),
    displayed: displayedRow?.n ?? 0,
  };
  podStatsCache.set(teamId, { at: Date.now(), value });
  return value;
}

/** Trạng thái máy quét cho màn "Quản lý quét". */
export async function getScanStatus(teamId: string, dailyLimit: number): Promise<ScanStatus> {
  const sql = await getDatabaseClient();
  const [counts] = await sql<
    { active: number; crawled: number; never_run: number; failed: number; paused: number }[]
  >`
    SELECT count(*) FILTER (WHERE active)::int AS active,
           -- Theo last_run_id: ngách được đưa lại hàng đợi (last_run_at = NULL) vẫn tính là đã quét
           count(*) FILTER (WHERE active AND last_run_id IS NOT NULL)::int AS crawled,
           count(*) FILTER (WHERE active AND last_run_id IS NULL)::int AS never_run,
           count(*) FILTER (WHERE active AND last_status = 'failed')::int AS failed,
           count(*) FILTER (WHERE NOT active)::int AS paused
    FROM niche_watch_items WHERE team_id = ${teamId}
  `;
  const [running] = await sql<{ seed_keyword: string; progress: string; started_at: Date | null }[]>`
    SELECT seed_keyword, progress, started_at FROM niche_research_runs
    WHERE team_id = ${teamId} AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1
  `;
  const [last] = await sql<{ finished_at: Date | null }[]>`
    SELECT max(finished_at) AS finished_at FROM niche_research_runs
    WHERE team_id = ${teamId} AND watch_item_id IS NOT NULL AND status = 'completed'
  `;
  // Bảng lượt chạy chỉ vài nghìn dòng; chỉ đọc cột ai_usage của lượt có ghi token
  const usageRows = await sql<{ ai_usage: AiUsage; today: boolean }[]>`
    SELECT ai_usage,
           (finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS today
    FROM niche_research_runs
    WHERE team_id = ${teamId} AND ai_usage IS NOT NULL AND finished_at IS NOT NULL
  `.catch(() => []);
  const aiCost = { todayUsd: 0, totalUsd: 0, runs: usageRows.length, avgUsd: 0 };
  for (const row of usageRows) {
    const cost = aiUsageCostUsd(row.ai_usage);
    aiCost.totalUsd += cost;
    if (row.today) aiCost.todayUsd += cost;
  }
  aiCost.avgUsd = aiCost.runs ? aiCost.totalUsd / aiCost.runs : 0;
  const [speed] = await sql<{ last_hour: number; last_24h: number; avg_seconds: number | null; lanes: number }[]>`
    SELECT count(*) FILTER (WHERE finished_at > NOW() - INTERVAL '1 hour')::int AS last_hour,
           count(*)::int AS last_24h,
           avg(EXTRACT(EPOCH FROM finished_at - started_at)) FILTER (WHERE finished_at > NOW() - INTERVAL '3 hours')::float AS avg_seconds,
           count(DISTINCT options->>'scannerHost') FILTER (WHERE finished_at > NOW() - INTERVAL '1 hour')::int AS lanes
    FROM niche_research_runs
    WHERE team_id = ${teamId} AND watch_item_id IS NOT NULL AND status = 'completed'
      AND finished_at > NOW() - INTERVAL '24 hours'
  `;
  const podStats = await getCachedPodAsinStats(teamId);
  const failures = await sql<{ seed_keyword: string; finished_at: Date | null; error: string | null }[]>`
    SELECT r.seed_keyword, r.finished_at, r.error FROM niche_watch_items w
    JOIN niche_research_runs r ON r.id = w.last_run_id
    WHERE w.team_id = ${teamId} AND w.last_status = 'failed'
    ORDER BY r.finished_at DESC NULLS LAST LIMIT 5
  `;
  return {
    todayDone: await countWatchRunsToday(),
    dailyLimit,
    active: counts?.active ?? 0,
    crawled: counts?.crawled ?? 0,
    neverRun: counts?.never_run ?? 0,
    failed: counts?.failed ?? 0,
    paused: counts?.paused ?? 0,
    running: running
      ? { keyword: running.seed_keyword, progress: running.progress, startedAt: running.started_at?.toISOString() ?? null }
      : null,
    lastFinishedAt: last?.finished_at?.toISOString() ?? null,
    scanner: await getAppSetting<{ host: string; at: string; note: string }>("niche_scanner_heartbeat").catch(() => null),
    aiCost,
    speed: {
      lastHour: speed?.last_hour ?? 0,
      last24h: speed?.last_24h ?? 0,
      avgSeconds: speed?.avg_seconds != null ? Math.round(speed.avg_seconds) : null,
      lanes: speed?.lanes ?? 0,
    },
    podAsins: podStats.scanned,
    podStats,
    recentFailures: failures.map((f) => ({
      keyword: f.seed_keyword,
      at: f.finished_at?.toISOString() ?? null,
      error: f.error,
    })),
  };
}

/**
 * Danh sách phôi lấy từ Accounting (Bảng Mã SKU + bảng giá vốn), nhiều SKU trước. Gộp tên trùng khác hoa/thường,
 * trả về chữ thường để ghép keyword (vd "Glass Ornament" → "glass ornament").
 */
export async function listAccountingProductTypes(): Promise<Array<{ name: string; skuCount: number }>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ name: string; sku_count: number }[]>`
    WITH types AS (
      SELECT lower(regexp_replace(BTRIM(product_type), '\\s+', ' ', 'g')) AS name, count(*)::int AS n
      FROM accounting_sku_master
      WHERE deleted_at IS NULL AND product_type IS NOT NULL AND BTRIM(product_type) <> ''
      GROUP BY 1
      UNION ALL
      SELECT lower(regexp_replace(BTRIM(product_type), '\\s+', ' ', 'g')), 0
      FROM product_cost_master
      WHERE product_type IS NOT NULL AND BTRIM(product_type) <> ''
    )
    SELECT name, sum(n)::int AS sku_count FROM types GROUP BY name ORDER BY sku_count DESC, name
  `.catch(() => []);
  return rows.map((r) => ({ name: r.name, skuCount: r.sku_count }));
}
