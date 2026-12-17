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
const cache = new Map<string, { key: string; etag: string; at: number; payload: string }>();

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const runIds = (await latestCompletedRunIds(scope.teamId)).sort();
    const key = createHash("sha1").update(`${runIds.join(",")}:v${overviewDataVersion()}`).digest("hex");
    const etag = `"${key}"`;
    const ifNoneMatch = request.headers.get("if-none-match");
    const hit = cache.get(scope.teamId);
    if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) {
      if (ifNoneMatch === hit.etag) {
        return new Response(null, { status: 304, headers: { ETag: hit.etag, "Cache-Control": "private, no-cache" } });
      }
      return new Response(hit.payload, {
        headers: { "Content-Type": "application/json", ETag: hit.etag, "Cache-Control": "private, no-cache" },
      });
    }
    if (ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
    }
    const map = await listPodAsinIds(runIds);
    const byRun = Object.fromEntries(map);
    const payload = JSON.stringify({ byRun });
    cache.set(scope.teamId, { key, etag, at: Date.now(), payload });
    return new Response(payload, {
      headers: { "Content-Type": "application/json", ETag: etag, "Cache-Control": "private, no-cache" },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách ASIN POD.", 500);
  }
}
