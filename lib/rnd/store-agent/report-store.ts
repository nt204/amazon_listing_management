// Đọc báo cáo R&D theo store (bảng rnd_store_reports; ghi bằng scripts/rnd-store.sh publish), quyết định Làm / Bỏ của team (rnd_pair_history)
// giá vốn, phí FBA team điền cho phôi mới (rnd_phoi_costs) và bản nháp chờ duyệt (rnd_store_drafts; ghi bằng lệnh nhap).
import "server-only";

import { getDatabaseClient } from "../../db";
import { reportKeywords, type AppReport } from "./app-report";
import { canDecide, samePair, type ChoiceInput, type IdeaChoice } from "./choice";
import { nicheKey } from "./scan";
import { choicesOf, pairId, loadDecisions, reopenPair, saveDecision } from "./history";
import type { DraftAction, DraftInfo, DraftNote, ReopenAction } from "./draft";
import { asTips, mergeReports } from "./merge";
import { withStock, type LiveStock } from "./stock-live";
import { fillable, phoiKey, type FillInput, type PhoiFill } from "./phoi-fill";

export interface ReportStore { id: string; name: string; createdAt: string }

/** Store đã có báo cáo hoặc bản nháp, mới nhất trước. */
export async function listReportStores(): Promise<ReportStore[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; name: string; created_at: Date }[]>`
    SELECT s.id, s.name, max(r.created_at) AS created_at
    FROM (SELECT store_id, created_at FROM rnd_store_reports UNION ALL SELECT store_id, created_at FROM rnd_store_drafts) r JOIN rnd_stores s ON s.id = r.store_id
    WHERE s.status = 'active' GROUP BY s.id, s.name ORDER BY max(r.created_at) DESC`;
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString() }));
}

export async function latestReport(storeId: string): Promise<AppReport | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ data: AppReport; stock: LiveStock | null }[]>`
    SELECT data, (SELECT k.data FROM rnd_store_stock k WHERE k.store_id = ${storeId}) AS stock
    FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1`;
  return row ? withStock(row.data, row.stock) : null;
}

/** Bản nháp chỉ chứa phần làm thêm; duyệt mới gộp vào bản đang dùng. */
export async function pendingDraft(storeId: string): Promise<(DraftInfo & { report: AppReport }) | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ data: AppReport; note: DraftNote; created_at: Date }[]>`SELECT data, note, created_at FROM rnd_store_drafts WHERE store_id = ${storeId}`;
  return row ? { at: row.created_at.toISOString(), note: row.note, report: row.data } : null;
}

/** Duyệt hoặc bỏ đúng bản nháp người dùng đang xem. false = bản đó không còn. */
export async function settleDraft(action: DraftAction, actor: { userId: string; displayName: string }): Promise<boolean> {
  const sql = await getDatabaseClient();
  return sql.begin(async (tx) => {
    // Cột lưu tới phần triệu giây, trình duyệt chỉ giữ tới phần nghìn
    const [draft] = await tx<{ data: AppReport }[]>`
      DELETE FROM rnd_store_drafts WHERE store_id = ${action.storeId} AND date_trunc('milliseconds', created_at) = ${action.at} RETURNING data`;
    if (!draft) return false;
    if (action.action === "approve") {
      // Bản nháp chỉ có danh sách cặp AI bỏ để soát, không có ý mới: không tạo thêm bản báo cáo giống hệt
      if (!draft.data.ideas.length) return true;
      const [live] = await tx<{ data: AppReport }[]>`SELECT data FROM rnd_store_reports WHERE store_id = ${action.storeId} ORDER BY created_at DESC LIMIT 1`;
      const extra = asTips(draft.data);
      const report = live ? mergeReports(live.data, extra).report : extra;
      await tx`INSERT INTO rnd_store_reports (store_id, data) VALUES (${action.storeId}, ${tx.json(report as never)})`;
    } else {
      for (const { niche, phoi } of draft.data.ideas) await saveDecision(tx as never, { storeId: action.storeId, niche, phoi, status: "rejected", reason: action.reason }, actor);
    }
    return true;
  });
}

/** Cho AI xét lại một cặp nó đã bỏ. Giữ nguyên created_at để người đang xem vẫn duyệt được bản này. false = bản nháp hoặc cặp đó không còn. */
export async function reopenDoubt(action: ReopenAction, actor: { userId: string; displayName: string }): Promise<boolean> {
  const sql = await getDatabaseClient();
  return sql.begin(async (tx) => {
    const [draft] = await tx<{ note: DraftNote }[]>`
      SELECT note FROM rnd_store_drafts WHERE store_id = ${action.storeId} AND date_trunc('milliseconds', created_at) = ${action.at} FOR UPDATE`;
    const hit = draft?.note.doubt?.find((d) => d.niche === action.niche && d.phoi === action.phoi);
    if (!hit) return false;
    if (hit.reopened) return true;
    if (!(await reopenPair(tx as never, action.storeId, hit, actor))) return false;
    const note: DraftNote = { ...draft.note, doubt: draft.note.doubt!.map((d) => (d === hit ? { ...d, reopened: true } : d)) };
    await tx`UPDATE rnd_store_drafts SET note = ${tx.json(note as never)} WHERE store_id = ${action.storeId}`;
    return true;
  });
}

