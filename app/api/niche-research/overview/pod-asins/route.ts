// ASIN POD (không lạc đề) của lượt quét gần nhất mỗi ngách, mã hoá thành số — để màn Khám phá ngách đếm ASIN POD
// không trùng giữa các ngách đang lọc. Tách khỏi /overview vì truy vấn mất ~2 giây (đo production 08/12/2026),
// và nhớ kết quả trong bộ nhớ server: 5 phút đầu dùng lại luôn, tới 30 phút thì trả bản đang có rồi tính lại ở nền.
// ?month=YYYY-MM — đếm theo bản chụp cuối tháng đó (cùng cách chọn lượt với /overview).
import { createHash } from "node:crypto";
import { after } from "next/server";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { latestCompletedRunIds, listPodAsinIds } from "@/lib/niche-research/watch-store";
import { compressedJson } from "@/lib/compressed-json";
import { etagMatches, overviewDataVersion } from "@/lib/niche-research/overview-version";
import { parseSnapshotMonth, pastCutoff, trimCache } from "@/lib/niche-research/snapshot-month";

export const runtime = "nodejs";

/** Dùng lại bản nhớ dù có lượt quét mới (máy quét xong một ngách mỗi ~1 phút) — cùng nhịp với /overview. */
const CACHE_MS = 5 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;
type Cached = { key: string; version: number; etag: string; at: number; payload: string };
const cache = new Map<string, Cached>();
const loading = new Map<string, Promise<Cached>>();

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const before = pastCutoff(parseSnapshotMonth(new URL(request.url).searchParams.get("month")));
    const cacheKey = `${scope.teamId}${before ? `@${before.toISOString()}` : ""}`;
    const load = async () => {
      const version = overviewDataVersion();
      const runIds = (await latestCompletedRunIds(scope.teamId, before)).sort();
      const key = createHash("sha1").update(`${runIds.join(",")}:v${overviewDataVersion()}`).digest("hex");
      const old = cache.get(cacheKey);
      if (old?.key === key) {
        old.at = Date.now();
        return old;
      }
      const payload = JSON.stringify({ byRun: Object.fromEntries(await listPodAsinIds(runIds)) });
      const entry = { key, version, etag: `"${key}"`, at: Date.now(), payload };
      cache.set(cacheKey, entry);
      trimCache(cache, (k) => k.includes("@"), 1);
      return entry;
    };
    /** Nhiều người mở cùng lúc → dùng chung một lượt truy vấn. */
    const reload = () => {
      let pending = loading.get(cacheKey);
      if (!pending) {
        pending = load().finally(() => loading.delete(cacheKey));
        loading.set(cacheKey, pending);
      }
      return pending;
    };
    const hit = cache.get(cacheKey);
    const cachedFor = hit && hit.version === overviewDataVersion() ? Date.now() - hit.at : Infinity;
    let entry: Cached;
    if (hit && cachedFor < STALE_MS) {
      entry = hit;
      if (cachedFor >= CACHE_MS) after(() => reload().catch((error) => console.error("[pod-asins] refresh failed:", error)));
    } else entry = await reload();
    const headers = { ETag: entry.etag, "Cache-Control": "private, no-cache" };
    if (etagMatches(request, entry.etag)) return new Response(null, { status: 304, headers });
    return compressedJson(request, entry.payload, { headers });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách ASIN POD.", 500);
  }
}
