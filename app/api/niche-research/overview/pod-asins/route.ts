// ASIN POD (không lạc đề) của lượt quét gần nhất mỗi ngách, mã hoá thành số — để màn Khám phá ngách đếm ASIN POD
// không trùng giữa các ngách đang lọc. Tách khỏi /overview vì truy vấn mất ~2 giây (đo production 08/12/2026),
// và nhớ kết quả 10 phút trong bộ nhớ server: danh sách lượt mới nhất đổi (có lượt quét mới) thì tính lại.
import { createHash } from "node:crypto";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { latestCompletedRunIds, listPodAsinIds } from "@/lib/niche-research/watch-store";
import { overviewDataVersion } from "@/lib/niche-research/overview-version";

export const runtime = "nodejs";

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { key: string; at: number; byRun: Record<string, number[]> }>();

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const runIds = (await latestCompletedRunIds(scope.teamId)).sort();
    const key = createHash("sha1").update(`${runIds.join(",")}:v${overviewDataVersion()}`).digest("hex");
    const hit = cache.get(scope.teamId);
    if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) {
      return Response.json({ byRun: hit.byRun, cached: true });
    }
    const map = await listPodAsinIds(runIds);
    const byRun = Object.fromEntries(map);
    cache.set(scope.teamId, { key, at: Date.now(), byRun });
    return Response.json({ byRun, cached: false });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách ASIN POD.", 500);
  }
}
