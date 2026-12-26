// Đọc báo cáo R&D theo store (bảng rnd_store_reports; ghi bằng scripts/rnd-store.sh publish) và quyết định Làm / Bỏ của team (rnd_pair_history).
import "server-only";

import { getDatabaseClient } from "../../db";
import type { AppReport } from "./app-report";
import { canDecide, samePair, type ChoiceInput, type IdeaChoice } from "./choice";
import { choicesOf, loadDecisions, saveDecision } from "./history";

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
