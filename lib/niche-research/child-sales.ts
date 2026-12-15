// Sales/tháng của RIÊNG từng ASIN cho ASIN nhiều biến thể (bảng niche_asin_child_sales, migration 210).
// SellerSprite trả sales cấp ASIN cha (gộp mọi biến thể); Helium 10 Sales Estimator cũng vậy (đo 10/12/2026). Số riêng
// chỉ có từ Helium 10 Xray "child sales" — hạn mức 5,000 lượt/kỳ nên tra có thứ tự:
//   tier 1 = nhiều biến thể, trung bình mỗi biến thể ≥ 5/tháng · tier 2 = chỉ có số tối thiểu theo nhãn Amazon.
// Từ 10/12/2026 hàng chờ Xray CHỈ nhận ASIN listing ≤ 1 năm (availableDays của SellerSprite) và số cả nhóm chia số
// biến thể ≥ 5/tháng (xrayQueueTier): ~20k ASIN chờ trong khi 1 tài khoản có 5,000 lượt. ASIN ngoài điều kiện vẫn tra
// tay được (nút ↻).
// Luồng: lượt quét lưu xong (completeRun) → số con còn mới (≤ REUSE_DAYS) thì áp luôn, chưa có thì đưa vào hàng chờ →
// worker H10 (h10-backfill.ts, trước phần bù ASIN thiếu sales) tra Xray lô 50 → áp số con vào lượt mới nhất của các
// keyword có ASIN đó + tính lại tóm tắt ngách. Xray hết lượt thì chờ, KHÔNG lấy số cả nhóm thay.
import "server-only";

import { getDatabaseClient } from "../db";
import type { XrayAsinSales } from "../helium10-xray";
import { summarizeRun } from "./aggregate";
import { rowListingDays } from "./asin-age";
import { salesBasis, WINNER_SALES } from "./sales-basis";
import type { NicheResearchRow } from "./types";

/** Số con tra được trong chừng này ngày thì lượt quét sau dùng lại, không tra lại. */
export const CHILD_SALES_REUSE_DAYS = 7;
/** Xray không có số con cho ASIN → chừng này ngày sau mới tra lại. */
const NO_CHILD_RECHECK_DAYS = 30;
const MAX_ATTEMPTS = 3;

/** skipped = không còn đủ điều kiện hàng chờ Xray (listing > 1 năm / không rõ / TB mỗi biến thể < 5) — migration 215. */
export type ChildSalesStatus = "queued" | "running" | "done" | "no_child" | "failed" | "skipped";

/** Hàng chờ Xray: chỉ ASIN listing trong chừng này ngày… */
export const XRAY_MAX_LISTING_DAYS = 365;
/** …và số cả nhóm chia số biến thể (trung bình mỗi biến thể) từ chừng này/tháng. */
export const XRAY_MIN_SALES_PER_VARIATION = 5;

/** Trung bình mỗi biến thể bán được (số cả nhóm / số biến thể; không rõ số biến thể → coi như 1). */
export function salesPerVariation(row: NicheResearchRow): number {
  const m = row.metrics;
  return (m?.monthlySales ?? 0) / Math.max(1, m?.variations ?? 1);
}

interface ChildRecord {
  asin: string;
  status: ChildSalesStatus;
  child_sales: number | null;
  parent_sales: number | null;
  parent_asin: string | null;
  variations: number | null;
  child_growth: number | null;
  checked_at: Date | null;
}

export interface ChildQueueRow {
  asin: string;
  attempts: number;
}

/**
 * ASIN có thể thay bằng số riêng: tier 1 / 2, null = không cần (đã có số riêng / không có số / lạc đề).
 * Dùng để áp số con đã tra và cho nút ↻ tra tay — không xét tuổi listing, số bán (xem xrayQueueTier).
 */
export function childSalesTier(row: NicheResearchRow): 1 | 2 | null {
  if (row.offTopic) return null;
  const basis = salesBasis(row);
  if (basis === "parent_only" || basis === "under_100") return 1;
  if (basis === "floor") return 2;
  return null;
}

