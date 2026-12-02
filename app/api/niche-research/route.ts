// Nghiên cứu ngách: tạo lượt crawl (chạy nền), xem danh sách / tiến độ / kết quả, xoá lượt.
// Dùng chung quyền tính năng "sellersprite" (Đào Keyword).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { after } from "next/server";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { SEARCH_SORTS, type SearchSort } from "@/lib/niche-research/amazon-search";
import { DEFAULT_FILTERS } from "@/lib/niche-research/filters";
import {
  deleteNicheRun,
  getNicheRun,
  getNicheRunItems,
  listNicheRuns,
  NicheRunBusyError,
  startNicheRun,
} from "@/lib/niche-research/store";

export const runtime = "nodejs";
// Lượt crawl ~10 phút chạy trong after(); cho route đủ thời gian.
export const maxDuration = 3600;

/** GET: danh sách lượt; ?runId=… → lượt đó (+ items nếu ?items=1, chỉ khi đã xong). */
export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const url = new URL(request.url);
    const runId = url.searchParams.get("runId");
    if (!runId) {
      // Worker theo dõi chạy hàng chục lượt mỗi đêm → lấy nhiều hơn để vẫn thấy lượt bấm tay
      return Response.json({ runs: await listNicheRuns(scope.teamId, 150) });
    }
    const run = await getNicheRun(scope.teamId, runId);
    if (!run) throw new ApiError("Không tìm thấy lượt nghiên cứu.", 404);
    const items = url.searchParams.get("items") === "1" && run.status === "completed" ? await getNicheRunItems(run.id) : null;
    return Response.json({ run, items });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được dữ liệu nghiên cứu ngách.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const body = (await readJsonBody(request, 10_000)) as {
      seedKeyword?: string;
      sorts?: string[];
      maxPages?: number;
      keywordTop?: number;
      minPrice?: number;
      podOnly?: boolean;
      requireDesign?: boolean;
    };
    const seedKeyword = String(body.seedKeyword ?? "").trim().replace(/\s+/g, " ");
    if (seedKeyword.length < 3 || seedKeyword.length > 120) {
      throw new ApiError("Nhập từ khoá gốc (3–120 ký tự), vd: christmas ornament 2026.", 400);
    }
    const sorts = (Array.isArray(body.sorts) ? body.sorts : ["relevance"]).filter(
      (s): s is SearchSort => typeof s === "string" && s in SEARCH_SORTS,
    );
    const options = {
      sorts: sorts.length ? sorts : (["relevance"] as SearchSort[]),
      maxPages: Math.min(10, Math.max(1, Number(body.maxPages) || 10)),
      keywordTop: Math.min(100, Math.max(0, Math.round(Number(body.keywordTop ?? 30)))),
      filters: {
        minPrice: Math.min(100, Math.max(0, Number(body.minPrice ?? DEFAULT_FILTERS.minPrice) || 0)),
        podOnly: typeof body.podOnly === "boolean" ? body.podOnly : DEFAULT_FILTERS.podOnly,
        requireDesign: typeof body.requireDesign === "boolean" ? body.requireDesign : DEFAULT_FILTERS.requireDesign,
      },
    };

    const { runId, execute } = await startNicheRun({
      teamId: scope.teamId,
      actorId: scope.actorId,
      seedKeyword,
      options,
    });
    after(execute);
    return Response.json({ runId });
  } catch (error) {
    if (error instanceof NicheRunBusyError) return Response.json({ error: error.message }, { status: 409 });
    return routeErrorResponse(error, "Không bắt đầu được lượt nghiên cứu ngách.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const runId = new URL(request.url).searchParams.get("runId");
    if (!runId) throw new ApiError("Thiếu runId.", 400);
    await deleteNicheRun(scope.teamId, runId);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được lượt nghiên cứu.", 500);
  }
}
