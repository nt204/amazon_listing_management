// Helium 10 bù số liệu bán ban đêm cho ASIN "tiềm năng" mà lúc quét bị bỏ vì không có số liệu bán
// (SellerSprite trống, không có nhãn "bought"). Máy quét chọn ứng viên (h10-backfill-score.ts) và gửi kèm kết quả
// ngách → hàng chờ niche_h10_backfill. Worker trong app (instrumentation.ts) tra H10 nối đuôi máy quét cả ngày:
// đêm (mặc định 22h–7h giờ VN) 20 giây/lô, ban ngày chậm hơn (60 giây/lô) vì team còn dùng H10; gặp 429 thì nghỉ như
// cũ (04/12/2026 Sales Estimator dồn 40 ASIN/ngách → 429 ở 148/175 ngách). Có số liệu đạt ngưỡng → AI phân loại + kiểm tra chủ đề
// như lúc quét → thêm vào lượt mới nhất của keyword (salesSource "helium10").
//
// Tiết kiệm hạn mức Xray (từ 10/12/2026 — 09/12 hết 5.000 lượt Xray trong ~3 giờ, 7.021 lượt tra ASIN AI cho là
// "khó là POD" chỉ thêm được 58 ASIN):
//  1. AI đọc TRƯỚC (prescreenQueued): ASIN AI cho là không qua bộ lọc POD + design → loại luôn, KHÔNG tra H10. ASIN
//     chưa được AI đọc thì chờ AI đọc xong mới tra.
//  2. Hàng bù này tra bằng Sales Estimator (Black Box, từng ASIN, không trừ hạn mức Xray). Số của nó là số CẢ NHÓM
//     biến thể: không có số / bằng 0 → bỏ; cả nhóm < 100 thì số riêng chắc chắn < 100 (sales-basis "under_100"), không
//     cần Xray; cả nhóm ≥ 100 → ASIN thêm vào ngách rồi vào hàng chờ sales riêng (child-sales.ts) để Xray tra số riêng.
//  3. Xray chỉ dành cho hàng chờ sales riêng ASIN nhiều biến thể. Xray hết lượt thì Sales Estimator vẫn chạy tiếp.
//
// Env: NICHE_H10_BACKFILL_ENABLED (mặc định bật trên Linux/production, tắt trên Mac dev — Mac đọc chung cookie H10),
//      NICHE_H10_BACKFILL_HOURS (khung đêm, "22-7"), NICHE_H10_BACKFILL_INTERVAL_SEC (đêm, 20 giây/lô),
//      NICHE_H10_BACKFILL_DAY_INTERVAL_SEC (ban ngày, 60 giây/lô; 0 = chỉ chạy đêm).
import "server-only";

import { hostname } from "node:os";
import { getDatabaseClient } from "../db";
import { fetchHelium10AsinMetrics, type Helium10LiveAsinData } from "../helium10-direct";
import { buildHelium10CookieHeader, getHelium10Config, parseHelium10Cookies } from "../helium10-service";
import {
  childSalesStatus,
  claimChildBatch,
  enqueueChildSales,
  failChildBatch,
  releaseChildBatch,
  saveChildResults,
} from "./child-sales";
import { XRAY_ASINS_PER_REQUEST, XrayError, type XrayAsinSales } from "../helium10-xray";
import { getXraySales } from "../helium10-xray-cache";
import { nicheXraySource, noteXrayBorrowUse, stopXrayBorrow } from "./xray-borrow";
import { businessModelLabel, FRESH_MAX_DAYS, summarizeRun } from "./aggregate";
import { estimateAvailableDays } from "./asin-age";
import { classificationExcludeReason, EXCLUDE_REASON_LABEL, priceExcludeReason, type ResearchFilters } from "./filters";
import type { H10BackfillCandidate } from "./h10-backfill-score";
import { classifyRows, emptyMetrics } from "./pipeline";
import { applyKnownRelevance, judgeRelevance, type KnownRelevance } from "./relevance";
import { getRelevanceExamples, getUserRelevance } from "./relevance-feedback";
import type { NicheResearchRow, SearchHit } from "./types";
import { WATCH_RUN_OPTIONS } from "./watch";

const LEASE_KEY = "niche_h10_backfill_lease";
const STATE_KEY = "niche_h10_backfill_state";
/** Giữ khoá quá chừng này không gia hạn (tiến trình chết) → tiến trình khác được nhận. */
const LEASE_SECONDS = 120;
const MAX_ATTEMPTS = 3;
/** Gặp 429 thì nghỉ chừng này; 3 lần liền thì nghỉ tới đêm sau. */
const RATE_LIMIT_PAUSE_MINUTES = 30;
const RATE_LIMIT_STOP_AFTER = 3;
/** Một lần chạy nền xử lý tối đa bấy nhiêu đợt (mỗi đợt ≤ 200 ASIN) rồi nhả để vòng sau gọi lại. */
const PROMOTE_ROUNDS = 10;
/** Bước thêm ASIN: số keyword chấm lạc đề + ghi lượt cùng lúc. */
const PROMOTE_GROUP_CONCURRENCY = 3;
/**
 * Xray hết hạn mức: chừng này phút sau mới thử Xray lại (hàng sales riêng chờ, KHÔNG lấy số cả nhóm của Sales
 * Estimator thay — đo 10/12/2026: 4 ASIN con cùng cha đều ra 2,259). Trong lúc đó Sales Estimator vẫn chạy hàng bù.
 */
const XRAY_QUOTA_RETRY_MINUTES = 60;
/** Sales Estimator: 2 request/ASIN, dễ 429 → mỗi lô ít ASIN, nghỉ giữa các ASIN. */
const ESTIMATOR_BATCH = 10;
const ESTIMATOR_GAP_MS = 3_000;
/** Ghi chú ASIN bị loại ở bước AI đọc trước (không tốn lượt H10). */
const PRESCREEN_EXCLUDE_NOTE = "AI đọc trước: không tra H10 — ";
/** AI đọc trước: mỗi vòng lặp đọc tối đa chừng này ASIN chưa đọc (ưu tiên điểm cao). */
const PRESCREEN_BATCH = 40;
/** Bộ lọc AI giống lúc thêm vào kho: POD có design. */
const PRESCREEN_FILTERS: ResearchFilters = { ...WATCH_RUN_OPTIONS.filters, podOnly: true, requireDesign: true, minPrice: 0 };
/** Hàng chờ: ASIN không thấy lại quá 30 ngày thì bỏ; đã tra (không có số liệu / bị loại) tra lại sau 30 ngày. */
const QUEUE_TTL_DAYS = 30;
const RECHECK_DAYS = 30;
const CHECKED_TTL_DAYS = 90;

