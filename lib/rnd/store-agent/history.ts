// Lịch sử các cặp phôi × ngách đã xét của từng store (bảng rnd_pair_history): không đưa lại cặp đã bỏ, chỉ ra cặp mới xuất hiện.
import type { Sql } from "postgres";
import type { AppReport } from "./app-report";
import type { ChoiceInput, IdeaChoice } from "./choice";
import { nicheKey, type ScanItem } from "./scan";

export type PairStatus = "new" | "proposed" | "approved" | "rejected" | "done";
export interface PairMetrics { crowd: number; item: number; gift: number }
export interface HistoryRow {
  phoi: string; niche_key: string; status: PairStatus; reason: string | null;
  reviewed_metrics: PairMetrics | null; first_seen_at: Date; reviewed_at: Date | null;
  /** Người bấm trên app, không phải máy hay AI. Trạng thái "new" mà do người bấm = team mở lại cặp AI đã bỏ. */
  by_team: boolean;
}
export const RECHECK_DAYS = 90;
export const pairId = (phoi: string, key: string) => `${phoi.trim().toLowerCase()}|${key}`;
export const metricsOf = (i: PairMetrics): PairMetrics => ({ crowd: i.crowd, item: i.item, gift: i.gift });

/** Cặp này có cần người xét ở lần quét này không, và vì sao. null = không đưa ra. */
export function reviewNeed(row: HistoryRow | undefined, now: PairMetrics, at: Date): "mới" | "chưa xét" | "bỏ đã lâu" | "số đã đổi" | "team mở lại" | null {
  if (!row) return "mới";
  if (row.status === "new") return row.by_team ? "team mở lại" : "chưa xét";
  if (row.status !== "rejected") return null;
  if (row.reviewed_at && at.getTime() - row.reviewed_at.getTime() > RECHECK_DAYS * 864e5) return "bỏ đã lâu";
  const old = row.reviewed_metrics;
  // Tăng gấp đôi, và không phải từ số lẻ tẻ
  const doubled = (was: number, is: number, floor: number) => is >= floor && is >= was * 2;
  return old && (doubled(old.item, now.item, 1000) || doubled(old.gift, now.gift, 5000)) ? "số đã đổi" : null;
}

/** Lý do bỏ ý "thêm mẫu" ghi vào đúng dòng của cặp đang bán, chữ đầu này để phân biệt với lần bỏ từ khi cặp còn là ý mới. */
export const DESIGN_REASON = "Thêm mẫu: ";
/** Cặp đang win đã xét thêm mẫu trong RECHECK_DAYS ngày gần đây: AI đã bỏ, hoặc team đã bấm. */
export function designClosed(row: HistoryRow | undefined, now: Date): boolean {
  if (!row || !row.reviewed_at || (row.status !== "rejected" && row.status !== "approved")) return false;
  return (row.by_team || Boolean(row.reason?.startsWith(DESIGN_REASON))) && now.getTime() - row.reviewed_at.getTime() <= RECHECK_DAYS * 864e5;
}

/** "italy, hawaii" và "city (Chicago, Boston…)" là nhiều ngách ghi chung một dòng. */
export const splitNiches = (text: string) => text.split(/[,()…]/).map((s) => s.trim()).filter(Boolean);

export async function loadHistory(db: Sql, storeId: string): Promise<Map<string, HistoryRow>> {
  const rows = await db<HistoryRow[]>`
    SELECT phoi, niche_key, status, reason, reviewed_metrics, first_seen_at, reviewed_at, reviewed_by IS NOT NULL AS by_team FROM rnd_pair_history WHERE store_id = ${storeId}`;
  return new Map(rows.map((r) => [pairId(r.phoi, r.niche_key), r]));
}

const unique = <T extends { phoi: string; niche_key: string }>(rows: T[]) => Array.from(new Map(rows.map((r) => [pairId(r.phoi, r.niche_key), r])).values());

/** Ghi mọi cặp vừa quét; trạng thái đã xét giữ nguyên. Cặp bỏ từ trước mà chưa có số thì lấy số lần này làm mốc so sánh. */
export async function saveScan(db: Sql, storeId: string, items: ScanItem[]) {
  const rows = unique(items.map((i) => ({ phoi: i.phoi, niche_key: nicheKey(i.niche), niche: i.niche, kind: i.kind, metrics: metricsOf(i) })));
  await db`
    INSERT INTO rnd_pair_history (store_id, phoi, niche_key, niche, kind, metrics)
    SELECT ${storeId}, x.phoi, x.niche_key, x.niche, x.kind, x.metrics
    FROM jsonb_to_recordset(${db.json(rows as never)}) AS x(phoi text, niche_key text, niche text, kind text, metrics jsonb)
    ON CONFLICT (store_id, phoi, niche_key) DO UPDATE SET niche = EXCLUDED.niche, kind = EXCLUDED.kind, metrics = EXCLUDED.metrics, last_seen_at = NOW(),
      reviewed_metrics = CASE WHEN rnd_pair_history.status = 'new' THEN NULL ELSE COALESCE(rnd_pair_history.reviewed_metrics, EXCLUDED.metrics) END`;
}

