// Đọc báo cáo R&D theo store (bảng rnd_store_reports; ghi bằng scripts/rnd-store.sh publish), quyết định Làm / Bỏ của team (rnd_pair_history)
// và giá vốn, phí FBA team điền cho phôi mới (rnd_phoi_costs).
import "server-only";

import { getDatabaseClient } from "../../db";
import { reportKeywords, type AppReport } from "./app-report";
import { canDecide, samePair, type ChoiceInput, type IdeaChoice } from "./choice";
import { choicesOf, loadDecisions, saveDecision } from "./history";
import { fillable, phoiKey, type FillInput, type PhoiFill } from "./phoi-fill";

export interface ReportStore { id: string; name: string; createdAt: string }

/** Store đã có báo cáo, mới nhất trước. */
export async function listReportStores(): Promise<ReportStore[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; name: string; created_at: Date }[]>`
    SELECT s.id, s.name, max(r.created_at) AS created_at
    FROM rnd_store_reports r JOIN stores s ON s.id = r.store_id
    WHERE s.status = 'active' GROUP BY s.id, s.name ORDER BY max(r.created_at) DESC`;
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString() }));
}

export async function latestReport(storeId: string): Promise<AppReport | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ data: AppReport }[]>`
    SELECT data FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1`;
  return row?.data ?? null;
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