export interface VolumeShot { at: string; width: number; height: number }

/** Từ khoá nào trong báo cáo đã có ảnh chụp biểu đồ Helium 10. */
export async function volumeShots(report: AppReport): Promise<Record<string, VolumeShot>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ keyword_norm: string; width: number; height: number; captured_at: Date }[]>`
    SELECT keyword_norm, width, height, captured_at FROM keyword_volume_shots
    WHERE marketplace = 'US' AND keyword_norm = ANY(${reportKeywords(report)})`;
  return Object.fromEntries(rows.map((r) => [r.keyword_norm, { at: r.captured_at.toISOString(), width: r.width, height: r.height }]));
}

export async function volumeShotImage(keyword: string): Promise<Buffer | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ image: Buffer }[]>`SELECT image FROM keyword_volume_shots WHERE marketplace = 'US' AND keyword_norm = ${keyword}`;
  return row?.image ?? null;
}

/** AI hoặc team xét từng cặp "Để sau", "Đã loại" ngày nào. Cặp không có trong lịch sử thì không có ngày. */
export async function reviewDates(storeId: string, report: AppReport): Promise<Record<string, string>> {
  const pairs = [...report.rejected, ...(report.later ?? [])];
  if (!pairs.length) return {};
  const sql = await getDatabaseClient();
  const rows = await sql<{ phoi: string; niche_key: string; reviewed_at: Date }[]>`
    SELECT phoi, niche_key, reviewed_at FROM rnd_pair_history
    WHERE store_id = ${storeId} AND reviewed_at IS NOT NULL AND status <> 'new' AND niche_key = ANY(${Array.from(new Set(pairs.map((p) => nicheKey(p.niche))))})`;
  const at = new Map(rows.map((r) => [pairId(r.phoi, r.niche_key), r.reviewed_at] as const));
  return Object.fromEntries(pairs.flatMap((p) => { const d = at.get(pairId(p.phoi, nicheKey(p.niche))); return d ? [[`${p.niche}|${p.phoi}`, d.toISOString()]] : []; }));
}

export async function reportChoices(storeId: string, report: AppReport): Promise<IdeaChoice[]> {
  return choicesOf(report.ideas, await loadDecisions(await getDatabaseClient(), storeId));
}

/** Lưu quyết định cho một ý trong báo cáo đang hiện; trả lại mọi quyết định của báo cáo. null = báo cáo không còn ý này. */
export async function chooseIdea(choice: ChoiceInput, actor: { userId: string; displayName: string }): Promise<IdeaChoice[] | null> {
  const report = await latestReport(choice.storeId);
  if (!report?.ideas.some((i) => samePair(i, choice) && canDecide(i))) return null;
  await saveDecision(await getDatabaseClient(), choice, actor);
  return reportChoices(choice.storeId, report);
}

export async function phoiFills(storeId: string): Promise<PhoiFill[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ phoi: string; base: number | null; fba: number | null; updated_by_name: string; updated_at: Date }[]>`
    SELECT phoi, base::float8 AS base, fba::float8 AS fba, updated_by_name, updated_at FROM rnd_phoi_costs WHERE store_id = ${storeId}`;
  return rows.map((r) => ({ phoi: r.phoi, base: r.base, fba: r.fba, by: r.updated_by_name, at: r.updated_at.toISOString() }));
}

/** Lưu số cho một phôi còn thiếu P/L trong báo cáo đang hiện; trả lại mọi số đã điền của store. null = báo cáo không còn phôi nào cần điền như vậy. */
export async function savePhoiFill(fill: FillInput, actor: { userId: string; displayName: string }): Promise<PhoiFill[] | null> {
  const report = await latestReport(fill.storeId);
  if (!report?.ideas.some((i) => phoiKey(i.phoi) === fill.phoi && fillable(i).length > 0)) return null;
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO rnd_phoi_costs (store_id, phoi, base, fba, updated_by, updated_by_name)
    VALUES (${fill.storeId}, ${fill.phoi}, ${fill.base}, ${fill.fba}, ${actor.userId}, ${actor.displayName})
    ON CONFLICT (store_id, phoi) DO UPDATE SET base = EXCLUDED.base, fba = EXCLUDED.fba,
      updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = NOW()`;
  return phoiFills(fill.storeId);
}
