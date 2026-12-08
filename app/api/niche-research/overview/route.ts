// Tổng quan thị trường: mỗi ngách đang theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { summarizeRun } from "@/lib/niche-research/aggregate";
import { getNicheRunItems } from "@/lib/niche-research/store";
import { listMarketOverview, listPodAsinIds } from "@/lib/niche-research/watch-store";

export const runtime = "nodejs";

/** Lượt chạy xong trước khi có cột summary → tính bù dần (tối đa vài lượt mỗi lần mở màn). */
const BACKFILL_PER_REQUEST = 20;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    let rows = await listMarketOverview(scope.teamId);
    // Chưa có tóm tắt, hoặc tóm tắt bản cũ: chưa có points (ngưỡng Bán tốt / Mới nổi tự đặt) hoặc còn cộng sales
    // theo từng ASIN con (chưa gộp ASIN cha — salesBasis)
    const missing = rows
      .filter((r) => r.lastRunId && (!r.summary?.points || r.summary.avgReviews === undefined || r.summary.offTopicPct === undefined || r.summary.salesBasis !== "parent"))
      .slice(0, BACKFILL_PER_REQUEST);
    if (missing.length) {
      const sql = await getDatabaseClient();
      for (const row of missing) {
        const summary = summarizeRun(await getNicheRunItems(row.lastRunId!));
        await sql`UPDATE niche_research_runs SET summary = ${sql.json(JSON.parse(JSON.stringify(summary)))} WHERE id = ${row.lastRunId}`;
      }
      rows = await listMarketOverview(scope.teamId);
    }
    // ASIN POD từng ngách (mã số) để màn Thị trường đếm ASIN không trùng giữa các ngách
    const podAsins = await listPodAsinIds(rows.flatMap((r) => (r.lastRunId && r.summary ? [r.lastRunId] : [])));
    rows = rows.map((r) => (r.lastRunId && podAsins.has(r.lastRunId) ? { ...r, podAsinIds: podAsins.get(r.lastRunId) } : r));
    return Response.json({ rows });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tổng quan thị trường.", 500);
  }
}