/** overwrite = false: chỉ điền cho cặp chưa xét (nhập từ báo cáo cũ), không đè lên quyết định đã có. "newer": chỉ đè khi quyết định mới hơn.
 * Máy và AI không bao giờ đè lên Làm / Bỏ của team; cặp team mở lại thì chỉ lần xét mới (overwrite = true) được ghi. */
export async function markPairs(db: Sql, storeId: string, marks: Array<{ phoi: string; niche: string; status: PairStatus; reason?: string | null; at?: string }>, overwrite: boolean | "newer"): Promise<number> {
  const rows = unique(marks.map((m) => ({
    phoi: m.phoi.trim().toLowerCase(), niche_key: nicheKey(m.niche), niche: m.niche.trim().toLowerCase(), status: m.status, reason: m.reason ?? null, at: m.at ?? new Date().toISOString(),
  })));
  if (!rows.length) return 0;
  const done = await db`
    INSERT INTO rnd_pair_history (store_id, phoi, niche_key, niche, status, reason, reviewed_at)
    SELECT ${storeId}, x.phoi, x.niche_key, x.niche, x.status, x.reason, x.at
    FROM jsonb_to_recordset(${db.json(rows as never)}) AS x(phoi text, niche_key text, niche text, status text, reason text, at timestamptz)
    ON CONFLICT (store_id, phoi, niche_key) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason, reviewed_at = EXCLUDED.reviewed_at,
      reviewed_metrics = rnd_pair_history.metrics, reviewed_by = NULL, reviewed_by_name = NULL
    WHERE (${overwrite === true} AND (rnd_pair_history.reviewed_by IS NULL OR rnd_pair_history.status NOT IN ('approved', 'rejected')))
      OR (rnd_pair_history.reviewed_by IS NULL AND (rnd_pair_history.status = 'new'
        OR (${overwrite === "newer"} AND (rnd_pair_history.reviewed_at IS NULL OR rnd_pair_history.reviewed_at < EXCLUDED.reviewed_at))))`;
  return done.count;
}

export interface DecisionRow { phoi: string; niche_key: string; niche: string; status: "approved" | "rejected" | "proposed"; reason: string | null; reviewed_by_name: string | null; reviewed_at: Date }

/** Quyết định do người bấm trên app, mới nhất trước. "proposed" = đã rút lại. */
export async function loadDecisions(db: Sql, storeId: string): Promise<DecisionRow[]> {
  return db<DecisionRow[]>`
    SELECT phoi, niche_key, niche, status, reason, reviewed_by_name, reviewed_at FROM rnd_pair_history
    WHERE store_id = ${storeId} AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND status IN ('approved', 'rejected', 'proposed')
    ORDER BY reviewed_at DESC LIMIT 2000`;
}

/** Gắn quyết định vào đúng ý trong báo cáo, theo tên ngách và phôi viết trong báo cáo. */
export function choicesOf(ideas: AppReport["ideas"], rows: DecisionRow[]): IdeaChoice[] {
  const by = new Map(rows.map((r) => [pairId(r.phoi, r.niche_key), r]));
  return ideas.flatMap((i) => {
    const r = by.get(pairId(i.phoi, nicheKey(i.niche)));
    // Team bấm Làm từ khi cặp còn là ý mới thì không tính cho ý thêm mẫu đưa ra sau đó
    const old = r && i.direction === "them_mau" && i.tipAt && r.reviewed_at.toISOString() < i.tipAt;
    return r && !old && r.status !== "proposed" ? [{ niche: i.niche, phoi: i.phoi, status: r.status, reason: r.reason, by: r.reviewed_by_name, at: r.reviewed_at.toISOString() }] : [];
  });
}

export async function saveDecision(db: Sql, choice: ChoiceInput, actor: { userId: string; displayName: string }) {
  await db`
    INSERT INTO rnd_pair_history (store_id, phoi, niche_key, niche, status, reason, reviewed_by, reviewed_by_name, reviewed_at)
    VALUES (${choice.storeId}, ${choice.phoi.trim().toLowerCase()}, ${nicheKey(choice.niche)}, ${choice.niche.trim().toLowerCase()},
      ${choice.status ?? "proposed"}, ${choice.reason}, ${actor.userId}, ${actor.displayName}, NOW())
    ON CONFLICT (store_id, phoi, niche_key) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason,
      reviewed_by = EXCLUDED.reviewed_by, reviewed_by_name = EXCLUDED.reviewed_by_name, reviewed_at = EXCLUDED.reviewed_at, reviewed_metrics = rnd_pair_history.metrics`;
}

/** Team thấy AI bỏ oan: trả cặp về chưa xét, ghi tên người mở. Lần quét sau đưa lại và bắt AI mở trang 1. false = cặp không còn là "AI đã bỏ". */
export async function reopenPair(db: Sql, storeId: string, pair: { phoi: string; niche: string }, actor: { userId: string; displayName: string }): Promise<boolean> {
  const done = await db`
    UPDATE rnd_pair_history SET status = 'new', reviewed_by = ${actor.userId}, reviewed_by_name = ${actor.displayName}, reviewed_at = NOW(), reviewed_metrics = NULL
    WHERE store_id = ${storeId} AND phoi = ${pair.phoi.trim().toLowerCase()} AND niche_key = ${nicheKey(pair.niche)} AND status = 'rejected' AND reviewed_by IS NULL`;
  return done.count > 0;
}
