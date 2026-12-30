// Lọc lại chủ đề trên dữ liệu ĐANG CÓ (không quét Amazon, không tra SellerSprite): ASIN bị chấm "lạc đề" mà tiêu đề có nhắc
// chủ đề thì cho AI xét lại (relevance.ts recheckOffTopic), con bị loại oan thì hiện lại trong ngách.
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-relevance-recheck.ts --like='% ceramic mug' [--apply]
// Bản trước khi sửa lưu ở niche_relevance_recheck_backup. ASIN người dùng bấm X "Lạc đề" không bị đụng tới.
import { getDatabaseClient } from "../lib/db";
import { summarizeRun } from "../lib/niche-research/aggregate";
import { recheckOffTopic, RELEVANCE_VERSION } from "../lib/niche-research/relevance";
import type { NicheResearchRow } from "../lib/niche-research/types";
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
  let off = 0, back = 0, failed = 0;
  await runWithConcurrency(runs, 6, async (run) => {
    const items = await sql<{ asin: string; data: NicheResearchRow }[]>`
      SELECT asin, data - 'keywords' AS data FROM niche_research_items
      WHERE run_id = ${run.id} AND data->>'offTopic' = 'true' AND COALESCE(data->>'offTopicByUser', '') <> 'true'
    `;
    if (!items.length) return;
    off += items.length;
    const titleOf = new Map(items.map((i) => [i.asin, i.data.metrics?.title || i.data.hit.title]));
    const rescued = await recheckOffTopic(run.keyword, items.map((i) => ({ asin: i.asin, title: titleOf.get(i.asin)! })), {
      onProgress: (m) => { if (/lỗi/.test(m)) { failed += 1; console.log(`${run.keyword}: ${m}`); } },
    });
    if (!rescued.length) return;
    back += rescued.length;
    for (const asin of rescued) console.log(`+ ${run.keyword} | ${asin} | ${titleOf.get(asin)!.slice(0, 90)}`);
    if (!APPLY) return;
    await sql.begin(async (tx) => {
      await tx`INSERT INTO niche_relevance_recheck_backup (run_id, asin, data_before)
        SELECT run_id, asin, data FROM niche_research_items WHERE run_id = ${run.id} AND asin = ANY(${rescued}) ON CONFLICT DO NOTHING`;
      await tx`UPDATE niche_research_items
        SET data = data || jsonb_build_object('offTopic', false, 'relevance', 'exact', 'relevanceVersion', ${RELEVANCE_VERSION}::int)
        WHERE run_id = ${run.id} AND asin = ANY(${rescued})`;
      const all = (await tx<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${run.id}`).map((r) => r.data);
      await tx`UPDATE niche_research_runs SET asin_count = ${all.filter((r) => !r.offTopic).length},
        summary = ${tx.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${run.id}`;
    });
  });
  console.log(`${APPLY ? "ĐÃ GHI" : "Chạy thử"}: ${runs.length} ngách, ${off} ASIN lạc đề, đưa lại ${back}, lỗi AI ${failed}.`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
