// Một ASIN trong Nghiên cứu ngách. GET ?asin= → lịch sử bản ghi (bản quét + bản crawl lại), mới nhất trước.
// Kèm xrayDaily: lịch sử bán theo ngày của riêng ASIN (H10 Xray) để vẽ biểu đồ Sales.
// POST { runId, asin } → crawl lại ASIN (SellerSprite số liệu + keyword), ghi đè dòng trong lượt, lưu bản ghi mới.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { AsinRefreshError, listAsinRecords, refreshAsinInRun } from "@/lib/niche-research/asin-refresh";
import { getXrayDaily } from "@/lib/niche-research/child-sales";
import { SellerSpriteFailure } from "@/lib/niche-research/sellersprite-batch";
import { extractAsin } from "@/lib/niche-research/types";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const asin = extractAsin(new URL(request.url).searchParams.get("asin") ?? "");
    if (!asin) throw new ApiError("ASIN không hợp lệ.", 400);
    const [records, xrayDaily] = await Promise.all([listAsinRecords(scope.teamId, asin), getXrayDaily(asin).catch(() => null)]);
    return Response.json({ records, xrayDaily });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được lịch sử ASIN.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const body = (await readJsonBody(request, 5_000)) as { runId?: unknown; asin?: unknown };
    const asin = extractAsin(String(body.asin ?? ""));
    const runId = String(body.runId ?? "");
    if (!asin || !/^[0-9a-f-]{36}$/i.test(runId)) throw new ApiError("Thiếu lượt hoặc ASIN.", 400);
    const result = await refreshAsinInRun({ teamId: scope.teamId, runId, asin, actorId: scope.actorId });
    const [records, xrayDaily] = await Promise.all([listAsinRecords(scope.teamId, asin), getXrayDaily(asin).catch(() => null)]);
    return Response.json({ ...result, records, xrayDaily });
  } catch (error) {
    if (error instanceof AsinRefreshError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof SellerSpriteFailure) return Response.json({ error: error.message }, { status: 502 });
    return routeErrorResponse(error, "Không crawl lại được ASIN.", 500);
  }
}
