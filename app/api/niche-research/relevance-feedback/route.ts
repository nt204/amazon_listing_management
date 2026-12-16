// Nút X "Lạc đề" trên thẻ ASIN ở trang chi tiết ngách + kho đã loại để hoàn tác (lib/niche-research/relevance-feedback.ts).
//   GET    ?runId=…                     → kho đã loại của keyword
//   POST   { runId, asin }              → loại ASIN khỏi ngách (lưu kho, AI học theo)
//   DELETE { runId, asin }              → hoàn tác
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { bumpOverviewDataVersion } from "@/lib/niche-research/overview-version";
import { listOffTopicByUser, markOffTopicByUser, undoOffTopicByUser } from "@/lib/niche-research/relevance-feedback";

export const runtime = "nodejs";

const ASIN_RE = /^[A-Z0-9]{10}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readTarget(request: Request) {
  const body = (await readJsonBody(request, 10_000)) as { runId?: unknown; asin?: unknown };
  const runId = typeof body.runId === "string" ? body.runId : "";
  const asin = typeof body.asin === "string" ? body.asin.trim().toUpperCase() : "";
  if (!UUID_RE.test(runId)) throw new ApiError("Thiếu lượt quét.", 400);
  if (!ASIN_RE.test(asin)) throw new ApiError("Mã ASIN không hợp lệ.", 400);
  return { runId, asin };
}

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const runId = new URL(request.url).searchParams.get("runId") ?? "";
    if (!UUID_RE.test(runId)) throw new ApiError("Thiếu lượt quét.", 400);
    return Response.json({ items: await listOffTopicByUser(scope.teamId, runId) });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được kho đã loại.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const { runId, asin } = await readTarget(request);
    await markOffTopicByUser(scope.teamId, runId, asin, scope.actorId);
    bumpOverviewDataVersion();
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không loại được ASIN.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const { runId, asin } = await readTarget(request);
    await undoOffTopicByUser(scope.teamId, runId, asin);
    bumpOverviewDataVersion();
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không hoàn tác được.", 500);
  }
}
