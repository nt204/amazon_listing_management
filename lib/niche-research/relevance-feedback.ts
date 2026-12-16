// Người dùng bấm X "Lạc đề" trên thẻ ASIN (bảng niche_relevance_feedback, migration 241).
// - Ghi đè AI: ASIN đã bị người dùng loại thì các lượt sau cùng keyword vẫn loại (getUserRelevance → KnownRelevance user).
// - AI học theo: các ca đã loại đưa vào prompt kiểm tra chủ đề làm ví dụ (getRelevanceExamples → judgeRelevance).
// - Kho đã loại: liệt kê + hoàn tác.
import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { summarizeRun } from "./aggregate";
import { type KnownRelevance, RELEVANCE_VERSION, type RelevanceExample } from "./relevance";
import type { NicheResearchRow } from "./types";

export interface RelevanceFeedbackItem {
  asin: string;
  title: string;
  niche: string | null;
  image: string | null;
  createdBy: string;
  createdAt: string;
}

/** Ví dụ cùng keyword (đưa hết, tối đa) + ví dụ gần đây của keyword khác (để AI hiểu kiểu người dùng hay loại). */
const SAME_KEYWORD_EXAMPLES = 30;
const OTHER_KEYWORD_EXAMPLES = 15;

async function runKeyword(teamId: string, runId: string): Promise<string | null> {
  const sql = await getDatabaseClient();
  const [run] = await sql<{ seed_keyword: string }[]>`
    SELECT seed_keyword FROM niche_research_runs WHERE team_id = ${teamId} AND id = ${runId}
  `;
  return run?.seed_keyword ?? null;
}

/** Tính lại số ASIN + tóm tắt của lượt (thống kê ngách, bảng Thị trường) sau khi đổi cờ lạc đề. */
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

/** Loại ASIN khỏi keyword của lượt: lưu vào kho + gắn lạc đề trên dòng của lượt đó. Trả keyword. */
export async function markOffTopicByUser(teamId: string, runId: string, asin: string, actorId: string): Promise<string> {
  const keyword = await runKeyword(teamId, runId);
  if (!keyword) throw new ApiError("Không tìm thấy lượt quét.", 404);
  const sql = await getDatabaseClient();
  const [item] = await sql<{ data: NicheResearchRow; niche: string | null }[]>`
    SELECT data, niche FROM niche_research_items WHERE run_id = ${runId} AND asin = ${asin}
  `;
  if (!item) throw new ApiError("ASIN không có trong lượt này.", 404);
  const row = item.data;
  await sql`
    INSERT INTO niche_relevance_feedback (team_id, keyword, asin, run_id, title, niche, image, created_by)
    VALUES (${teamId}, ${keyword}, ${asin}, ${runId}, ${row.metrics?.title || row.hit.title || ""},
            ${row.classification?.niche ?? item.niche}, ${row.metrics?.image || row.hit.image || null}, ${actorId})
    ON CONFLICT (team_id, keyword, asin) DO UPDATE
      SET run_id = EXCLUDED.run_id, created_by = EXCLUDED.created_by, created_at = NOW()
  `;
  await sql`
    UPDATE niche_research_items
    SET data = data || '{"offTopic": true, "offTopicByUser": true, "relevance": "off"}'::jsonb
    WHERE run_id = ${runId} AND asin = ${asin}
  `;
  await refreshRunSummary(runId);
  return keyword;
}

/** Hoàn tác: bỏ khỏi kho, trả ASIN về ngách ở lượt đang xem (nếu lượt có ASIN đó). */
export async function undoOffTopicByUser(teamId: string, runId: string, asin: string): Promise<void> {
  const keyword = await runKeyword(teamId, runId);
  if (!keyword) throw new ApiError("Không tìm thấy lượt quét.", 404);
  const sql = await getDatabaseClient();
  await sql`DELETE FROM niche_relevance_feedback WHERE team_id = ${teamId} AND keyword = ${keyword} AND asin = ${asin}`;
  const updated = await sql`
    UPDATE niche_research_items
    -- Người dùng trả về = đúng chủ đề: ghi mức "exact" bản bộ luật hiện tại để lần quét sau dùng lại, không bị AI loại lại
    SET data = (data - 'offTopicByUser')
      || jsonb_build_object('offTopic', false, 'relevance', 'exact', 'relevanceVersion', ${RELEVANCE_VERSION}::int)
    WHERE run_id = ${runId} AND asin = ${asin}
    RETURNING asin
  `;
  if (updated.length) await refreshRunSummary(runId);
}

/** Kho đã loại của keyword (lượt đang xem), mới nhất trước. */
export async function listOffTopicByUser(teamId: string, runId: string): Promise<RelevanceFeedbackItem[]> {
  const keyword = await runKeyword(teamId, runId);
  if (!keyword) return [];
  const sql = await getDatabaseClient();
  const rows = await sql<{ asin: string; title: string; niche: string | null; image: string | null; created_by: string; created_at: Date }[]>`
    SELECT asin, title, niche, image, created_by, created_at FROM niche_relevance_feedback
    WHERE team_id = ${teamId} AND keyword = ${keyword}
    ORDER BY created_at DESC
  `;
  return rows.map((r) => ({
    asin: r.asin,
    title: r.title,
    niche: r.niche,
    image: r.image,
    createdBy: r.created_by,
    createdAt: r.created_at.toISOString(),
  }));
}

/** ASIN người dùng đã loại của keyword → ghi đè kết luận AI ở lượt quét sau (không cần tiêu đề khớp). */
export async function getUserRelevance(teamId: string, keyword: string): Promise<KnownRelevance> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ asin: string; title: string; niche: string | null }[]>`
    SELECT asin, title, niche FROM niche_relevance_feedback WHERE team_id = ${teamId} AND keyword = ${keyword}
  `;
  const known: KnownRelevance = {};
  for (const r of rows) known[r.asin] = { offTopic: true, title: r.title, niche: r.niche, user: true };
  return known;
}

/** Ví dụ người dùng đã loại để đưa vào prompt kiểm tra chủ đề. */
export async function getRelevanceExamples(teamId: string, keyword: string): Promise<RelevanceExample[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ keyword: string; title: string; niche: string | null }[]>`
    (SELECT keyword, title, niche FROM niche_relevance_feedback
     WHERE team_id = ${teamId} AND keyword = ${keyword} ORDER BY created_at DESC LIMIT ${SAME_KEYWORD_EXAMPLES})
    UNION ALL
    (SELECT keyword, title, niche FROM niche_relevance_feedback
     WHERE team_id = ${teamId} AND keyword <> ${keyword} ORDER BY created_at DESC LIMIT ${OTHER_KEYWORD_EXAMPLES})
  `;
  return rows.filter((r) => r.title).map((r) => ({ keyword: r.keyword, title: r.title, niche: r.niche, relevant: false }));
}
