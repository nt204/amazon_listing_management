// Chạy lại kiểm tra "ASIN có đúng chủ đề keyword không" cho các lượt nghiên cứu ngách cũ (xem lib/niche-research/relevance.ts).
// Chỉ gắn data.offTopic trên dòng niche_research_items (không xoá dòng), rồi tính lại summary + asin_count của lượt.
// Có sao lưu: dòng bị đổi chép sang niche_relevance_backup, summary/asin_count cũ sang niche_relevance_backup_runs.
// Hoàn tác:  npx tsx scripts/niche-relevance-backfill.ts --undo
//
//   NICHE_BACKFILL_DB=postgres://…  npx tsx --env-file=.env scripts/niche-relevance-backfill.ts [--apply] [--run=<id>] [--limit=N]
//        [--force] [--copy] [--undo]
//   (không --apply = chạy thử, chỉ in thống kê, không ghi gì)
//   --force  kiểm tra lại cả dòng đã có offTopic
//   --copy   ASIN lạc đề mà ngách riêng của nó có lượt "<ngách> ornament" mà chưa có ASIN đó → chép sang lượt đó
// Không dùng getDatabaseClient (tránh ensureSchema) — nối thẳng vào NICHE_BACKFILL_DB (vd qua ssh tunnel tới DB production).
import postgres from "postgres";
import { runWithConcurrency } from "../lib/run-with-concurrency";
import { summarizeRun } from "../lib/niche-research/aggregate";
import { judgeRelevance, nicheMatchesTheme } from "../lib/niche-research/relevance";
import type { NicheResearchRow } from "../lib/niche-research/types";

const arg = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? "1" : undefined);
const APPLY = !!arg("apply");
const FORCE = !!arg("force");
const COPY = !!arg("copy");
const UNDO = !!arg("undo");
const RECOMPUTE = !!arg("recompute");
const GUARD = !!arg("guard");
const ONLY_RUN = arg("run");
const LIMIT = Number(arg("limit")) || Infinity;

const url = process.env.NICHE_BACKFILL_DB;
if (!url) throw new Error("Thiếu NICHE_BACKFILL_DB");
const sql = postgres(url, { max: 2, connect_timeout: 15 });

type Item = { asin: string; niche: string | null; data: NicheResearchRow };

async function ensureBackupTables() {
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_backup (
    run_id UUID NOT NULL, asin TEXT NOT NULL, data_before JSONB NOT NULL, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (run_id, asin))`;
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_backup_runs (
    run_id UUID PRIMARY KEY, asin_count INTEGER, summary JSONB, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS niche_relevance_copied (
    run_id UUID NOT NULL, asin TEXT NOT NULL, PRIMARY KEY (run_id, asin))`;
}