/**
 * ASIN được đưa vào hàng chờ Xray tự động: listing ≤ 1 năm (thiếu ngày → ước tính từ mã ASIN; vẫn không rõ → không) và số cả nhóm chia số biến thể
 * ≥ 5/tháng (nhãn Amazon: số tối thiểu của riêng ASIN, đạt sẵn).
 */
export function xrayQueueTier(row: NicheResearchRow): 1 | 2 | null {
  // Thiếu ngày SellerSprite → ước tính từ mã ASIN (11/12/2026, asin-age.ts)
  const { days } = rowListingDays(row);
  if (days == null || days > XRAY_MAX_LISTING_DAYS) return null;
  const tier = childSalesTier(row);
  if (tier === 1 && salesPerVariation(row) < XRAY_MIN_SALES_PER_VARIATION) return null;
  return tier;
}

/** Thay số cả nhóm bằng số riêng ASIN (giữ số cả nhóm ở parentSales để tham khảo). */
export function applyChildMetrics(row: NicheResearchRow, rec: Pick<ChildRecord, "child_sales" | "parent_sales" | "parent_asin" | "variations" | "child_growth" | "checked_at">): NicheResearchRow {
  const m = row.metrics;
  if (!m || rec.child_sales == null) return row;
  const groupSales = salesBasis(row) === "floor" ? null : m.monthlySales;
  return {
    ...row,
    metrics: {
      ...m,
      monthlySales: rec.child_sales,
      salesSource: "asin_child",
      parentSales: m.parentSales ?? groupSales ?? rec.parent_sales ?? null,
      parentAsin: m.parentAsin || rec.parent_asin || null,
      variations: m.variations ?? rec.variations ?? null,
      asinSalesGrowth: rec.child_growth ?? null,
      asinSalesAt: (rec.checked_at ?? new Date()).toISOString(),
    },
  };
}

/** Một ngày trong lịch sử bán riêng ASIN của H10 Xray (childSales.history). */
export interface XrayDailyPoint {
  date: string;
  value: number;
}

/** Lịch sử Xray → các ngày có số (bỏ ngày null), cũ trước. Nhận {ngày: số} hoặc [[ngày, số]] / [{date, value}]. */
export function parseChildHistory(history: unknown): XrayDailyPoint[] {
  const points: XrayDailyPoint[] = [];
  const push = (date: unknown, value: unknown) => {
    const t = typeof date === "number" ? (date < 1e12 ? date * 1000 : date) : Date.parse(String(date));
    if (!Number.isFinite(t) || typeof value !== "number" || !Number.isFinite(value) || value < 0) return;
    points.push({ date: new Date(t).toISOString().slice(0, 10), value });
  };
  if (Array.isArray(history)) {
    for (const item of history) {
      if (Array.isArray(item)) push(item[0], item[1]);
      else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        push(o.date ?? o.day ?? o.timestamp, o.value ?? o.sales ?? o.units);
      }
    }
  } else if (history && typeof history === "object") {
    for (const [date, value] of Object.entries(history as Record<string, unknown>)) push(date, value);
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

/** Lịch sử bán theo ngày của riêng ASIN (lần tra Xray gần nhất) — để vẽ biểu đồ popup Chi tiết ASIN. */
export async function getXrayDaily(asin: string): Promise<{ checkedAt: string | null; points: XrayDailyPoint[] } | null> {
  const sql = await getDatabaseClient();
  const [rec] = await sql<{ child_history: unknown; checked_at: Date | null }[]>`
    SELECT child_history, checked_at FROM niche_asin_child_sales
    WHERE asin = ${asin} AND status = 'done' AND child_history IS NOT NULL
  `;
  if (!rec) return null;
  return { checkedAt: rec.checked_at ? new Date(rec.checked_at).toISOString() : null, points: parseChildHistory(rec.child_history) };
}

/**
 * Tăng trưởng 30 ngày gần nhất so với 30 ngày trước của riêng ASIN, từ childSales.history của Xray. Dạng history chưa
 * đối chiếu được (10/12/2026 Xray hết lượt): nhận {ngày: số} hoặc [[ngày, số]] / [{date, value}]; dạng khác → null.
 */
export function growthFromHistory(history: unknown): number | null {
  const points: Array<[number, number]> = [];
  const push = (date: unknown, value: unknown) => {
    const t = typeof date === "number" ? (date < 1e12 ? date * 1000 : date) : Date.parse(String(date));
    if (Number.isFinite(t) && typeof value === "number" && Number.isFinite(value)) points.push([t, value]);
  };
  if (Array.isArray(history)) {
    for (const item of history) {
      if (Array.isArray(item)) push(item[0], item[1]);
      else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        push(o.date ?? o.day ?? o.timestamp, o.value ?? o.sales ?? o.units);
      }
    }
  } else if (history && typeof history === "object") {
    for (const [date, value] of Object.entries(history as Record<string, unknown>)) push(date, value);
  }
  if (points.length < 50) return null;
  const last = Math.max(...points.map(([t]) => t));
  const DAY = 86_400_000;
  const sum = (from: number, to: number) => points.filter(([t]) => t > last - to * DAY && t <= last - from * DAY).reduce((s, [, v]) => s + v, 0);
  const recent = sum(0, 30);
  const before = sum(30, 60);
  return before > 0 ? Math.round(((recent - before) / before) * 100) : null;
}