export type H10BackfillStatus = "queued" | "running" | "pending_ai" | "no_sales" | "excluded" | "promoted" | "failed";
/**
 * Kết quả AI đọc trước: likely = qua bộ lọc POD + design (tra H10 trước), unlikely = không qua (xuống cuối hàng),
 * unknown = AI không trả kết quả cho ASIN này (đứng giữa như chưa đọc, nhưng không đọc lại mãi).
 */
export type H10PrescreenHint = "likely" | "unlikely" | "unknown";

/**
 * Thứ tự lấy ASIN: AI cho là POD → AI không trả kết quả; trong mỗi nhóm điểm cao trước. ASIN AI cho là không phải POD
 * bị loại (không tra), ASIN chưa đọc chờ AI (claimBatch lọc).
 */
const QUEUE_ORDER = "(CASE ai_hint WHEN 'likely' THEN 0 WHEN 'unlikely' THEN 2 ELSE 1 END), (score + LEAST(seen_count - 1, 4) * 5) DESC";

interface BackfillState {
  pausedUntil?: string;
  pauseReason?: string;
  lastCheckAt?: string;
  lastCleanupDay?: string;
  rateLimitsInRow?: number;
  /** Xray hết hạn mức tới lúc này (ISO): hàng sales riêng chờ, Sales Estimator vẫn chạy. */
  xrayPausedUntil?: string;
  xrayPauseReason?: string;
  /** Sales Estimator hết hạn mức tới lúc này (ISO): hàng bù chờ, Xray vẫn chạy. */
  estimatorPausedUntil?: string;
  estimatorPauseReason?: string;
}

function enabled() {
  const flag = process.env.NICHE_H10_BACKFILL_ENABLED?.trim().toLowerCase();
  if (flag) return flag === "true" || flag === "1";
  // Mac dev đọc chung cookie H10 của production (app_settings) — không tự tra kẻo tranh lượt với server
  return process.platform !== "darwin";
}

function windowHours(): [number, number] {
  const m = (process.env.NICHE_H10_BACKFILL_HOURS ?? "22-7").match(/^(\d{1,2})-(\d{1,2})$/);
  return m ? [Number(m[1]) % 24, Number(m[2]) % 24] : [22, 7];
}

/** Nhịp ban ngày (ngoài khung đêm); null = ban ngày không tra. */
function dayIntervalMs(): number | null {
  const raw = process.env.NICHE_H10_BACKFILL_DAY_INTERVAL_SEC?.trim();
  const sec = raw ? Number(raw) : 60;
  return Number.isFinite(sec) && sec > 0 ? Math.max(5, sec) * 1000 : null;
}

function intervalMs() {
  return Math.max(5, Number(process.env.NICHE_H10_BACKFILL_INTERVAL_SEC) || 20) * 1000;
}

function vnHour(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hourCycle: "h23" }).format(date));
}

function vnDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(date);
}

/** Giờ VN có nằm trong khung [start, end) không (khung qua nửa đêm khi start > end; start = end = cả ngày). */
export function inWindow(hour: number, [start, end]: [number, number]) {
  if (start === end) return true;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** Thời điểm khung đêm sau bắt đầu (để nghỉ khi H10 chặn / hết phiên). */
function nextWindowStart(now = new Date()) {
  const [start] = windowHours();
  const hoursAhead = ((start - vnHour(now) + 24) % 24) || 24;
  const at = new Date(now.getTime() + hoursAhead * 3_600_000);
  at.setUTCMinutes(0, 0, 0);
  return at;
}

async function readState(): Promise<BackfillState> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ value: BackfillState }[]>`SELECT value FROM app_settings WHERE key = ${STATE_KEY}`;
  return row?.value ?? {};
}

async function patchState(patch: BackfillState) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${STATE_KEY}, ${sql.json(JSON.parse(JSON.stringify(patch)))}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value, updated_at = NOW()
  `;
}

/** Nhận / gia hạn khoá: pm2 có thể chạy nhiều tiến trình app — chỉ một tiến trình gọi H10. */
async function takeLease(holder: string): Promise<boolean> {
  const sql = await getDatabaseClient();
  const rows = await sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${LEASE_KEY}, ${sql.json({ holder })}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    WHERE app_settings.value->>'holder' = ${holder}
       OR app_settings.updated_at < NOW() - make_interval(secs => ${LEASE_SECONDS})
    RETURNING key
  `;
  return rows.length > 0;
}

/** Máy quét / lượt chạy trên server gửi ứng viên của một ngách vào hàng chờ. */
export async function queueH10Backfill(input: {
  teamId: string;
  keyword: string;
  productType?: string | null;
  candidates: H10BackfillCandidate[];
}): Promise<number> {
  const records = input.candidates
    .filter((c) => /^[A-Z0-9]{10}$/.test(c.asin) && Number.isFinite(c.score) && c.hit && typeof c.hit === "object")
    .slice(0, 100)
    .map((c) => ({ asin: c.asin, score: c.score, hit: { ...c.hit, seenAt: Array.isArray(c.seenAt) ? c.seenAt.slice(0, 20) : [] } }));
  if (!records.length) return 0;
  const sql = await getDatabaseClient();
  // Thấy lại: cộng seen_count; điểm cao hơn (và chưa tra) thì đổi sang keyword mới; đã tra mà không có số liệu /
  // bị loại từ 30 ngày trước thì xếp hàng tra lại (ASIN có thể đã bắt đầu bán)
  await sql`
    INSERT INTO niche_h10_backfill (asin, team_id, keyword, product_type, score, hit)
    SELECT x.asin, ${input.teamId}, ${input.keyword}, ${input.productType ?? null}, x.score, x.hit
    FROM jsonb_to_recordset(${sql.json(records)}) AS x(asin text, score real, hit jsonb)
    ON CONFLICT (asin) DO UPDATE SET
      seen_count = niche_h10_backfill.seen_count + 1,
      last_seen_at = NOW(),
      keyword = CASE WHEN niche_h10_backfill.status = 'queued' AND EXCLUDED.score > niche_h10_backfill.score
                     THEN EXCLUDED.keyword ELSE niche_h10_backfill.keyword END,
      product_type = CASE WHEN niche_h10_backfill.status = 'queued' AND EXCLUDED.score > niche_h10_backfill.score
                     THEN EXCLUDED.product_type ELSE niche_h10_backfill.product_type END,
      team_id = CASE WHEN niche_h10_backfill.status = 'queued' AND EXCLUDED.score > niche_h10_backfill.score
                     THEN EXCLUDED.team_id ELSE niche_h10_backfill.team_id END,
      hit = CASE WHEN niche_h10_backfill.status = 'queued' AND EXCLUDED.score > niche_h10_backfill.score
                     THEN EXCLUDED.hit ELSE niche_h10_backfill.hit END,
      score = GREATEST(niche_h10_backfill.score, EXCLUDED.score),
      status = CASE WHEN niche_h10_backfill.status IN ('no_sales', 'excluded', 'failed')
                         AND niche_h10_backfill.checked_at < NOW() - make_interval(days => ${RECHECK_DAYS})
                    THEN 'queued' ELSE niche_h10_backfill.status END,
      attempts = CASE WHEN niche_h10_backfill.status IN ('no_sales', 'excluded', 'failed')
                         AND niche_h10_backfill.checked_at < NOW() - make_interval(days => ${RECHECK_DAYS})
                    THEN 0 ELSE niche_h10_backfill.attempts END
  `;
  return records.length;
}

