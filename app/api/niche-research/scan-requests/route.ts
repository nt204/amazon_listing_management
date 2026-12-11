// Hàng chờ quét của ngách người dùng tự thêm (lib/niche-research/scan-requests.ts).
// GET → { requests, queue }; POST { ids } → đưa ngách (id theo dõi) vào hàng chờ; DELETE ?id= → huỷ yêu cầu đang chờ.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { cancelScanRequest, createScanRequests, listScanRequests } from "@/lib/niche-research/scan-requests";
import { listWatchItems } from "@/lib/niche-research/watch-store";

export const runtime = "nodejs";

const MAX_IDS = 500;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    return Response.json(await listScanRequests(scope.teamId));
  } catch (error) {
    return routeErrorResponse(error, "Không tải được hàng chờ quét.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const body = (await readJsonBody(request, 100_000)) as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)) : [];
    if (ids.length === 0) throw new ApiError("Chưa chọn ngách nào.", 400);
    if (ids.length > MAX_IDS) throw new ApiError(`Mỗi lần tối đa ${MAX_IDS} ngách.`, 400);
    // Giữ thứ tự người dùng gửi (thêm trước quét trước); chỉ ngách của team
    const byId = new Map((await listWatchItems(scope.teamId)).map((i) => [i.id, i]));
    const items = ids.flatMap((id) => {
      const item = byId.get(id);
      return item ? [{ id, keyword: item.keyword }] : [];
    });
    const created = await createScanRequests(scope.teamId, items, { id: scope.actorId, name: actor.displayName || scope.actorId });
    return Response.json({ created, already: items.length - created });
  } catch (error) {
    return routeErrorResponse(error, "Không đưa được vào hàng chờ quét.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!UUID_RE.test(id)) throw new ApiError("Thiếu yêu cầu cần huỷ.", 400);
    if (!(await cancelScanRequest(scope.teamId, id))) throw new ApiError("Yêu cầu không còn trong hàng chờ.", 409);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không huỷ được.", 500);
  }
}
