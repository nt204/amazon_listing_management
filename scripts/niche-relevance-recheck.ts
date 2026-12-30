// Lọc lại chủ đề trên dữ liệu ĐANG CÓ (không quét Amazon, không tra SellerSprite): ASIN bị chấm "lạc đề" mà tiêu đề có nhắc
// chủ đề thì cho AI xét lại (relevance.ts recheckOffTopic), con bị loại oan thì hiện lại trong ngách.
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-relevance-recheck.ts --like='% ceramic mug' [--apply]
// ASIN chưa được chấm chủ đề (AI trả lời hỏng lúc quét) cũng được chấm bù.
// Bản trước khi sửa lưu ở niche_relevance_recheck_backup. ASIN người dùng bấm X "Lạc đề" không bị đụng tới.
import { getDatabaseClient } from "../lib/db";
import { summarizeRun } from "../lib/niche-research/aggregate";
import { judgeRelevance, recheckOffTopic, RELEVANCE_VERSION, type RelevanceLevel } from "../lib/niche-research/relevance";
import { rowTitle, type NicheResearchRow } from "../lib/niche-research/types";
import { runWithConcurrency } from "../lib/run-with-concurrency";

const APPLY = process.argv.includes("--apply");
const LIKE = process.argv.find((a) => a.startsWith("--like="))?.slice(7);

async function main() {
  if (!LIKE) throw new Error("Thiếu --like='% ceramic mug'");
  const sql = await getDatabaseClient();
  const runs = await sql<{ id: string; keyword: string }[]>`
    SELECT r.id, r.seed_keyword AS keyword FROM niche_watch_items w JOIN niche_research_runs r ON r.id = w.last_run_id
    WHERE r.status = 'completed' AND r.seed_keyword ILIKE ${LIKE} AND w.merged_into IS NULL ORDER BY r.seed_keyword
  `;
  if (APPLY) {
    await sql`CREATE TABLE IF NOT EXISTS niche_relevance_recheck_backup (
      run_id UUID NOT NULL, asin TEXT NOT NULL, data_before JSONB NOT NULL, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (run_id, asin))`;
  }
  let off = 0, back = 0, filled = 0, failed = 0;
  await runWithConcurrency(runs, 6, async (run) => {
    const items = await sql<{ asin: string; data: NicheResearchRow }[]>`
      SELECT asin, data - 'keywords' AS data FROM niche_research_items
      WHERE run_id = ${run.id} AND (data->>'offTopic' = 'true' OR data->>'relevance' IS NULL) AND COALESCE(data->>'offTopicByUser', '') <> 'true'
    `;
    if (!items.length) return;
    const unjudged = items.filter((i) => !i.data.relevance);
    const offItems = items.filter((i) => i.data.relevance);
    off += offItems.length;
    const titleOf = new Map(items.map((i) => [i.asin, rowTitle(i.data)]));
    const onProgress = (m: string) => { if (/lỗi|chưa chấm được/.test(m)) { failed += 1; console.log(`${run.keyword}: ${m}`); } };
    const rescued = await recheckOffTopic(run.keyword, offItems.map((i) => ({ asin: i.asin, title: titleOf.get(i.asin)! })), { onProgress });
    const levels = new Map<string, RelevanceLevel>(rescued.map((asin) => [asin, "exact"]));
    if (unjudged.length) {
      const judged = await judgeRelevance(run.keyword, unjudged.map((i) => ({
        asin: i.asin, title: titleOf.get(i.asin)!, niche: i.data.classification?.niche, sales: i.data.metrics?.monthlySales,
      })), { onProgress });
      for (const [asin, level] of judged) levels.set(asin, level);
      filled += judged.size;
      console.log(`${run.keyword}: chấm bù ${judged.size}/${unjudged.length}, lạc đề ${[...judged.values()].filter((l) => l === "off").length}`);
    }
    if (!levels.size) return;
    const asins = [...levels.keys()];
    back += rescued.length;
    for (const asin of rescued) console.log(`+ ${run.keyword} | ${asin} | ${titleOf.get(asin)!.slice(0, 90)}`);
    if (!APPLY) return;
    await sql.begin(async (tx) => {
      await tx`INSERT INTO niche_relevance_recheck_backup (run_id, asin, data_before)
        SELECT run_id, asin, data FROM niche_research_items WHERE run_id = ${run.id} AND asin = ANY(${asins}) ON CONFLICT DO NOTHING`;
      for (const level of new Set(levels.values())) {
        await tx`UPDATE niche_research_items
          SET data = data || jsonb_build_object('offTopic', ${level === "off"}::boolean, 'relevance', ${level}::text, 'relevanceVersion', ${RELEVANCE_VERSION}::int)
          WHERE run_id = ${run.id} AND asin = ANY(${asins.filter((a) => levels.get(a) === level)})`;
      }
      const all = (await tx<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${run.id}`).map((r) => r.data);
      await tx`UPDATE niche_research_runs SET asin_count = ${all.filter((r) => !r.offTopic).length},
        summary = ${tx.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${run.id}`;
    });
  });
  console.log(`${APPLY ? "ĐÃ GHI" : "Chạy thử"}: ${runs.length} ngách, ${off} ASIN lạc đề, đưa lại ${back}, chấm bù ${filled}, lỗi AI ${failed}.`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