interface QueueRow {
  asin: string;
  team_id: string;
  keyword: string;
  product_type: string | null;
  hit: SearchHit & { seenAt?: string[] };
  attempts: number;
  h10_data: Helium10LiveAsinData | null;
  checked_at: Date | null;
}

/** Nhận tối đa `limit` ASIN đầu hàng chờ (đánh dấu running, +1 lần thử). */
async function claimBatch(limit: number): Promise<QueueRow[]> {
  const sql = await getDatabaseClient();
  return sql<QueueRow[]>`
    UPDATE niche_h10_backfill SET status = 'running', attempts = attempts + 1
    WHERE asin IN (
      SELECT asin FROM niche_h10_backfill WHERE status = 'queued' AND ai_hint IN ('likely', 'unknown')
      ORDER BY ${sql.unsafe(QUEUE_ORDER)} LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING asin, team_id, keyword, product_type, hit, attempts, h10_data, checked_at
  `;
}

async function setStatus(asin: string, status: H10BackfillStatus, extra: { note?: string; data?: Helium10LiveAsinData | null; undoAttempt?: boolean } = {}) {
  const sql = await getDatabaseClient();
  const checked = status !== "queued";
  await sql`
    UPDATE niche_h10_backfill SET
      status = ${status},
      note = ${extra.note ?? null},
      attempts = attempts - ${extra.undoAttempt ? 1 : 0},
      h10_data = COALESCE(${extra.data ? sql.json(JSON.parse(JSON.stringify(extra.data))) : null}, h10_data),
      h10_sales = COALESCE(${extra.data?.sales ?? null}, h10_sales),
      h10_bsr = COALESCE(${extra.data?.bsr ?? null}, h10_bsr),
      checked_at = CASE WHEN ${checked} THEN NOW() ELSE checked_at END
    WHERE asin = ${asin}
  `;
}

/** Dòng tạm từ kết quả search (chưa có số liệu bán) để AI phân loại trước. */
function hitRow(hit: QueueRow["hit"]): NicheResearchRow {
  const { seenAt = [], ...rest } = hit;
  const row: NicheResearchRow = { hit: rest, seenAt, metrics: null, classification: null, keywords: [] };
  row.metrics = emptyMetrics(row);
  return row;
}

/** Từ phân loại AI → nhóm ưu tiên trong hàng chờ (cùng điều kiện POD + design như lúc thêm vào kho). */
export function prescreenHint(row: NicheResearchRow): { hint: H10PrescreenHint; note: string | null } {
  const reason = classificationExcludeReason(row, PRESCREEN_FILTERS);
  return reason ? { hint: "unlikely", note: EXCLUDE_REASON_LABEL[reason] } : { hint: "likely", note: null };
}

/**
 * AI đọc trước một lô ASIN chưa đọc trong hàng chờ (không đụng H10). Lỗi AI thì để nguyên (NULL), vòng sau thử lại.
 * Trả về số ASIN đã đọc.
 */
export async function prescreenQueued(limit = PRESCREEN_BATCH): Promise<number> {
  const sql = await getDatabaseClient();
  type Item = Pick<QueueRow, "asin" | "product_type" | "hit">;
  const items: Item[] = await sql<Item[]>`
    SELECT asin, product_type, hit FROM niche_h10_backfill
    WHERE status = 'queued' AND ai_hint IS NULL
    ORDER BY (score + LEAST(seen_count - 1, 4) * 5) DESC LIMIT ${limit}
  `;
  if (!items.length) return 0;
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = item.product_type ?? "";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  let done = 0;
  for (const [productType, group] of groups) {
    const rows = group.map((item) => hitRow(item.hit));
    try {
      await classifyRows(rows, { productType: productType || undefined, onProgress: () => {} });
    } catch (error) {
      console.warn(`[H10 bù số liệu] AI đọc trước lỗi, để vòng sau: ${error instanceof Error ? error.message : String(error)}`);
      return done;
    }
    const updates = rows.map((row) =>
      row.classification
        ? { asin: row.hit.asin, ...prescreenHint(row) }
        : { asin: row.hit.asin, hint: "unknown" as const, note: "AI không trả kết quả" },
    );
    // AI cho là không phải POD → loại luôn, không tốn lượt H10 (09–10/12/2026: 7.021 lượt cho nhóm này → 58 ASIN thêm được)
    await sql`
      UPDATE niche_h10_backfill b SET ai_hint = x.hint, ai_hint_note = x.note,
        status = CASE WHEN x.hint = 'unlikely' THEN 'excluded' ELSE b.status END,
        note = CASE WHEN x.hint = 'unlikely' THEN ${PRESCREEN_EXCLUDE_NOTE} || COALESCE(x.note, 'không phải POD') ELSE b.note END,
        checked_at = CASE WHEN x.hint = 'unlikely' THEN NOW() ELSE b.checked_at END
      FROM jsonb_to_recordset(${sql.json(updates)}) AS x(asin text, hint text, note text)
      WHERE b.asin = x.asin AND b.status = 'queued'
    `;
    done += updates.length;
  }
  return done;
}