/**
 * Dòng thay được bằng số con đã tra — cả dòng lạc đề (như applyToLatestRuns): không tính vào ngách nhưng popup Chi tiết
 * ASIN vẫn đúng số riêng. 15/12/2026: lượt "caraway ornament" bị AI đánh 28/28 lạc đề → B0HF4YS5QD mất số Xray 255,
 * chỉ còn nhãn "100+".
 */
export const canApplyChildSales = (r: NicheResearchRow) => childSalesTier({ ...r, offTopic: false }) != null;

/** Lượt quét vừa xong: áp số con còn mới vào các dòng (sửa tại chỗ) — trả về số dòng đã áp. */
export async function applyCachedChildSales(rows: NicheResearchRow[]): Promise<number> {
  const need = rows.filter(canApplyChildSales);
  if (!need.length) return 0;
  const sql = await getDatabaseClient();
  const cached = await sql<ChildRecord[]>`
    SELECT asin, status, child_sales, parent_sales, parent_asin, variations, child_growth, checked_at
    FROM niche_asin_child_sales
    WHERE asin IN ${sql(need.map((r) => r.hit.asin))} AND status = 'done' AND child_sales IS NOT NULL
      AND checked_at > NOW() - make_interval(days => ${CHILD_SALES_REUSE_DAYS})
  `;
  const byAsin = new Map(cached.map((c) => [c.asin, c]));
  let applied = 0;
  for (let i = 0; i < rows.length; i++) {
    const rec = byAsin.get(rows[i].hit.asin);
    if (!rec || !canApplyChildSales(rows[i])) continue;
    rows[i] = applyChildMetrics(rows[i], rec);
    applied += 1;
  }
  return applied;
}

/**
 * Đưa ASIN chưa có số riêng vào hàng chờ. ASIN đã có: cập nhật mức ưu tiên; số con / "không có số con" đã cũ thì
 * xếp lại hàng; đang chờ / đang tra thì để nguyên.
 */
