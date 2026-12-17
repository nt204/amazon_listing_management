// Chép ASIN từ lượt quét cũ của keyword trùng nghĩa đã gộp (niche_watch_items.merged_into) và keyword đã xoá vì chỉ khác
// cách viết (sao lưu ở niche_watch_deleted_20261217) vào lượt mới nhất của keyword chính, để dòng chính có đủ ASIN ngay
// thay vì đợi lần quét tới (lần quét tới tự search cả biến thể và thay lượt mới).
// Chỉ chép ASIN đúng chủ đề; ASIN đã có trong lượt chính thì bỏ qua (không trùng). Có hoàn tác.
//
//   npx tsx --env-file=.env scripts/niche-merge-copy.ts            chạy thử: in số ASIN sẽ chép theo từng keyword chính
//   npx tsx --env-file=.env scripts/niche-merge-copy.ts --apply    chép + tính lại số liệu lượt chính
//   npx tsx --env-file=.env scripts/niche-merge-copy.ts --undo     xoá dòng đã chép, trả số liệu lượt về như trước
//   thêm --source=dedupe: chỉ chép từ keyword trùng gift/gifts, số ít/nhiều đã xoá ngày 17/12 (niche_watch_deleted_dedupe_20261217)
import postgres from "postgres";
import { summarizeRun } from "../lib/niche-research/aggregate";
import type { NicheResearchRow } from "../lib/niche-research/types";

const APPLY = process.argv.includes("--apply");
const UNDO = process.argv.includes("--undo");
const TEAM = "default";
const SOURCE = process.argv.find((a) => a.startsWith("--source="))?.split("=")[1];

const url = process.env.NICHE_BACKFILL_DB || process.env.DATABASE_URL;
if (!url) throw new Error("Thiếu DATABASE_URL");
const sql = postgres(url, { max: 3, connect_timeout: 15, connection: { statement_timeout: 30_000 } });