/** ASIN AI đã cho là không phải POD mà còn trong hàng chờ (đọc trước 10/12/2026, hoặc xếp lại sau 30 ngày) → loại. */
async function excludeUnlikelyQueued() {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_h10_backfill SET status = 'excluded', checked_at = NOW(),
      note = ${PRESCREEN_EXCLUDE_NOTE} || COALESCE(ai_hint_note, 'không phải POD')
    WHERE status = 'queued' AND ai_hint = 'unlikely'
  `;
}

type CheckOutcome = "ok" | "rate_limited" | "unavailable" | "idle";

/** Cứ từng này lượt thì 1 lượt Sales Estimator (hàng bù) được làm trước Xray (hàng sales riêng); hết việc thì nhường. */
const ESTIMATOR_EVERY = 2;
let batchTurn = 0;

/**
 * Một lượt tra H10: Xray cho hàng chờ SALES RIÊNG ASIN (child-sales.ts) và Sales Estimator cho hàng bù ASIN thiếu
 * sales — luân phiên, bên này hết việc thì làm bên kia. Xray hết lượt thì chỉ Sales Estimator chạy.
 */
export async function checkBatch(): Promise<CheckOutcome> {
  const state = await readState();
  const xrayOpen = !(state.xrayPausedUntil && Date.parse(state.xrayPausedUntil) > Date.now());
  const estimatorFirst = !xrayOpen || ++batchTurn % ESTIMATOR_EVERY === 0;
  const steps = estimatorFirst ? [checkEstimatorBatch, ...(xrayOpen ? [checkChildBatch] : [])] : [checkChildBatch, checkEstimatorBatch];
  for (const step of steps) {
    const outcome = await step();
    if (outcome !== "idle") return outcome;
  }
  return "idle";
}

/** Phiên H10 hết hạn: nghỉ tới đêm sau (cả hai bên dùng chung tài khoản chính). */
async function pauseUnauthorized(message: string): Promise<CheckOutcome> {
  await patchState({
    pausedUntil: nextWindowStart().toISOString(),
    pauseReason: `Phiên Helium 10 hết hạn (${message.slice(0, 120)}) — cập nhật cookie H10 trên web`,
  });
  console.warn("[H10 bù số liệu] phiên H10 hết hạn — nghỉ tới đêm sau");
  return "unavailable";
}

/** Xray một lô (tối đa 50 ASIN) của hàng chờ sales riêng ASIN nhiều biến thể. Xray hết lượt → "idle" (nhường lượt). */
async function checkChildBatch(): Promise<CheckOutcome> {
  // Ưu tiên tài khoản Xray riêng (chỉ tra ASIN từ Yêu cầu quét) → rồi tài khoản crawl lẻ mượn → tài khoản chính
  const source = await nicheXraySource({ allowDedicated: true });
  if (!source.cookie) return "idle";
  const batchSize = Math.max(1, Math.min(XRAY_ASINS_PER_REQUEST, source.budget ?? XRAY_ASINS_PER_REQUEST));
  const rows = await claimChildBatch(batchSize, { requestOnly: source.dedicated }).catch((error) => {
    // Bảng chưa có (chưa migrate) → bỏ qua phần số riêng
    console.warn("[Sales riêng ASIN] không đọc được hàng chờ:", error instanceof Error ? error.message : String(error));
    return [];
  });
  if (!rows.length) return "idle";
  let found: Map<string, XrayAsinSales>;
  try {
    found = await getXraySales(
      rows.map((row) => row.asin),
      source.cookie,
      { onFetched: source.borrowed ? (n, left) => noteXrayBorrowUse(n, left) : undefined },
    );
  } catch (error) {
    const kind = error instanceof XrayError ? error.kind : "error";
    const message = error instanceof Error ? error.message : String(error);
    if (source.borrowed && (kind === "quota" || kind === "unauthorized")) {
      // Tài khoản mượn hết lượt / hết phiên → trả về tài khoản chính, lô thử lại ngay ở lượt sau
      await stopXrayBorrow(`Tài khoản crawl lẻ: ${message.slice(0, 150)}`);
      await releaseChildBatch(rows);
      return "ok";
    }
    await patchState({ lastCheckAt: new Date().toISOString() });
    if (kind === "rate_limited") {
      await releaseChildBatch(rows);
      return "rate_limited";
    }
    if (kind === "quota") {
      // Hết hạn mức không phải lỗi của ASIN → trả lô về hàng chờ, chờ Xray có lại lượt; Sales Estimator vẫn chạy
      await releaseChildBatch(rows);
      await patchState({
        xrayPausedUntil: new Date(Date.now() + XRAY_QUOTA_RETRY_MINUTES * 60_000).toISOString(),
        xrayPauseReason: `${message} — sales riêng ASIN chờ Xray có lại lượt (thử lại sau ${XRAY_QUOTA_RETRY_MINUTES} phút)`,
      });
      console.warn(`[Sales riêng ASIN] ${message} — ${XRAY_QUOTA_RETRY_MINUTES} phút sau thử Xray lại`);
      return "idle";
    }
    if (kind === "unauthorized") {
      await releaseChildBatch(rows);
      if (source.dedicated) {
        // Tài khoản Xray riêng hết phiên: chỉ tạm dừng phần Xray để Sales Estimator ("bulk") vẫn chạy bình thường
        await patchState({
          xrayPausedUntil: new Date(Date.now() + XRAY_QUOTA_RETRY_MINUTES * 60_000).toISOString(),
          xrayPauseReason: `Phiên H10 Xray riêng hết hạn (${message.slice(0, 100)}) — cập nhật cookie mới`,
        });
        console.warn(`[Sales riêng ASIN] Phiên H10 Xray riêng hết hạn: ${message}`);
        return "idle";
      }
      return pauseUnauthorized(message);
    }
    // Lỗi cả lô (H10 trả lạ / quá thời gian): mỗi ASIN tính 1 lần thử, quá MAX_ATTEMPTS thì bỏ
    await failChildBatch(rows, message);
    return "ok";
  }
  await patchState({ lastCheckAt: new Date().toISOString() });
  const result = await saveChildResults(rows, found);
  console.log(`[Sales riêng ASIN] Xray ${rows.length} ASIN → ${result.done} có số con, ${result.noChild} không có; cập nhật ${result.runs} lượt quét`);
  return "ok";
}

/**
 * Sales Estimator (Black Box) từng ASIN cho hàng bù ASIN thiếu sales — không trừ hạn mức Xray. Số trả về là số CẢ
 * NHÓM biến thể (không ghi salesLevel): ASIN được thêm vào ngách mà cả nhóm ≥ 100 thì vào hàng sales riêng (Xray).
 */
async function checkEstimatorBatch(): Promise<CheckOutcome> {
  const state = await readState();
  if (state.estimatorPausedUntil && Date.parse(state.estimatorPausedUntil) > Date.now()) return "idle";
  const cookie = buildHelium10CookieHeader(parseHelium10Cookies((await getHelium10Config()).cookies));
  if (!cookie) {
    await patchState({ pausedUntil: nextWindowStart().toISOString(), pauseReason: "Server chưa có cookie Helium 10" });
    return "unavailable";
  }
  const rows = await claimBatch(ESTIMATOR_BATCH);
  if (!rows.length) return "idle";
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    // Listing > 1 năm (ước tính từ mã ASIN) → không tốn lượt H10: team không cạnh tranh listing cũ (11/12/2026)
    const age = estimateAvailableDays(row.asin);
    if (age != null && age > FRESH_MAX_DAYS) {
      await setStatus(row.asin, "excluded", { note: `Listing > 1 năm (ước tính từ mã ASIN: ~${age} ngày)` });
      continue;
    }
    if (i > 0) await sleep(ESTIMATOR_GAP_MS);
    const result = await fetchHelium10AsinMetrics(row.asin, cookie);
    if (result.status === "rate_limited" || result.status === "unauthorized") {
      for (const rest of rows.slice(i)) await setStatus(rest.asin, "queued", { undoAttempt: true });
      await patchState({ lastCheckAt: new Date().toISOString() });
      return result.status === "unauthorized" ? pauseUnauthorized(result.error ?? "HTTP 401/403") : "rate_limited";
    }
    if (result.status === "quota") {
      // Hết hạn mức không phải lỗi của ASIN → trả lô về hàng chờ, nghỉ rồi thử lại; Xray (nếu còn lượt) vẫn chạy
      for (const rest of rows.slice(i)) await setStatus(rest.asin, "queued", { undoAttempt: true });
      await patchState({
        lastCheckAt: new Date().toISOString(),
        estimatorPausedUntil: new Date(Date.now() + XRAY_QUOTA_RETRY_MINUTES * 60_000).toISOString(),
        estimatorPauseReason: `${result.error} — hàng bù chờ (thử lại sau ${XRAY_QUOTA_RETRY_MINUTES} phút)`,
      });
      console.warn(`[H10 bù số liệu] ${result.error} — ${XRAY_QUOTA_RETRY_MINUTES} phút sau thử lại`);
      return "idle";
    }
    if (result.status === "error" || !result.data) {
      await setStatus(row.asin, row.attempts >= MAX_ATTEMPTS ? "failed" : "queued", {
        note: (result.error ?? "Sales Estimator lỗi").slice(0, 300),
      });
      continue;
    }
    const data: Helium10LiveAsinData = { ...result.data, asin: row.asin };
    const hasSales = data.sales != null && data.sales > 0;
    await setStatus(row.asin, hasSales ? "pending_ai" : "no_sales", {
      data,
      note: hasSales ? undefined : "Helium 10 Sales Estimator không có số liệu",
    });
  }
  await patchState({ lastCheckAt: new Date().toISOString() });
  return "ok";
}

interface PendingRow extends QueueRow {
  h10_data: Helium10LiveAsinData;
}

interface TargetRun {
  id: string;
  options: { filters?: ResearchFilters; productType?: string; personalRequest?: boolean } | null;
}

/** Lượt xong mới nhất của keyword (kết quả bù hiện ở đó). */
async function latestRun(teamId: string, keyword: string): Promise<TargetRun | null> {
  const sql = await getDatabaseClient();
  const [run] = await sql<TargetRun[]>`
    SELECT id, options FROM niche_research_runs
    WHERE team_id = ${teamId} AND seed_keyword = ${keyword} AND status = 'completed'
    ORDER BY finished_at DESC NULLS LAST LIMIT 1
  `;
  return run ?? null;
}

/** Dựng lại dòng kết quả như lúc quét, với số liệu bán của H10. */
function toRow(item: PendingRow): NicheResearchRow {
  const { seenAt = [], ...hit } = item.hit;
  const row: NicheResearchRow = { hit, seenAt, metrics: null, classification: null, keywords: [] };
  const h10 = item.h10_data;
  const fetchedAt = (item.checked_at ?? new Date()).toISOString();
  row.h10 = { monthlySales: h10.sales ?? null, bsr: h10.bsr ?? null, fetchedAt };
  row.metrics = {
    ...emptyMetrics(row, h10.title, h10.brand),
    price: h10.price ?? null,
    monthlySales: h10.sales ?? null,
    bsr: h10.bsr ?? null,
    salesSource: "helium10",
    // Chỉ số Xray (ghi salesLevel) là số riêng ASIN; số Sales Estimator cũ trong hàng chờ là số cả nhóm
    ...(h10.salesLevel === "asin" ? { salesLevel: "asin" as const } : {}),
    variations: h10.variations ?? null,
    parentAsin: h10.parentAsin ?? null,
    parentSales: h10.parentSales ?? null,
  };
  return row;
}

/** Một quyết định của bước thêm ASIN (để chạy thử xem trước, không ghi DB). */
export interface PromoteDecision {
  asin: string;
  keyword: string;
  outcome: "promoted" | "off_topic" | "excluded";
  reason?: string;
  niche?: string | null;
  title?: string;
  sales?: number | null;
}

/**
 * AI phân loại các ASIN H10 đã có số liệu, đạt điều kiện thì thêm vào lượt mới nhất của keyword.
 * `dryRun`: chạy đủ các bước AI nhưng không ghi gì vào lượt / hàng chờ — trả danh sách quyết định để xem trước.
 */
export async function promotePending(
  limit = 200,
  options: { dryRun?: boolean; onDecision?: (decision: PromoteDecision) => void } = {},
): Promise<{ promoted: number; excluded: number }> {
  const { dryRun = false } = options;
  const sql = await getDatabaseClient();
  const pending = await sql<PendingRow[]>`
    SELECT asin, team_id, keyword, product_type, hit, attempts, h10_data, checked_at
    FROM niche_h10_backfill WHERE status = 'pending_ai' ORDER BY checked_at LIMIT ${limit}
  `;
  const groups = new Map<string, PendingRow[]>();
  for (const item of pending) {
    const key = `${item.team_id}\u0000${item.keyword}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  let promoted = 0;
  let excluded = 0;
  const log = (message: string) => console.info(`[H10 bù số liệu] ${message}`);
  const exclude = async (row: NicheResearchRow, keyword: string, note: string) => {
    excluded += 1;
    options.onDecision?.({ asin: row.hit.asin, keyword, outcome: "excluded", reason: note, title: row.metrics?.title || row.hit.title });
    if (!dryRun) await setStatus(row.hit.asin, "excluded", { note });
  };

  // 1. Mỗi keyword: lượt đích + lọc giá (chỉ DB, không gọi AI)
  interface Prepared {
    keyword: string;
    teamId: string;
    run: TargetRun;
    productType: string | undefined;
    filters: ResearchFilters;
    passPrice: NicheResearchRow[];
  }
  const prepared: Prepared[] = [];
  for (const items of groups.values()) {
    const { team_id: teamId, keyword } = items[0];
    const run = await latestRun(teamId, keyword);
    if (!run) {
      for (const item of items) await exclude(toRow(item), keyword, "Keyword không còn lượt quét nào");
      continue;
    }
    const productType = run.options?.productType ?? items[0].product_type ?? undefined;
    // Cùng điều kiện máy quét dùng: POD có design, doanh thu từ $5/tháng, không lọc giá
    const filters: ResearchFilters = {
      ...(run.options?.filters ?? WATCH_RUN_OPTIONS.filters),
      podOnly: true,
      requireDesign: true,
      minPrice: 0,
      minRevenue: Math.max(5, run.options?.filters?.minRevenue ?? 5),
      // Lượt của yêu cầu quét cá nhân: máy quét giữ cả ASIN AI chưa rõ POD/design — bù sau cũng giữ như vậy
      ...(run.options?.personalRequest ? { allowUnknownPod: true, allowUnknownDesign: true } : {}),
    };
    const passPrice: NicheResearchRow[] = [];
    for (const row of items.map(toRow)) {
      const reason = priceExcludeReason(row, filters);
      if (reason) await exclude(row, keyword, EXCLUDE_REASON_LABEL[reason]);
      else passPrice.push(row);
    }
    if (passPrice.length) prepared.push({ keyword, teamId, run, productType, filters, passPrice });
  }

  // 2. AI phân loại gộp cả đợt theo loại sản phẩm — trước đây gọi riêng từng keyword (40 ASIN ~33 keyword
  //    → ~33 lượt gọi nối tiếp, ~100 ASIN/giờ trong khi H10 tra ~5.000/giờ)
  const byType = new Map<string, NicheResearchRow[]>();
  for (const p of prepared) byType.set(p.productType ?? "", [...(byType.get(p.productType ?? "") ?? []), ...p.passPrice]);
  for (const [type, rows] of byType) {
    // AI lỗi → để nguyên pending_ai, lần sau thử lại
    try {
      await classifyRows(rows, { productType: type || undefined, onProgress: () => {} });
    } catch (error) {
      log(`AI phân loại lỗi, để lần sau: ${error instanceof Error ? error.message : String(error)}`);
      return { promoted, excluded };
    }
  }

  // 3. Mỗi keyword: lọc theo phân loại, chấm lạc đề, ghi vào lượt — vài keyword cùng lúc
  const promoteGroup = async ({ keyword, teamId, run, filters, passPrice }: Prepared) => {
    const keep: NicheResearchRow[] = [];
    for (const row of passPrice) {
      const reason = classificationExcludeReason(row, filters);
      if (reason) await exclude(row, keyword, EXCLUDE_REASON_LABEL[reason]);
      else keep.push(row);
    }
    if (!keep.length) return;
    try {
      // Nhóm nhãn ngách lượt đã chấm thì theo đúng kết luận đó (cùng nhãn, cùng keyword → cùng kết quả); chỉ hỏi AI nhóm mới
      const existing = await sql<{ asin: string; niche: string | null; off_topic: boolean | null }[]>`
        SELECT asin, niche, (data->>'offTopic')::boolean AS off_topic FROM niche_research_items WHERE run_id = ${run.id}
      `;
      const known: KnownRelevance = {};
      for (const r of existing) if (r.off_topic != null && r.niche) known[r.asin] = { offTopic: r.off_topic, title: "", niche: r.niche };
      // ASIN người dùng bấm X "Lạc đề" — luôn thắng kết luận AI
      Object.assign(known, await getUserRelevance(teamId, keyword).catch(() => ({})));
      const pendingRows = applyKnownRelevance(keep, known, keyword);
      if (pendingRows.length) {
        const verdicts = await judgeRelevance(
          keyword,
          pendingRows.map((r) => ({
            asin: r.hit.asin,
            title: r.metrics?.title || r.hit.title,
            niche: r.classification?.niche,
            sales: r.metrics?.monthlySales,
          })),
          { examples: await getRelevanceExamples(teamId, keyword).catch(() => []) },
        );
        for (const row of pendingRows) {
          const relevant = verdicts.get(row.hit.asin);
          if (relevant != null) row.offTopic = !relevant;
        }
      }
    } catch {
      // Kiểm tra chủ đề lỗi → coi là đúng chủ đề, như lúc quét
    }

    for (const row of keep) {
      options.onDecision?.({
        asin: row.hit.asin,
        keyword,
        outcome: row.offTopic ? "off_topic" : "promoted",
        niche: row.classification?.niche ?? null,
        title: row.metrics?.title || row.hit.title,
        sales: row.metrics?.monthlySales ?? null,
      });
    }
    promoted += keep.filter((r) => !r.offTopic).length;
    excluded += keep.filter((r) => r.offTopic).length;
    if (dryRun) return;

    const records = keep.map((row) => ({
      run_id: run.id,
      asin: row.hit.asin,
      niche: row.classification?.niche ?? null,
      business_model: businessModelLabel(row),
      monthly_sales: row.metrics?.monthlySales != null ? Math.round(row.metrics.monthlySales) : null,
      data: JSON.parse(JSON.stringify(row)),
    }));
    // ASIN đã có trong lượt (vd lần quét sau SellerSprite đã có số liệu) thì giữ bản của lượt
    await sql`INSERT INTO niche_research_items ${sql(records)} ON CONFLICT (run_id, asin) DO NOTHING`;
    await refreshRunSummary(run.id);
    // Số Sales Estimator là số cả nhóm: cả nhóm ≥ 100 → hàng chờ sales riêng (Xray); < 100 thì không cần tra
    await enqueueChildSales(keep).catch((error) =>
      log(`"${keyword}": không đưa được vào hàng sales riêng: ${error instanceof Error ? error.message : String(error)}`),
    );
    for (const row of keep) {
      await sql`
        UPDATE niche_h10_backfill SET status = ${row.offTopic ? "excluded" : "promoted"}, promoted_run_id = ${run.id},
          note = ${row.offTopic ? "Lạc đề keyword (lưu trong lượt nhưng không tính vào ngách)" : null}
        WHERE asin = ${row.hit.asin}
      `;
    }
    log(`"${keyword}": thêm ${keep.length} ASIN (H10) vào lượt ${run.id.slice(0, 8)}`);
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PROMOTE_GROUP_CONCURRENCY, prepared.length) }, async () => {
      while (next < prepared.length) {
        const group = prepared[next++];
        try {
          await promoteGroup(group);
        } catch (error) {
          // Một keyword lỗi (DB…) không chặn keyword khác; ASIN của nó vẫn pending_ai, lần sau làm lại
          log(`"${group.keyword}": lỗi khi thêm, để lần sau: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }),
  );
  return { promoted, excluded };
}

/** Tính lại số ASIN + tóm tắt của lượt sau khi thêm dòng. */
async function refreshRunSummary(runId: string) {
  const sql = await getDatabaseClient();
  const rows = (await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`).map((r) => r.data);
  await sql`
    UPDATE niche_research_runs
    SET asin_count = ${rows.filter((r) => !r.offTopic).length},
        summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(rows))))}
    WHERE id = ${runId}
  `;
}

/** Dọn hàng chờ: không thấy lại 30 ngày; đã tra xong quá 90 ngày; dòng "running" bị bỏ dở (tiến trình chết). */
/**
 * Lô đang tra dở khi tiến trình chết / deploy (status 'running') → trả về hàng chờ, không tính lần thử đó.
 * Chỉ gọi khi đang giữ khoá (không tiến trình nào khác đang tra).
 */
async function recoverRunning() {
  const sql = await getDatabaseClient();
  await sql`UPDATE niche_h10_backfill SET status = 'queued', attempts = GREATEST(attempts - 1, 0) WHERE status = 'running'`;
  await sql`
    UPDATE niche_asin_child_sales SET status = 'queued', attempts = GREATEST(attempts - 1, 0) WHERE status = 'running'
  `.catch(() => undefined); // bảng chưa có (chưa migrate)
}

/** Cookie H10 vừa đổi (tài khoản / quota mới) → bỏ trạng thái nghỉ để worker tra lại ngay ở vòng sau (≤ 1 phút). */
export async function resumeH10Backfill() {
  await patchState({ pausedUntil: new Date().toISOString(), pauseReason: "", rateLimitsInRow: 0 });
}

async function cleanup() {
  const sql = await getDatabaseClient();
  await excludeUnlikelyQueued();
  // ASIN vào hàng chờ vì lúc quét SellerSprite bị chặn; quét lại đã có số liệu bán → không tốn lượt H10 nữa
  await sql`
    UPDATE niche_h10_backfill b SET status = 'excluded', note = 'Đã có số liệu SellerSprite (quét lại)', checked_at = NOW()
    WHERE b.status = 'queued'
      AND EXISTS (SELECT 1 FROM niche_research_items i WHERE i.asin = b.asin AND i.monthly_sales > 0)
  `;
  await sql`
    DELETE FROM niche_h10_backfill
    WHERE (status = 'queued' AND last_seen_at < NOW() - make_interval(days => ${QUEUE_TTL_DAYS}))
       OR (status IN ('no_sales', 'excluded', 'failed') AND checked_at < NOW() - make_interval(days => ${CHECKED_TTL_DAYS}))
  `;
}

export interface H10BackfillOverview {
  enabled: boolean;
  window: string;
  /** Nhịp tra (giây/ASIN) ban đêm / ban ngày; ban ngày null = không tra. */
  nightIntervalSec: number;
  dayIntervalSec: number | null;
  counts: Partial<Record<H10BackfillStatus, number>>;
  /** ASIN đang chờ tra theo kết quả AI đọc trước (unlikely bị loại ngay nên thường 0; unread = chưa đọc / AI không trả kết quả). */
  prescreen: { likely: number; unlikely: number; unread: number };
  checkedLast24h: number;
  promotedLast24h: number;
  pausedUntil: string | null;
  pauseReason: string | null;
  lastCheckAt: string | null;
  /** Xray hết lượt: hàng sales riêng chờ tới lúc này (Sales Estimator vẫn chạy hàng bù). */
  xrayPausedUntil: string | null;
  xrayPauseReason: string | null;
  /** Sales Estimator hết lượt: hàng bù chờ tới lúc này. */
  estimatorPausedUntil: string | null;
  estimatorPauseReason: string | null;
  /** Hàng chờ sales riêng ASIN (child-sales.ts) — worker tra trước phần bù. null = bảng chưa có. */
  childSales: Awaited<ReturnType<typeof childSalesStatus>> | null;
}

/** Tình trạng hàng chờ cho trang máy quét. */
export async function getH10BackfillOverview(): Promise<H10BackfillOverview> {
  const sql = await getDatabaseClient();
  const [counts, hints, recent, state, childSales] = await Promise.all([
    sql<{ status: H10BackfillStatus; n: number }[]>`SELECT status, COUNT(*)::int AS n FROM niche_h10_backfill GROUP BY status`,
    sql<{ likely: number; unlikely: number; unread: number }[]>`
      SELECT COUNT(*) FILTER (WHERE ai_hint = 'likely')::int AS likely,
             COUNT(*) FILTER (WHERE ai_hint = 'unlikely')::int AS unlikely,
             COUNT(*) FILTER (WHERE ai_hint IS NULL OR ai_hint = 'unknown')::int AS unread
      FROM niche_h10_backfill WHERE status = 'queued'
    `,
    sql<{ checked: number; promoted: number }[]>`
      SELECT COUNT(*)::int AS checked, COUNT(*) FILTER (WHERE status = 'promoted')::int AS promoted
      FROM niche_h10_backfill WHERE checked_at > NOW() - INTERVAL '24 hours'
        AND NOT (status = 'excluded' AND h10_data IS NULL)
    `,
    readState(),
    childSalesStatus().catch(() => null),
  ]);
  const [start, end] = windowHours();
  const pausedUntil = state.pausedUntil && Date.parse(state.pausedUntil) > Date.now() ? state.pausedUntil : null;
  const xrayPausedUntil = state.xrayPausedUntil && Date.parse(state.xrayPausedUntil) > Date.now() ? state.xrayPausedUntil : null;
  const estimatorPausedUntil =
    state.estimatorPausedUntil && Date.parse(state.estimatorPausedUntil) > Date.now() ? state.estimatorPausedUntil : null;
  return {
    enabled: enabled(),
    window: `${start}h–${end}h`,
    nightIntervalSec: intervalMs() / 1000,
    dayIntervalSec: dayIntervalMs() != null ? dayIntervalMs()! / 1000 : null,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    prescreen: hints[0] ?? { likely: 0, unlikely: 0, unread: 0 },
    checkedLast24h: recent[0]?.checked ?? 0,
    promotedLast24h: recent[0]?.promoted ?? 0,
    pausedUntil,
    pauseReason: pausedUntil ? state.pauseReason ?? null : null,
    lastCheckAt: state.lastCheckAt ?? null,
    xrayPausedUntil,
    xrayPauseReason: xrayPausedUntil ? state.xrayPauseReason ?? null : null,
    estimatorPausedUntil,
    estimatorPauseReason: estimatorPausedUntil ? state.estimatorPauseReason ?? null : null,
    childSales,
  };
}

const globalForWorker = globalThis as typeof globalThis & { nicheH10BackfillWorker?: { started: boolean } };
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

export function startNicheH10BackfillWorker() {
  const state = (globalForWorker.nicheH10BackfillWorker ??= { started: false });
  if (state.started || !enabled()) return;
  state.started = true;
  const holder = `${hostname()}:${process.pid}`;
  console.info(`[H10 bù số liệu] worker khởi động trên ${holder}, khung ${windowHours().join("h–")}h giờ VN`);

  let prescreening = false;
  let promoting = false;
  let recovered = false;
  // Một lượt AI tại một thời điểm (tránh hai lượt cùng nhận một ASIN pending_ai); làm liền tới khi hết việc
  const promoteInBackground = () => {
    if (promoting) return;
    promoting = true;
    void (async () => {
      for (let round = 0; round < PROMOTE_ROUNDS; round++) {
        const { promoted, excluded } = await promotePending();
        if (promoted + excluded === 0) break;
      }
    })()
      .catch((error) => console.warn("[H10 bù số liệu] AI phân loại lỗi:", error instanceof Error ? error.message : String(error)))
      .finally(() => {
        promoting = false;
      });
  };
  const loop = async () => {
    for (;;) {
      // Không có gì để tra / đang nghỉ thì hỏi lại mỗi phút (giữ khoá + chạy bước AI cho ASIN đã có số liệu)
      let wait = 60_000;
      try {
        if (!(await takeLease(holder))) {
          await sleep(60_000);
          continue;
        }
        if (!recovered) {
          await recoverRunning();
          await excludeUnlikelyQueued();
          recovered = true;
        }
        const current = await readState();
        const today = vnDay();
        if (current.lastCleanupDay !== today) {
          await cleanup();
          await patchState({ lastCleanupDay: today });
        }
        // Bước AI không đụng H10 → chạy cả khi H10 đang nghỉ; chạy song song, không chờ — AI chậm (model chính
        // quá giờ rồi mới sang dự phòng, có lúc 3–4 phút/lần) từng làm mỗi vòng chỉ tra được 1 lô H10
        promoteInBackground();
        // AI đọc trước (~1 giây/ASIN) chạy song song, không chờ — để không kéo chậm nhịp tra H10
        if (!prescreening) {
          prescreening = true;
          void prescreenQueued()
            .catch((error) => console.warn("[H10 bù số liệu] AI đọc trước lỗi:", error instanceof Error ? error.message : String(error)))
            .finally(() => {
              prescreening = false;
            });
        }
        const paused = current.pausedUntil && Date.parse(current.pausedUntil) > Date.now();
        const pace = inWindow(vnHour(), windowHours()) ? intervalMs() : dayIntervalMs();
        if (!paused && pace) {
          const outcome = await checkBatch();
          if (outcome === "rate_limited") {
            const inRow = (current.rateLimitsInRow ?? 0) + 1;
            const stop = inRow >= RATE_LIMIT_STOP_AFTER;
            await patchState({
              rateLimitsInRow: stop ? 0 : inRow,
              pausedUntil: (stop ? nextWindowStart() : new Date(Date.now() + RATE_LIMIT_PAUSE_MINUTES * 60_000)).toISOString(),
              pauseReason: stop
                ? `Helium 10 báo quá tải ${RATE_LIMIT_STOP_AFTER} lần liền — nghỉ tới đêm sau`
                : `Helium 10 báo quá tải (429) — nghỉ ${RATE_LIMIT_PAUSE_MINUTES} phút`,
            });
            console.warn(`[H10 bù số liệu] H10 trả 429 (lần ${inRow} liền)${stop ? " — nghỉ tới đêm sau" : ""}`);
          } else if (outcome === "ok") {
            if (current.rateLimitsInRow) await patchState({ rateLimitsInRow: 0 });
            promoteInBackground();
          }
          wait = outcome === "ok" ? pace : outcome === "idle" ? 10 * 60_000 : 5 * 60_000;
        }
      } catch (error) {
        // Bảng chưa có (chưa migrate) / mất kết nối DB → nghỉ rồi thử lại
        console.warn("[H10 bù số liệu] vòng lặp lỗi:", error instanceof Error ? error.message : String(error));
      }
      await sleep(wait);
    }
  };
  const startup = setTimeout(() => void loop(), 15_000);
  startup.unref?.();
}
