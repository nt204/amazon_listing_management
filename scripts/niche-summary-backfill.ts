// Tính lại summary (có thêm phần "byAge" = listing ≤ 3 / 6 / 12 tháng, xem lib/niche-research/aggregate.ts) cho lượt quét xong
// mới nhất + lượt ngay trước của mỗi ngách theo dõi — màn Tổng quan và xu hướng dùng hai lượt này.
// Chỉ đọc/ghi bảng niche_research_runs / niche_research_items (nhỏ), từng lượt một, có nghỉ giữa các lô.
//
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/niche-summary-backfill.ts \
//        [--apply] [--all] [--limit=N] [--xray]
//   (không --apply = chạy thử, chỉ đếm)   --all = tính lại cả lượt đã có byAge
//   --xray  đưa lại vào hàng chờ Xray ASIN của lượt mới nhất nay đủ điều kiện (tuổi listing ước tính từ mã ASIN —
//           lib/niche-research/asin-age.ts; trước đó ASIN thiếu ngày bị 'skipped')
//
// Cập nhật bảng tiền tố ASIN → ngày lên kệ (asin-age.ts), chạy trên DB production ban đêm:
//   SELECT left(asin,4), count(*), to_char(to_timestamp(percentile_cont(0.5) WITHIN GROUP (ORDER BY listed)), 'YYYY-MM-DD')
//   FROM (SELECT asin, extract(epoch FROM fetched_at - make_interval(days => (data->>'available_days')::int)) listed
//         FROM sellersprite_asin_cache WHERE kind = 'metrics' AND data->>'available_days' IS NOT NULL
//           AND asin ~ '^B0[0-9A-Z]{8}$') x
//   GROUP BY 1 HAVING count(*) >= 20 ORDER BY 1;
import postgres from "postgres";
import { summarizeRun } from "../lib/niche-research/aggregate";
import type { NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const APPLY = !!arg("apply");
const ALL = !!arg("all");
const LIMIT = Number(arg("limit")) || Infinity;
const XRAY = !!arg("xray");

const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
if (!url) throw new Error("Thiếu DATABASE_URL");
const sql = postgres(url, { max: 2, onnotice: () => undefined });

async function main() {
  await sql`SET statement_timeout = '30s'`;
  const runs = await sql<Array<{ id: string }>>`
    SELECT id FROM (
      SELECT id, summary, row_number() OVER (PARTITION BY watch_item_id ORDER BY created_at DESC) AS n
      FROM niche_research_runs
      WHERE status = 'completed' AND watch_item_id IS NOT NULL
    ) r
    WHERE n <= 2 AND (${ALL} OR summary IS NULL OR NOT (summary ? 'byAge') OR NOT (summary ? 'ownUnits'))
  `;
  if (XRAY) await requeueXray();
  const todo = runs.slice(0, LIMIT);
  console.log(`${runs.length} lượt cần tính lại${APPLY ? "" : " (chạy thử — thêm --apply để ghi)"}`);
  if (!APPLY) return;
  let done = 0;
  for (const { id } of todo) {
    const items = await sql<Array<{ data: NicheResearchRow }>>`SELECT data FROM niche_research_items WHERE run_id = ${id}`;
    const summary = summarizeRun(items.map((r) => r.data));
    await sql`UPDATE niche_research_runs SET summary = ${sql.json(JSON.parse(JSON.stringify(summary)))} WHERE id = ${id}`;
    done += 1;
    if (done % 100 === 0) {
      console.log(`${done}/${todo.length}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.log(`Xong ${done} lượt`);
}

/** Lượt mới nhất mỗi ngách → enqueueChildSales (cùng đường với lúc máy quét lưu lượt). */
async function requeueXray() {
  const { enqueueChildSales } = await import("../lib/niche-research/child-sales");
  const latest = await sql<Array<{ id: string }>>`
    SELECT DISTINCT ON (watch_item_id) id FROM niche_research_runs
    WHERE status = 'completed' AND watch_item_id IS NOT NULL
    ORDER BY watch_item_id, created_at DESC
  `;
  const [before] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM niche_asin_child_sales WHERE status = 'queued'`;
  if (!APPLY) {
    console.log(`Xray: ${latest.length} lượt sẽ được xét lại (đang chờ ${before.n})`);
    return;
  }
  for (const { id } of latest) {
    const items = await sql<Array<{ data: NicheResearchRow }>>`SELECT data FROM niche_research_items WHERE run_id = ${id}`;
    await enqueueChildSales(items.map((r) => r.data).filter((r) => !r.offTopic));
  }
  const [after] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM niche_asin_child_sales WHERE status = 'queued'`;
  console.log(`Xray: hàng chờ ${before.n} → ${after.n}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => sql.end().then(() => process.exit()));