export async function enqueueChildSales(
  rows: NicheResearchRow[],
  options?: { fromRequest?: boolean; maxAsins?: number; minGroupSales?: number },
): Promise<number> {
  const minGroupSales = options?.minGroupSales ?? 0;
  const best = new Map<string, { tier: number; group: number }>();
  for (const row of rows) {
    const tier = xrayQueueTier(row);
    if (tier == null) continue;
    const group = Math.round(row.metrics?.monthlySales ?? 0);
    if (group < minGroupSales) continue;
    const prev = best.get(row.hit.asin);
    if (!prev || tier < prev.tier || (tier === prev.tier && group > prev.group)) best.set(row.hit.asin, { tier, group });
  }
  if (!best.size) return 0;
  let entries = Array.from(best, ([asin, v]) => ({ asin, ...v }));
  if (options?.maxAsins && entries.length > options.maxAsins) {
    entries.sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : b.group - a.group));
    entries = entries.slice(0, options.maxAsins);
  }
  const sql = await getDatabaseClient();
  const requestSeenAt = options?.fromRequest ? new Date() : null;
  const records = entries.map((v) => ({
    asin: v.asin,
    tier: v.tier,
    group_sales: v.group,
    request_seen_at: requestSeenAt,
  }));
  await sql`
    INSERT INTO niche_asin_child_sales ${sql(records)}
    ON CONFLICT (asin) DO UPDATE SET
      tier = LEAST(niche_asin_child_sales.tier, EXCLUDED.tier),
      group_sales = EXCLUDED.group_sales,
      last_seen_at = NOW(),
      request_seen_at = COALESCE(EXCLUDED.request_seen_at, niche_asin_child_sales.request_seen_at),
      status = CASE
        WHEN niche_asin_child_sales.status = 'done'
          AND niche_asin_child_sales.checked_at < NOW() - make_interval(days => ${CHILD_SALES_REUSE_DAYS}) THEN 'queued'
        WHEN niche_asin_child_sales.status = 'skipped' THEN 'queued'
        WHEN niche_asin_child_sales.status IN ('no_child', 'failed')
          AND niche_asin_child_sales.checked_at < NOW() - make_interval(days => ${NO_CHILD_RECHECK_DAYS}) THEN 'queued'
        ELSE niche_asin_child_sales.status END,
      attempts = CASE WHEN niche_asin_child_sales.status IN ('queued', 'running') THEN niche_asin_child_sales.attempts ELSE 0 END,
      queued_at = CASE WHEN niche_asin_child_sales.status IN ('queued', 'running') THEN niche_asin_child_sales.queued_at ELSE NOW() END
  `;
  return records.length;
}

/**
 * Nhận tối đa `limit` ASIN đầu hàng. Ưu tiên ASIN từ Yêu cầu quét (`request_seen_at`), rồi lần quét mới nhất
 * (`last_seen_at`), trong cùng nhóm: tier nhỏ trước, số cả nhóm cao trước.
 * Khi `requestOnly = true` (dùng tài khoản Xray riêng cho Yêu cầu quét): chỉ lấy ASIN có `request_seen_at`.
 */
export async function claimChildBatch(limit: number, options?: { requestOnly?: boolean }): Promise<ChildQueueRow[]> {
  const sql = await getDatabaseClient();
  const requestFilter = options?.requestOnly ? sql`AND request_seen_at IS NOT NULL` : sql``;
  return sql<ChildQueueRow[]>`
    UPDATE niche_asin_child_sales SET status = 'running', attempts = attempts + 1
    WHERE asin IN (
      SELECT asin FROM niche_asin_child_sales WHERE status = 'queued' ${requestFilter}
      ORDER BY request_seen_at DESC NULLS LAST, last_seen_at DESC, tier, group_sales DESC LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING asin, attempts
  `;
}

