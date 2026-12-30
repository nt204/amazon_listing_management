// Lọc lại ngách bằng bộ lọc hiện tại từ danh sách gốc Amazon đã cất (7 ngày), KHÔNG crawl lại Amazon.
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-refilter-archived.ts --like='% ceramic mug'            # chỉ đếm
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-refilter-archived.ts --like='% ceramic mug' --apply
// Vẫn dùng SellerSprite + AI (số đã tra gần đây lấy từ bộ nhớ đệm) nên vẫn chiếm chỗ hàng chờ: nhiều ngách thì chạy ngoài giờ làm.
import { getDatabaseClient } from "../lib/db";
import { createScanRequests } from "../lib/niche-research/scan-requests";
import { ARCHIVE_HITS_DAYS, restoreArchivedHits } from "../lib/niche-research/watch-store";

async function main() {
  const apply = process.argv.includes("--apply");
  const like = process.argv.find((a) => a.startsWith("--like="))?.slice(7);
  if (!like) throw new Error("Thiếu --like='…' (mẫu tên ngách, ví dụ '% ceramic mug').");
  const sql = await getDatabaseClient();
  const targets = await sql<{ id: string; team_id: string; keyword: string; run_id: string | null }[]>`
    SELECT w.id, w.team_id, w.keyword, w.last_run_id AS run_id FROM niche_watch_items w
    JOIN niche_search_hits_archive a ON a.watch_item_id = w.id
    WHERE w.keyword ILIKE ${like} AND w.merged_into IS NULL
      AND a.saved_at > NOW() - make_interval(days => ${ARCHIVE_HITS_DAYS})
    ORDER BY w.keyword
  `;
  console.log(`Ngách còn danh sách gốc: ${targets.length}.`);
  if (!apply || !targets.length) return;

  const restored = new Set(await restoreArchivedHits(targets.map((t) => t.id)));
  const ready = targets.filter((t) => restored.has(t.id));
  // Kết quả = gộp 2 lượt gần nhất; bỏ dấu "mang sang" để lọc lại không làm rơi hàng của lượt trước
  await sql`
    UPDATE niche_research_items SET data = data - 'carriedFromAt'
    WHERE run_id = ANY(${ready.flatMap((t) => (t.run_id ? [t.run_id] : []))}::uuid[]) AND data ? 'carriedFromAt'
  `;
  for (const teamId of new Set(ready.map((t) => t.team_id))) {
    const items = ready.filter((t) => t.team_id === teamId).map(({ id, keyword }) => ({ id, keyword }));
    const res = await createScanRequests(teamId, items, { id: "claude-refilter", name: "Lọc lại (Claude)" });
    console.log(`Đưa vào hàng chờ lọc lại: ${res.created}, đã có sẵn: ${res.alreadyOpen.length}.`);
  }
  if (ready.length < targets.length) console.log(`Bỏ qua ${targets.length - ready.length} ngách đang quét dở.`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
