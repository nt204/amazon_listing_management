// Tổng quan thị trường: mỗi ngách đang theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
// ?age=90|180|365|all — chỉ gửi số liệu của mốc tuổi listing đang xem (mặc định 365).
// ?month=YYYY-MM — xem lại bản chụp cuối tháng đó (lượt quét xong cuối cùng tính tới hết tháng); bỏ trống = mới nhất.
import { createHash } from "node:crypto";
import { after } from "next/server";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { compressedJson } from "@/lib/compressed-json";
import { LISTING_AGE_WINDOWS, summarizeRun } from "@/lib/niche-research/aggregate";
import { getNicheRunItems } from "@/lib/niche-research/store";
import { listMarketOverview, type OverviewAge } from "@/lib/niche-research/watch-store";
import { bumpOverviewDataVersion, etagMatches, overviewDataVersion } from "@/lib/niche-research/overview-version";
import { parseSnapshotMonth, pastCutoff, trimCache, vnMonth } from "@/lib/niche-research/snapshot-month";

export const runtime = "nodejs";

/** Lượt chạy xong trước khi có trường summary mới → tính bù ở nền theo lô để không chặn request mở màn. */
const BACKFILL_BATCH = 50;
const CACHE_MS = 5 * 60 * 1000;
/** Bản chụp tháng cũ giữ trong bộ nhớ server (mỗi bản vài MB) — ít người xem nên chỉ giữ vài bản gần nhất. */
const PAST_CACHE_MAX = 2;
type Cached = { key: string; etag: string; at: number; payload: string };
/** Khoá: team + mốc tuổi, thêm "@mốc" khi là bản chụp tháng cũ. */
const cache = new Map<string, Cached>();
/** Nhiều người mở cùng lúc → dùng chung một lượt truy vấn. */
const loading = new Map<string, Promise<Cached>>();
const backfillingTeams = new Set<string>();

function makeEtag(key: string): string {
  return `"${createHash("sha1").update(key).digest("hex")}"`;
}

function notModified(etag: string): Response {
  return new Response(null, {
    status: 304,
    headers: { ETag: etag, "Cache-Control": "private, no-cache" },
  });
}

async function backfillMissingSummaries(teamId: string, runIds: string[]) {
  if (!runIds.length || backfillingTeams.has(teamId)) return;
  backfillingTeams.add(teamId);
  try {
    const sql = await getDatabaseClient();
    for (let i = 0; i < runIds.length; i += BACKFILL_BATCH) {
      const batch = runIds.slice(i, i + BACKFILL_BATCH);
      for (const runId of batch) {
        const summary = summarizeRun(await getNicheRunItems(runId));
        await sql`UPDATE niche_research_runs SET summary = ${sql.json(JSON.parse(JSON.stringify(summary)))} WHERE id = ${runId}`;
      }
      bumpOverviewDataVersion();
      if (i + BACKFILL_BATCH < runIds.length) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  } catch (error) {
    console.error("[overview] backfill summary failed:", error);
  } finally {
    backfillingTeams.delete(teamId);
  }
}

async function overviewFingerprint(teamId: string, before: Date | null): Promise<{ key: string; firstMonth: string | null }> {
  const sql = await getDatabaseClient();
  const [w] = await sql<Array<{ n: number; a: number; m: string | null }>>`
    SELECT count(*)::int AS n,
           count(*) FILTER (WHERE active)::int AS a,
           max(last_run_id::text) AS m
    FROM niche_watch_items WHERE team_id = ${teamId}
  `;
  const upTo = before ? sql`FILTER (WHERE finished_at < ${before})` : sql``;
  const [r] = await sql<Array<{ n: number; f: string | null; first: Date | null }>>`
    SELECT count(*) ${upTo}::int AS n, (max(finished_at) ${upTo})::text AS f, min(finished_at) AS first
    FROM niche_research_runs WHERE team_id = ${teamId} AND status = 'completed'
  `;
  // Bản chụp tháng cũ không đổi khi có lượt quét mới → bỏ last_run_id khỏi khoá để khỏi tính lại
  const scope = before ? `@${before.toISOString()}` : (w?.m ?? "");
  return {
    // "g3": thêm firstMonth (28/12/2026) — trình duyệt không dùng lại bản đã lưu theo etag cũ
    key: `g3:${w?.n ?? 0}:${w?.a ?? 0}:${scope}:${r?.n ?? 0}:${r?.f ?? ""}:v${overviewDataVersion()}`,
    firstMonth: r?.first ? vnMonth(r.first) : null,
  };
}

async function loadOverview(
  teamId: string, age: OverviewAge, before: Date | null, cacheKey: string, key: string, firstMonth: string | null,
): Promise<Cached> {
  const rows = await listMarketOverview(teamId, age, before);
  // Chưa có tóm tắt, hoặc tóm tắt bản cũ → đẩy sang chạy nền sau khi trả response để không làm lag lúc mở trang
  const missingRunIds = rows.filter((r) => r.lastRunId && (!r.summary || r.stale)).map((r) => r.lastRunId!);
  if (missingRunIds.length) after(() => backfillMissingSummaries(teamId, missingRunIds));
  // Khoá lấy TRƯỚC khi truy vấn: có lượt quét xong giữa chừng thì lần mở sau khoá đã khác → tải lại, không giữ số cũ
  const entry = { key, etag: makeEtag(`${age}:${key}`), at: Date.now(), payload: JSON.stringify({ rows, firstMonth }) };
  cache.delete(cacheKey);
  cache.set(cacheKey, entry);
  trimCache(cache, (k) => k.includes("@"), PAST_CACHE_MAX);
  return entry;
}

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const params = new URL(request.url).searchParams;
    const raw = params.get("age");
    const age: OverviewAge = raw === "all" ? "all" : (LISTING_AGE_WINDOWS.find((w) => w === raw) ?? "365");
    const before = pastCutoff(parseSnapshotMonth(params.get("month")));
    const { key, firstMonth } = await overviewFingerprint(scope.teamId, before);
    const etag = makeEtag(`${age}:${key}`);
    if (etagMatches(request, etag)) return notModified(etag);

    const cacheKey = `${scope.teamId}:${age}${before ? `@${before.toISOString()}` : ""}`;
    const hit = cache.get(cacheKey);
    let entry = hit && hit.key === key && Date.now() - hit.at < CACHE_MS ? hit : null;
    if (!entry) {
      const loadKey = `${cacheKey}:${key}`;
      let pending = loading.get(loadKey);
      if (!pending) {
        pending = loadOverview(scope.teamId, age, before, cacheKey, key, firstMonth).finally(() => loading.delete(loadKey));
        loading.set(loadKey, pending);
      }
      entry = await pending;
    }
    // ASIN POD từng ngách (đếm không trùng) tải riêng ở /overview/pod-asins — truy vấn ~2 giây, không chặn bảng
    return compressedJson(request, entry.payload, { headers: { ETag: entry.etag, "Cache-Control": "private, no-cache" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tổng quan thị trường.", 500);
  }
}