/** Trả lô về hàng chờ (Xray quá tải / hết lượt / phiên hết hạn — không phải lỗi của ASIN). */
export async function releaseChildBatch(rows: ChildQueueRow[]) {
  if (!rows.length) return;
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_asin_child_sales SET status = 'queued', attempts = GREATEST(attempts - 1, 0)
    WHERE asin IN ${sql(rows.map((r) => r.asin))}
  `;
}

/** Lỗi cả lô (H10 trả lạ / quá giờ): mỗi ASIN tính 1 lần thử, quá MAX_ATTEMPTS thì bỏ. */
export async function failChildBatch(rows: ChildQueueRow[], message: string) {
  if (!rows.length) return;
  const sql = await getDatabaseClient();
  await sql`
    UPDATE niche_asin_child_sales
    SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'failed' ELSE 'queued' END,
        note = ${message.slice(0, 300)},
        checked_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN NOW() ELSE checked_at END
    WHERE asin IN ${sql(rows.map((r) => r.asin))}
  `;
}

/** Ghi kết quả Xray của lô rồi áp số con vào lượt mới nhất của mọi keyword có ASIN đó. */
export async function saveChildResults(rows: ChildQueueRow[], found: Map<string, XrayAsinSales>): Promise<{ done: number; noChild: number; runs: number }> {
  const sql = await getDatabaseClient();
  const done: string[] = [];
  let noChild = 0;
  for (const row of rows) {
    const x = found.get(row.asin);
    // ASIN 1 biến thể: Xray có thể chỉ có số chung — cũng là số riêng của ASIN (parseXray đã xử lý)
    if (x?.sales == null) {
      noChild += 1;
      await sql`
        UPDATE niche_asin_child_sales SET status = 'no_child', checked_at = NOW(),
          parent_sales = ${x?.parentSales ?? null}, variations = ${x?.variations ?? null},
          note = ${x ? "Xray không có số con" : "Xray không có số liệu"}
        WHERE asin = ${row.asin}
      `;
      continue;
    }
    const history = x.childHistory ?? null;
    await sql`
      UPDATE niche_asin_child_sales SET status = 'done', checked_at = NOW(), note = NULL,
        child_sales = ${Math.round(x.sales)}, parent_sales = ${x.parentSales ?? null}, parent_asin = ${x.parentAsin ?? null},
        variations = ${x.variations ?? null}, child_growth = ${growthFromHistory(history)},
        child_history = ${history == null ? null : sql.json(JSON.parse(JSON.stringify(history)))}
      WHERE asin = ${row.asin}
    `;
    done.push(row.asin);
  }
  const runs = done.length ? await applyToLatestRuns(done) : 0;
  return { done: done.length, noChild, runs };
}

/**
 * Áp số con vào lượt xong mới nhất của mọi keyword có các ASIN này, rồi tính lại tóm tắt ngách của lượt đó.
 * Chỉ thay dòng còn đang là số cả nhóm / số tối thiểu (dòng đã có số riêng thì để nguyên).
 */
export async function applyToLatestRuns(asins: string[]): Promise<number> {
  if (!asins.length) return 0;
  const sql = await getDatabaseClient();
  const recs = await sql<ChildRecord[]>`
    SELECT asin, status, child_sales, parent_sales, parent_asin, variations, child_growth, checked_at
    FROM niche_asin_child_sales WHERE asin IN ${sql(asins)} AND status = 'done' AND child_sales IS NOT NULL
  `;
  const byAsin = new Map(recs.map((r) => [r.asin, r]));
  if (!byAsin.size) return 0;
  const items = await sql<{ run_id: string; asin: string; data: NicheResearchRow }[]>`
    WITH latest AS (
      SELECT DISTINCT ON (r.team_id, lower(r.seed_keyword)) r.id
      FROM niche_research_runs r
      WHERE r.status = 'completed' AND (r.team_id, lower(r.seed_keyword)) IN (
        SELECT r2.team_id, lower(r2.seed_keyword) FROM niche_research_items i2
        JOIN niche_research_runs r2 ON r2.id = i2.run_id
        WHERE i2.asin IN ${sql(Array.from(byAsin.keys()))}
      )
      ORDER BY r.team_id, lower(r.seed_keyword), r.finished_at DESC NULLS LAST
    )
    SELECT i.run_id, i.asin, i.data FROM niche_research_items i
    WHERE i.run_id IN (SELECT id FROM latest) AND i.asin IN ${sql(Array.from(byAsin.keys()))}
  `;
  const touched = new Set<string>();
  for (const item of items) {
    const rec = byAsin.get(item.asin);
    // Cả dòng lạc đề cũng áp (không tính vào ngách nhưng xem vẫn đúng số); dòng đã có số riêng thì để nguyên
    const basis = salesBasis(item.data);
    if (!rec || (basis !== "parent_only" && basis !== "under_100" && basis !== "floor")) continue;
    const row = applyChildMetrics(item.data, rec);
    await sql`
      UPDATE niche_research_items SET data = ${sql.json(JSON.parse(JSON.stringify(row)))}, monthly_sales = ${rec.child_sales}
      WHERE run_id = ${item.run_id} AND asin = ${item.asin}
    `;
    touched.add(item.run_id);
  }
  for (const runId of touched) await resummarizeRun(runId);
  return touched.size;
}

async function resummarizeRun(runId: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`;
  const summary = summarizeRun(rows.map((r) => r.data));
  await sql`UPDATE niche_research_runs SET summary = ${sql.json(JSON.parse(JSON.stringify(summary)))} WHERE id = ${runId}`;
}

