// Nhật ký lượt quét. GET ?range=&status=&source=&q=&limit=&offset= → { entries, totals, total }.
// POST { delete: ids } → xoá lượt đã xong / lỗi; POST { rescan: ids } → đưa ngách của các lượt đó lên đầu hàng đợi.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import {
  cancelRuns,
  deleteRuns,
  listRunLog,
  RUN_LOG_RANGES,
  RUN_LOG_SOURCES,
  RUN_LOG_STATUSES,
  type RunLogRange,
  type RunLogSource,
  type RunLogStatus,
} from "@/lib/niche-research/run-log";
import { prioritizeWatchItems } from "@/lib/niche-research/watch-store";
import { getDatabaseClient } from "@/lib/db";

export const runtime = "nodejs";

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const uuids = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)).slice(0, 2000) : [];

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const p = new URL(request.url).searchParams;
    const result = await listRunLog(scope.teamId, {
      range: pick<RunLogRange>(p.get("range"), RUN_LOG_RANGES, "today"),
      status: pick<RunLogStatus>(p.get("status"), RUN_LOG_STATUSES, "all"),
      source: pick<RunLogSource>(p.get("source"), RUN_LOG_SOURCES, "all"),
      query: (p.get("q") ?? "").slice(0, 120),
      limit: Math.min(200, Math.max(1, Number(p.get("limit")) || 50)),
      offset: Math.max(0, Number(p.get("offset")) || 0),
    });
    return Response.json(result);
  } catch (error) {
    return routeErrorResponse(error, "Không tải được nhật ký lượt quét.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const body = (await readJsonBody(request, 200_000)) as { delete?: unknown; rescan?: unknown; cancel?: unknown };
    if (body.cancel) {
      const ids = uuids(body.cancel);
      if (ids.length === 0) throw new ApiError("Chưa chọn lượt nào.", 400);
      return Response.json({ changed: await cancelRuns(scope.teamId, ids) });
    }
    if (body.delete) {
      const ids = uuids(body.delete);
      if (ids.length === 0) throw new ApiError("Chưa chọn lượt nào.", 400);
      return Response.json({ changed: await deleteRuns(scope.teamId, ids) });
    }
    if (body.rescan) {
      const ids = uuids(body.rescan);
      if (ids.length === 0) throw new ApiError("Chưa chọn lượt nào.", 400);
      const sql = await getDatabaseClient();
      const rows = await sql<{ watch_item_id: string }[]>`
        SELECT DISTINCT watch_item_id FROM niche_research_runs
        WHERE team_id = ${scope.teamId} AND id = ANY(${ids}::uuid[]) AND watch_item_id IS NOT NULL
      `;
      const changed = await prioritizeWatchItems(scope.teamId, rows.map((r) => r.watch_item_id), true);
      return Response.json({ changed, skipped: ids.length - rows.length });
    }
    throw new ApiError("Thao tác không hợp lệ.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Không thực hiện được.", 500);
  }
}
