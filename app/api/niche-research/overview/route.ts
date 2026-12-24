// Tổng quan thị trường: mỗi ngách đang theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
import { createHash } from "node:crypto";
import { after } from "next/server";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { summarizeRun } from "@/lib/niche-research/aggregate";
import { getNicheRunItems } from "@/lib/niche-research/store";
import { listMarketOverview } from "@/lib/niche-research/watch-store";
import { bumpOverviewDataVersion, overviewDataVersion } from "@/lib/niche-research/overview-version";

export const runtime = "nodejs";

/** Lượt chạy xong trước khi có trường summary mới → tính bù ở nền theo lô để không chặn request mở màn. */
const BACKFILL_BATCH = 50;
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { key: string; etag: string; at: number; payload: string }>();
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
      cache.delete(teamId);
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

async function overviewFingerprint(teamId: string): Promise<string> {
  const sql = await getDatabaseClient();
  const [w] = await sql<Array<{ n: number; a: number; m: string | null }>>`
    SELECT count(*)::int AS n,
           count(*) FILTER (WHERE active)::int AS a,
           max(last_run_id::text) AS m
    FROM niche_watch_items WHERE team_id = ${teamId}
  `;
  const [r] = await sql<Array<{ n: number; f: string | null }>>`
    SELECT count(*)::int AS n, max(finished_at)::text AS f
    FROM niche_research_runs WHERE team_id = ${teamId} AND status = 'completed'
  `;
  // "g1": đổi cách xếp tab Gifts (24/12/2026) — trình duyệt không dùng lại bản đã lưu theo etag cũ
  return `g1:${w?.n ?? 0}:${w?.a ?? 0}:${w?.m ?? ""}:${r?.n ?? 0}:${r?.f ?? ""}:v${overviewDataVersion()}`;
}

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const key = await overviewFingerprint(scope.teamId);
    const etag = makeEtag(key);
    const ifNoneMatch = request.headers.get("if-none-match");
    const hit = cache.get(scope.teamId);
    if (hit && hit.key === key && Date.now() - hit.at < CACHE_MS) {
      if (ifNoneMatch === hit.etag) return notModified(hit.etag);
      return new Response(hit.payload, {
        headers: { "Content-Type": "application/json", ETag: hit.etag, "Cache-Control": "private, no-cache" },
      });
    }
    if (ifNoneMatch === etag) return notModified(etag);

    const rows = await listMarketOverview(scope.teamId);
    // Chưa có tóm tắt, hoặc tóm tắt bản cũ → đẩy sang chạy nền sau khi trả response để không làm lag lúc mở trang
    const missingRunIds = rows
      .filter((r) => r.lastRunId && (!r.summary?.points || r.summary.avgReviews === undefined || r.summary.offTopicPct === undefined || r.summary.salesBasis !== "parent" || !r.summary.byAge || r.summary.ownUnits === undefined))
      .map((r) => r.lastRunId!);
    if (missingRunIds.length) {
      after(() => backfillMissingSummaries(scope.teamId, missingRunIds));
    }

    const payload = JSON.stringify({ rows });
    const freshKey = await overviewFingerprint(scope.teamId);
    const freshEtag = makeEtag(freshKey);
    cache.set(scope.teamId, { key: freshKey, etag: freshEtag, at: Date.now(), payload });
    // ASIN POD từng ngách (đếm không trùng) tải riêng ở /overview/pod-asins — truy vấn ~2 giây, không chặn bảng
    return new Response(payload, {
      headers: { "Content-Type": "application/json", ETag: freshEtag, "Cache-Control": "private, no-cache" },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tổng quan thị trường.", 500);
  }
}