/** Tiến độ hàng chờ số riêng (màn Quản lý quét / API trạng thái). */
export async function childSalesStatus() {
  const sql = await getDatabaseClient();
  const [counts, recent] = await Promise.all([
    sql<{ status: ChildSalesStatus; tier: number; n: number }[]>`
      SELECT status, tier, COUNT(*)::int AS n FROM niche_asin_child_sales GROUP BY status, tier
    `,
    sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM niche_asin_child_sales WHERE checked_at > NOW() - INTERVAL '24 hours'`,
  ]);
  const by = (status: ChildSalesStatus, tier?: number) =>
    counts.filter((c) => c.status === status && (tier == null || c.tier === tier)).reduce((s, c) => s + c.n, 0);
  return {
    queued: by("queued") + by("running"),
    queuedTier1: by("queued", 1) + by("running", 1),
    done: by("done"),
    noChild: by("no_child"),
    failed: by("failed"),
    skipped: by("skipped"),
    checkedLast24h: recent[0]?.n ?? 0,
    winnerThreshold: WINNER_SALES,
  };
}

/**
 * Bấm ↻ (crawl lại một ASIN): tra Xray ngay cho riêng ASIN này (1 lượt) và lưu vào bộ nhớ số con.
 * Trả về bản ghi đã lưu; Xray hết lượt / lỗi → ném lỗi (nơi gọi báo cảnh báo, giữ "Chờ tra").
 */
export async function lookupChildSalesNow(asin: string, tier: 1 | 2, groupSales: number): Promise<ChildRecord | null> {
  const { getHelium10Config, buildHelium10CookieHeader, parseHelium10Cookies } = await import("../helium10-service");
  const { getXraySales } = await import("../helium10-xray-cache");
  const config = await getHelium10Config();
  const cookie = buildHelium10CookieHeader(parseHelium10Cookies(config.cookies));
  if (!cookie) throw new Error("Server chưa có cookie Helium 10");
  // Người dùng ấn Xray lẻ từng ASIN: luôn gọi Xray tra mới, không lấy từ cache
  const found = await getXraySales([asin], cookie, { maxAgeDays: 0 });
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO niche_asin_child_sales (asin, tier, group_sales, status, attempts)
    VALUES (${asin}, ${tier}, ${Math.round(groupSales)}, 'running', 1)
    ON CONFLICT (asin) DO UPDATE SET status = 'running', last_seen_at = NOW()
  `;
  await saveChildResults([{ asin, attempts: 1 }], found);
  const [rec] = await sql<ChildRecord[]>`
    SELECT asin, status, child_sales, parent_sales, parent_asin, variations, child_growth, checked_at
    FROM niche_asin_child_sales WHERE asin = ${asin}
  `;
  return rec ?? null;
}

/**
 * Tra Xray ngay lập tức theo lô (tối đa 50 ASIN ≈ 1 request ~5 giây) khi hoàn tất Yêu cầu quét / Quét Store,
 * để kết quả hiển thị ngay số riêng từng con mà không phải chờ worker chạy ngầm.
 * Lỗi / thiếu cookie → không làm hỏng lượt (vẫn rơi về hàng chờ enqueueChildSales).
 */
export async function lookupBatchChildSalesNow(
  rows: NicheResearchRow[],
  options: { maxAsins?: number } = {},
): Promise<{ checked: number; applied: number }> {
  const maxAsins = options.maxAsins ?? 50;
  const candidates = new Map<string, { tier: 1 | 2; group: number }>();
  for (const row of rows) {
    const tier = xrayQueueTier(row);
    if (tier == null) continue;
    const group = Math.round(row.metrics?.monthlySales ?? 0);
    const prev = candidates.get(row.hit.asin);
    if (!prev || tier < prev.tier || (tier === prev.tier && group > prev.group)) {
      candidates.set(row.hit.asin, { tier, group });
    }
  }
  if (!candidates.size) return { checked: 0, applied: 0 };

  const selected = Array.from(candidates, ([asin, v]) => ({ asin, ...v }))
    .sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : b.group - a.group))
    .slice(0, maxAsins);

  const { getHelium10Config, buildHelium10CookieHeader, parseHelium10Cookies } = await import("../helium10-service");
  const { getXraySales } = await import("../helium10-xray-cache");
  const config = await getHelium10Config();
  const cookie = buildHelium10CookieHeader(parseHelium10Cookies(config.cookies));
  if (!cookie) return { checked: 0, applied: 0 };

  const found = await getXraySales(
    selected.map((s) => s.asin),
    cookie,
    { maxAgeDays: CHILD_SALES_REUSE_DAYS },
  );
  if (!found.size) return { checked: selected.length, applied: 0 };

  const sql = await getDatabaseClient();
  const now = new Date();
  const appliedByAsin = new Map<string, ChildRecord>();

  for (const s of selected) {
    const x = found.get(s.asin);
    if (!x) continue;
    const history = x.childHistory ?? null;
    const growth = growthFromHistory(history);
    const status: ChildSalesStatus = x.sales == null ? "no_child" : "done";
    const childSales = x.sales == null ? null : Math.round(x.sales);
    await sql`
      INSERT INTO niche_asin_child_sales (
        asin, tier, group_sales, status, attempts, child_sales, parent_sales, parent_asin, variations, child_growth, child_history, checked_at, request_seen_at
      )
      VALUES (
        ${s.asin}, ${s.tier}, ${s.group}, ${status}, 1, ${childSales}, ${x.parentSales ?? null}, ${x.parentAsin ?? null},
        ${x.variations ?? null}, ${growth}, ${history == null ? null : sql.json(JSON.parse(JSON.stringify(history)))}, ${now}, ${now}
      )
      ON CONFLICT (asin) DO UPDATE SET
        tier = LEAST(niche_asin_child_sales.tier, EXCLUDED.tier),
        group_sales = EXCLUDED.group_sales,
        status = EXCLUDED.status,
        checked_at = EXCLUDED.checked_at,
        last_seen_at = NOW(),
        request_seen_at = EXCLUDED.request_seen_at,
        note = NULL,
        child_sales = EXCLUDED.child_sales,
        parent_sales = EXCLUDED.parent_sales,
        parent_asin = EXCLUDED.parent_asin,
        variations = EXCLUDED.variations,
        child_growth = EXCLUDED.child_growth,
        child_history = EXCLUDED.child_history
    `;
    if (status === "done" && childSales != null) {
      appliedByAsin.set(s.asin, {
        asin: s.asin,
        status,
        child_sales: childSales,
        parent_sales: x.parentSales ?? null,
        parent_asin: x.parentAsin ?? null,
        variations: x.variations ?? null,
        child_growth: growth,
        checked_at: now,
      });
    }
  }

  let applied = 0;
  for (let i = 0; i < rows.length; i++) {
    const rec = appliedByAsin.get(rows[i].hit.asin);
    if (!rec || !canApplyChildSales(rows[i])) continue;
    rows[i] = applyChildMetrics(rows[i], rec);
    applied += 1;
  }
  return { checked: selected.length, applied };
}