async function ensureTables() {
  await sql`CREATE TABLE IF NOT EXISTS niche_merge_copied (
    run_id UUID NOT NULL, asin TEXT NOT NULL, source_run_id UUID NOT NULL, source_keyword TEXT NOT NULL,
    copied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (run_id, asin))`;
  await sql`CREATE TABLE IF NOT EXISTS niche_merge_copy_runs (
    run_id UUID PRIMARY KEY, asin_count INTEGER, summary JSONB, backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}

async function recompute(runId: string) {
  const rows = await sql<{ data: NicheResearchRow }[]>`SELECT data FROM niche_research_items WHERE run_id = ${runId}`;
  const all = rows.map((r) => r.data);
  const kept = all.filter((r) => !r.offTopic);
  await sql`UPDATE niche_research_runs SET asin_count = ${kept.length},
            summary = ${sql.json(JSON.parse(JSON.stringify(summarizeRun(all))))} WHERE id = ${runId}`;
}

async function undo() {
  await ensureTables();
  const removed = await sql`DELETE FROM niche_research_items i USING niche_merge_copied c WHERE i.run_id = c.run_id AND i.asin = c.asin`;
  const runs = await sql`UPDATE niche_research_runs r SET asin_count = b.asin_count, summary = b.summary
                         FROM niche_merge_copy_runs b WHERE r.id = b.run_id`;
  await sql`DELETE FROM niche_merge_copied`;
  await sql`DELETE FROM niche_merge_copy_runs`;
  console.log(`Hoàn tác: xoá ${removed.count} dòng đã chép, trả lại số liệu ${runs.count} lượt.`);
}

async function main() {
  if (UNDO) return undo();
  const hasDeleted = (await sql`SELECT to_regclass('niche_watch_deleted_20261217') AS t`)[0].t !== null;
  // Nguồn: (keyword phụ, keyword chính, id dòng theo dõi của keyword phụ)
  // --source=dedupe: chỉ keyword trùng gift/gifts, số ít/nhiều đã xoá khi gộp yêu cầu quét (niche_watch_deleted_dedupe_20261217)
  const sources = SOURCE === "dedupe"
    ? await sql<{ keyword: string; primary_kw: string; watch_id: string }[]>`
      SELECT keyword, kept_keyword AS primary_kw, id AS watch_id FROM niche_watch_deleted_dedupe_20261217 WHERE team_id = ${TEAM}`
    : await sql<{ keyword: string; primary_kw: string; watch_id: string }[]>`
    SELECT keyword, merged_into AS primary_kw, id AS watch_id FROM niche_watch_items
    WHERE team_id = ${TEAM} AND merged_into IS NOT NULL
    ${hasDeleted ? sql`UNION ALL
    SELECT row_data->>'keyword', row_data->>'merged_into', id FROM niche_watch_deleted_20261217
    WHERE row_data->>'merged_into' IS NOT NULL` : sql``}`;
  type Source = { keyword: string; primary_kw: string; watch_id: string };
  const byPrimary = new Map<string, Source[]>();
  for (const s of sources) byPrimary.set(s.primary_kw, [...(byPrimary.get(s.primary_kw) ?? []), s]);

  if (APPLY) await ensureTables();
  let total = 0, runsTouched = 0;
  for (const [primaryKw, list] of byPrimary) {
    const [target] = await sql<{ id: string }[]>`
      SELECT r.id FROM niche_research_runs r JOIN niche_watch_items w ON w.id = r.watch_item_id
      WHERE w.team_id = ${TEAM} AND w.keyword = ${primaryKw} AND r.status = 'completed'
      ORDER BY r.created_at DESC LIMIT 1`;
    if (!target) continue;
    let added = 0;
    for (const src of list) {
      const [srcRun] = await sql<{ id: string }[]>`
        SELECT id FROM niche_research_runs WHERE watch_item_id = ${src.watch_id} AND status = 'completed'
        ORDER BY created_at DESC LIMIT 1`;
      if (!srcRun) continue;
      if (!APPLY) {
        const [{ n }] = await sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM niche_research_items i
          WHERE i.run_id = ${srcRun.id} AND COALESCE(i.data->>'offTopic', 'false') <> 'true'
            AND NOT EXISTS (SELECT 1 FROM niche_research_items k WHERE k.run_id = ${target.id} AND k.asin = i.asin)`;
        added += n; // chạy thử: ASIN trùng giữa các keyword phụ có thể bị đếm 2 lần
        continue;
      }
      await sql.begin(async (tx) => {
        await tx`INSERT INTO niche_merge_copy_runs (run_id, asin_count, summary)
                 SELECT id, asin_count, summary FROM niche_research_runs WHERE id = ${target.id} ON CONFLICT DO NOTHING`;
        const rows = await tx<{ asin: string }[]>`
          INSERT INTO niche_research_items (run_id, asin, niche, business_model, monthly_sales, data)
          SELECT ${target.id}, i.asin, i.niche, i.business_model, i.monthly_sales,
                 i.data || jsonb_build_object('mergedFrom', ${src.keyword}::text)
          FROM niche_research_items i
          WHERE i.run_id = ${srcRun.id} AND COALESCE(i.data->>'offTopic', 'false') <> 'true'
          ON CONFLICT (run_id, asin) DO NOTHING
          RETURNING asin`;
        if (rows.length) {
          await tx`INSERT INTO niche_merge_copied (run_id, asin, source_run_id, source_keyword)
                   SELECT ${target.id}, a, ${srcRun.id}, ${src.keyword} FROM unnest(${rows.map((r) => r.asin)}::text[]) a
                   ON CONFLICT DO NOTHING`;
        }
        added += rows.length;
      });
    }
    if (!added) continue;
    total += added;
    runsTouched += 1;
    if (APPLY) await recompute(target.id);
    console.log(`${primaryKw}: +${added} ASIN (${list.map((s) => s.keyword).join(", ")})`);
  }
  console.log(`\n${APPLY ? "Đã chép" : "Sẽ chép (chạy thử)"} ${total} ASIN vào ${runsTouched} lượt chính.`);
}

main()
  .then(() => sql.end())
  .catch(async (e) => {
    console.error(e);
    await sql.end().catch(() => {});
    process.exit(1);
  });
