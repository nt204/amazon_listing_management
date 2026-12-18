// Yêu cầu quét theo Store Amazon (lib/niche-research/store-requests.ts).
// GET ?mine=1 → yêu cầu của tài khoản đang đăng nhập (30 ngày); không có mine → hàng chờ của team. Kèm `unseen`.
// POST { stores: string | string[], mode?: "quick" | "full" } → parse sellerId/URL rồi đưa vào hàng chờ.
// POST { seen: true } → đánh dấu đã xem kết quả; POST { larkNotify: boolean } → bật/tắt báo Lark.
// PATCH { id, pin: true|false } → đưa lên đầu / bỏ ưu tiên ở hàng chờ chung.
// DELETE ?id= → huỷ yêu cầu đang chờ (hoặc ?all=1 để huỷ tất cả yêu cầu đang chờ của mình).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { parseStoreInput, type StoreScanMode } from "@/lib/niche-research/amazon-store";
import { getNicheLarkSetting, setNicheLarkSetting } from "@/lib/niche-research/scan-requests";
import {
  cancelAllWaitingStoreRequests,
  cancelStoreRequest,
  countUnseenStoreRequests,
  createStoreRequests,
  listStoreRequests,
  markStoreRequestsSeen,
  pinStoreRequest,
} from "@/lib/niche-research/store-requests";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";

export const runtime = "nodejs";

const MAX_STORES = 50;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const params = new URL(request.url).searchParams;
    if (params.get("summary") === "unseen") {
      return Response.json({ unseen: await countUnseenStoreRequests(scope.teamId, scope.actorId) });
    }
    const mine = params.get("mine") === "1";
    const [list, unseen, lark] = await Promise.all([
      listStoreRequests(scope.teamId, { actorId: scope.actorId, mine, others: params.get("others") === "1" }),
      countUnseenStoreRequests(scope.teamId, scope.actorId),
      getNicheLarkSetting(scope.teamId, scope.actorId),
    ]);
    return Response.json({ ...list, unseen, lark });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách quét Store.", 500);
  }
}

function parseStores(raw: unknown): Array<{ sellerId: string; storeUrl: string }> {
  const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((v) => (typeof v === "string" ? v.split(/[\n,;]+/) : []));
  const seen = new Set<string>();
  const out: Array<{ sellerId: string; storeUrl: string }> = [];
  for (const part of parts) {
    const parsed = parseStoreInput(part);
    if (!parsed || seen.has(parsed.sellerId)) continue;
    seen.add(parsed.sellerId);
    out.push(parsed);
  }
  return out;
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const actorRef = { id: scope.actorId, name: actor.displayName || scope.actorId };
    const body = (await readJsonBody(request, 100_000)) as {
      stores?: unknown;
      mode?: unknown;
      expandVariations?: unknown;
      seen?: unknown;
      larkNotify?: unknown;
    };

    if (typeof body.larkNotify === "boolean") {
      await setNicheLarkSetting(scope.teamId, scope.actorId, body.larkNotify);
      return Response.json({ ok: true, larkNotify: body.larkNotify });
    }
    if (body.seen === true) {
      return Response.json({ seen: await markStoreRequestsSeen(scope.teamId, scope.actorId) });
    }

    const stores = parseStores(body.stores);
    if (stores.length === 0) {
      throw new ApiError("Nhập ít nhất một link Store (/stores/.../page/..., ?me=..., ?seller=...) hoặc mã Seller ID hợp lệ.", 400);
    }
    if (stores.length > MAX_STORES) {
      throw new ApiError(`Mỗi lần gửi tối đa ${MAX_STORES} Store.`, 400);
    }
    const mode: StoreScanMode = body.mode === "full" ? "full" : "quick";
    const { created, batchId } = await createStoreRequests(
      scope.teamId,
      stores.map((s) => ({ ...s, mode })),
      actorRef,
      { expandVariations: body.expandVariations === true },
    );
    return Response.json({ created, already: stores.length - created, batchId });
  } catch (error) {
    return routeErrorResponse(error, "Không đưa được Store vào hàng chờ quét.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const body = (await readJsonBody(request, 10_000)) as { id?: unknown; pin?: unknown };
    const id = typeof body.id === "string" && UUID_RE.test(body.id) ? body.id : null;
    if (!id) throw new ApiError("Thiếu yêu cầu.", 400);
    if (typeof body.pin === "boolean") {
      if (!(await pinStoreRequest(scope.teamId, id, body.pin))) {
        throw new ApiError("Yêu cầu không còn trong hàng chờ.", 409);
      }
      return Response.json({ ok: true });
    }
    throw new ApiError("Không rõ thao tác.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được yêu cầu.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const params = new URL(request.url).searchParams;
    if (params.get("all") === "1") {
      return Response.json({ cancelled: await cancelAllWaitingStoreRequests(scope.teamId, scope.actorId) });
    }
    const id = params.get("id");
    if (!id || !UUID_RE.test(id)) throw new ApiError("Thiếu id yêu cầu.", 400);
    if (!(await cancelStoreRequest(scope.teamId, scope.actorId, id))) {
      throw new ApiError("Yêu cầu đã bắt đầu quét hoặc không còn chờ.", 409);
    }
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không huỷ được yêu cầu.", 500);
  }
}