async function recompute(runId: string) {
  const rows = await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`;
  const all = rows.map((r) => r.data);
  const kept = all.filter((r) => !r.offTopic);
  await sql`UPDATE niche_research_runs SET asin_count = ${kept.length}, summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${runId}`;
}

async function undo() {
  await ensureBackupTables();
  const items = await sql`UPDATE niche_research_items i SET data = b.data_before FROM niche_relevance_backup b WHERE i.run_id = b.run_id AND i.asin = b.asin`;
  const copied = await sql`DELETE FROM niche_research_items i USING niche_relevance_copied c WHERE i.run_id = c.run_id AND i.asin = c.asin`;
  const runs = await sql`UPDATE niche_research_runs r SET asin_count = b.asin_count, summary = b.summary FROM niche_relevance_backup_runs b WHERE r.id = b.run_id`;
  await sql`DELETE FROM niche_relevance_copied`;
  console.log(`Hoàn tác: ${items.count} dòng, ${runs.count} lượt, xoá ${copied.count} dòng đã chép.`);
}

async function main() {
  if (GUARD) {
    // Bỏ cờ lạc đề oan: nhãn ngách chứa trọn chủ đề của keyword (nicheMatchesTheme)
    const flagged = await sql<{ run_id: string; seed_keyword: string; asin: string; niche: string | null }[]>`
      SELECT i.run_id, r.seed_keyword, i.asin, i.niche FROM niche_research_items i JOIN niche_research_runs r ON r.id = i.run_id
      WHERE (i.data->>'offTopic')::boolean`;
    const fix = flagged.filter((f) => nicheMatchesTheme(f.niche, f.seed_keyword));
    const runs = new Set<string>();
    for (const f of fix) {
      if (APPLY) await sql`UPDATE niche_research_items SET data = jsonb_set(data, '{offTopic}', ${sql.json(false)}::jsonb) WHERE run_id = ${f.run_id} AND asin = ${f.asin}`;
      runs.add(f.run_id);
    }
    if (APPLY) for (const id of runs) await recompute(id);
    console.log(`Luật nhãn ngách: ${fix.length}/${flagged.length} dòng lạc đề được giữ lại, ${runs.size} lượt${APPLY ? " (đã ghi)" : " (chạy thử)"}.`);
    await sql.end();
    return;
  }
  if (RECOMPUTE) {
    // Sau khi script bị ngắt giữa chừng: tính lại summary/asin_count cho mọi lượt đã bị đụng tới
    const ids = await sql<{ run_id: string }[]>`SELECT run_id FROM niche_relevance_backup_runs`;
    for (const { run_id } of ids) await recompute(run_id);
    console.log(`Đã tính lại ${ids.length} lượt.`);
    await sql.end();
    return;
  }
  if (UNDO) {
    await undo();
    await sql.end();
    return;
  }
  if (APPLY) await ensureBackupTables();
  const runs = await sql<{ id: string; seed_keyword: string }[]>`
    SELECT id, seed_keyword FROM niche_research_runs
    WHERE status = 'completed' AND seed_keyword ~* 'ornament$' ${ONLY_RUN ? sql`AND id = ${ONLY_RUN}` : sql``}
    ORDER BY created_at DESC`;
  console.log(`${runs.length} lượt ${APPLY ? "(GHI)" : "(chạy thử)"}`);
  let done = 0, judged = 0, off = 0, flaggedRuns = 0;
  const offByNiche = new Map<string, Array<{ asin: string; data: NicheResearchRow }>>();

  await runWithConcurrency(runs, 4, async (run) => {
    if (done >= LIMIT) return;
    const items = await sql<Item[]>`SELECT asin, niche, data FROM niche_research_items WHERE run_id = ${run.id}`;
    const todo = items.filter((i) => FORCE || i.data.offTopic === undefined);
    if (!todo.length) return;
    done += 1;
    const verdicts = await judgeRelevance(
      run.seed_keyword,
      todo.map((i) => ({ asin: i.asin, title: i.data.metrics?.title || i.data.hit.title, niche: i.niche })),
    );
    const changes = todo.filter((i) => verdicts.has(i.asin) && i.data.offTopic !== !verdicts.get(i.asin));
    const offHere = todo.filter((i) => verdicts.get(i.asin) === false);
    judged += todo.length;
    off += offHere.length;
    if (offHere.length * 100 >= items.length * 40) flaggedRuns += 1;
    console.log(`[${done}/${runs.length}] ${run.seed_keyword}: ${offHere.length}/${items.length} lạc đề`);
    for (const i of offHere) {
      const n = i.niche ?? "";
      if (n) offByNiche.set(n, [...(offByNiche.get(n) ?? []), { asin: i.asin, data: i.data }]);
    }
    if (!APPLY || !changes.length) return;
    await sql.begin(async (tx) => {
      await tx`INSERT INTO niche_relevance_backup_runs (run_id, asin_count, summary)
               SELECT id, asin_count, summary FROM niche_research_runs WHERE id = ${run.id} ON CONFLICT DO NOTHING`;
      for (const i of changes) {
        const relevant = verdicts.get(i.asin)!;
        await tx`INSERT INTO niche_relevance_backup (run_id, asin, data_before) VALUES (${run.id}, ${i.asin}, ${tx.json(JSON.parse(JSON.stringify(i.data)))}) ON CONFLICT DO NOTHING`;
        await tx`UPDATE niche_research_items SET data = jsonb_set(data, '{offTopic}', ${tx.json(!relevant)}::jsonb) WHERE run_id = ${run.id} AND asin = ${i.asin}`;
      }
    });
    await recompute(run.id);
    });
  console.log(`\nĐã kiểm tra ${judged} ASIN trong ${done} lượt: ${off} lạc đề; ${flaggedRuns} lượt có ≥40% lạc đề.`);

  if (COPY) {
    let copied = 0, noRun = 0;
    const touched = new Set<string>();
    for (const [niche, list] of offByNiche) {
      const target = await sql<{ id: string }[]>`SELECT id FROM niche_research_runs WHERE status = 'completed' AND seed_keyword = ${`${niche} ornament`} ORDER BY created_at DESC LIMIT 1`;
      if (!target[0]) { noRun += list.length; continue; }
      for (const item of list) {
        const { offTopic: _ignore, ...rest } = item.data;
        void _ignore;
        if (!APPLY) { copied += 1; continue; }
        const res = await sql`INSERT INTO niche_research_items (run_id, asin, niche, business_model, monthly_sales, data)
          SELECT ${target[0].id}, asin, niche, business_model, monthly_sales, ${sql.json(JSON.parse(JSON.stringify(rest)))}
          FROM niche_research_items WHERE asin = ${item.asin} AND niche = ${niche} LIMIT 1
          ON CONFLICT DO NOTHING RETURNING asin`;
        if (res.length) {
          copied += 1;
          touched.add(target[0].id);
          await sql`INSERT INTO niche_relevance_copied (run_id, asin) VALUES (${target[0].id}, ${item.asin}) ON CONFLICT DO NOTHING`;
        }
      }
    }
    if (APPLY) for (const id of touched) await recompute(id);
    console.log(`Chép sang ngách đúng: ${copied} ASIN; ${noRun} ASIN chưa có lượt "<ngách> ornament" để chép.`);
  }
  await sql.end();
}

main().catch(async (e) => { console.error(e); await sql.end().catch(() => {}); process.exit(1); });
