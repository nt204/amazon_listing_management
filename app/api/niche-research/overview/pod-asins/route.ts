// ASIN POD (không lạc đề) của lượt quét gần nhất mỗi ngách, mã hoá thành số — để màn Khám phá ngách đếm ASIN POD
// không trùng giữa các ngách đang lọc. Tách khỏi /overview vì truy vấn mất ~2 giây (đo production 08/12/2026),
// và nhớ kết quả 10 phút trong bộ nhớ server: danh sách lượt mới nhất đổi (có lượt quét mới) thì tính lại.
// ?month=YYYY-MM — đếm theo bản chụp cuối tháng đó (cùng cách chọn lượt với /overview).
import { createHash } from "node:crypto";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { latestCompletedRunIds, listPodAsinIds } from "@/lib/niche-research/watch-store";
import { compressedJson } from "@/lib/compressed-json";
import { etagMatches, overviewDataVersion } from "@/lib/niche-research/overview-version";
import { parseSnapshotMonth, pastCutoff, trimCache } from "@/lib/niche-research/snapshot-month";

export const runtime = "nodejs";

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { key: string; etag: string; at: number; payload: string }>();

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const before = pastCutoff(parseSnapshotMonth(new URL(request.url).searchParams.get("month")));
    const cacheKey = `${scope.teamId}${before ? `@${before.toISOString()}` : ""}`;
    const runIds = (await latestCompletedRunIds(scope.teamId, before)).sort();
    const key = createHash("sha1").update(`${runIds.join(",")}:v${overviewDataVersion()}`).digest("hex");
    const etag = `"${key}"`;
    if (etagMatches(request, etag)) {
      return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
    }
    const hit = cache.get(cacheKey);
    if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) {
      return compressedJson(request, hit.payload, { headers: { ETag: hit.etag, "Cache-Control": "private, no-cache" } });
    }
    const map = await listPodAsinIds(runIds);
    const byRun = Object.fromEntries(map);
    const payload = JSON.stringify({ byRun });
    cache.set(cacheKey, { key, etag, at: Date.now(), payload });
    trimCache(cache, (k) => k.includes("@"), 1);
    return compressedJson(request, payload, { headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách ASIN POD.", 500);
  }
}
