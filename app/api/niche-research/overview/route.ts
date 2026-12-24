// Tổng quan thị trường: mỗi ngách đang theo dõi một dòng, số liệu từ lượt chạy gần nhất (tóm tắt lưu sẵn).
// ?age=90|180|365|all — chỉ gửi số liệu của mốc tuổi listing đang xem (mặc định 365).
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

export const runtime = "nodejs";

/** Lượt chạy xong trước khi có trường summary mới → tính bù ở nền theo lô để không chặn request mở màn. */
const BACKFILL_BATCH = 50;
const CACHE_MS = 5 * 60 * 1000;
type Cached = { key: string; etag: string; at: number; payload: string };
/** Khoá: team + mốc tuổi. */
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
  // "g2": chỉ gửi một mốc tuổi (24/12/2026) — trình duyệt không dùng lại bản đã lưu theo etag cũ
  return `g2:${w?.n ?? 0}:${w?.a ?? 0}:${w?.m ?? ""}:${r?.n ?? 0}:${r?.f ?? ""}:v${overviewDataVersion()}`;
}

async function loadOverview(teamId: string, age: OverviewAge, key: string): Promise<Cached> {
  const rows = await listMarketOverview(teamId, age);
  // Chưa có tóm tắt, hoặc tóm tắt bản cũ → đẩy sang chạy nền sau khi trả response để không làm lag lúc mở trang
  const missingRunIds = rows.filter((r) => r.lastRunId && (!r.summary || r.stale)).map((r) => r.lastRunId!);
  if (missingRunIds.length) after(() => backfillMissingSummaries(teamId, missingRunIds));
  // Khoá lấy TRƯỚC khi truy vấn: có lượt quét xong giữa chừng thì lần mở sau khoá đã khác → tải lại, không giữ số cũ
  const entry = { key, etag: makeEtag(`${age}:${key}`), at: Date.now(), payload: JSON.stringify({ rows }) };
  cache.set(`${teamId}:${age}`, entry);
  return entry;
}

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const raw = new URL(request.url).searchParams.get("age");
    const age: OverviewAge = raw === "all" ? "all" : (LISTING_AGE_WINDOWS.find((w) => w === raw) ?? "365");
    const key = await overviewFingerprint(scope.teamId);
    const etag = makeEtag(`${age}:${key}`);
    if (etagMatches(request, etag)) return notModified(etag);

    const hit = cache.get(`${scope.teamId}:${age}`);
    let entry = hit && hit.key === key && Date.now() - hit.at < CACHE_MS ? hit : null;
    if (!entry) {
      const loadKey = `${scope.teamId}:${age}:${key}`;
      let pending = loading.get(loadKey);
      if (!pending) {
        pending = loadOverview(scope.teamId, age, key).finally(() => loading.delete(loadKey));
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
