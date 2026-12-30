// Quét lại các ngách đã quét bằng bộ lọc đánh giá cũ (30/12/2026: lọc TRƯỚC SellerSprite nên bỏ oan hàng mới đang bán).
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-rescan-early-filter.ts           # chỉ đếm
//   npx tsx --conditions=react-server --env-file=.env scripts/niche-rescan-early-filter.ts --apply   # đưa vào hàng chờ
// Từ chối --apply khi máy quét chưa chạy code mới: quét lại bằng code cũ sẽ làm mất hẳn các ASIN đang mang sang.
import { getDatabaseClient } from "../lib/db";
import { createScanRequests } from "../lib/niche-research/scan-requests";

/** Dòng log chỉ code mới ghi (pipeline.ts, bước lọc sau SellerSprite). */
const NEW_LOG = "%có số bán hoặc từ%";

async function main() {
  const apply = process.argv.includes("--apply");
  const sql = await getDatabaseClient();
  const [scanner] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM niche_research_runs
    WHERE created_at > NOW() - INTERVAL '1 day' AND status = 'completed' AND log::text LIKE ${NEW_LOG}
  `;
  const targets = await sql<{ id: string; team_id: string; keyword: string; run_id: string }[]>`
    SELECT w.id, w.team_id, w.keyword, r.id AS run_id FROM niche_research_runs r
    JOIN niche_watch_items w ON w.last_run_id = r.id
    WHERE r.created_at >= '2026-12-30 11:42+07' AND r.status = 'completed'
      AND r.options->'filters' ? 'minReviewsNoBought' AND r.log::text NOT LIKE ${NEW_LOG}
      AND w.merged_into IS NULL
    ORDER BY r.created_at
  `;
  console.log(`Ngách cần quét lại: ${targets.length}. Lượt đã chạy code mới: ${scanner.n}.`);
  if (!apply || !targets.length) return;
  if (!scanner.n) throw new Error("Máy quét chưa chạy code mới — cập nhật máy quét trước, chưa đưa ngách nào vào hàng chờ.");

  // Lượt mới bỏ các dòng "mang sang" của lượt trước (merge-scans.ts) → coi chúng là dòng thường để được mang sang thêm lần nữa
  const kept = await sql`
    UPDATE niche_research_items SET data = data - 'carriedFromAt'
    WHERE run_id = ANY(${targets.map((t) => t.run_id)}::uuid[]) AND data ? 'carriedFromAt'
  `;
  console.log(`Giữ lại ${kept.count} ASIN mang sang.`);
  for (const teamId of new Set(targets.map((t) => t.team_id))) {
    const items = targets.filter((t) => t.team_id === teamId).map(({ id, keyword }) => ({ id, keyword }));
    const res = await createScanRequests(teamId, items, { id: "claude-rescan-20261230", name: "Quét lại (Claude)" });
    console.log(`Đưa vào hàng chờ: ${res.created}, đã có sẵn: ${res.alreadyOpen.length}.`);
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
