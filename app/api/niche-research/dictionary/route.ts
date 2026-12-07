// Từ điển của Nghiên cứu ngách: ngách (niche_taxonomy) + phôi (Accounting + phôi tự thêm).
// GET → { niches, productTypes }.
// POST { niches: { group, names } } → thêm ngách vào nhóm; POST { productTypes: string[] } → thêm phôi.
// DELETE { nicheIds?: number[], productTypes?: string[] } → xoá mục tự thêm (mục có sẵn không xoá được).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import {
  addDictionaryNiches,
  addProductTypes,
  deleteDictionaryNiches,
  deleteProductTypes,
  listDictionaryNiches,
  listDictionaryProductTypes,
} from "@/lib/niche-research/dictionary";

export const runtime = "nodejs";

const MAX_ITEMS = 2000;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, MAX_ITEMS + 1) : [];

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const [niches, productTypes] = await Promise.all([listDictionaryNiches(), listDictionaryProductTypes()]);
    return Response.json({ niches, productTypes });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được từ điển.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const actorName = actor.displayName || actor.userId;
    const body = (await readJsonBody(request, 200_000)) as {
      niches?: { group?: unknown; names?: unknown };
      productTypes?: unknown;
    };
    if (body.niches) {
      const group = typeof body.niches.group === "string" ? body.niches.group : "";
      const names = strings(body.niches.names);
      if (!group.trim()) throw new ApiError("Chọn hoặc nhập nhóm cho ngách.", 400);
      if (names.length === 0) throw new ApiError("Nhập ít nhất một ngách.", 400);
      if (names.length > MAX_ITEMS) throw new ApiError(`Mỗi lần thêm tối đa ${MAX_ITEMS} ngách.`, 400);
      return Response.json({ added: await addDictionaryNiches(group, names, actorName) });
    }
    const types = strings(body.productTypes);
    if (types.length === 0) throw new ApiError("Nhập ít nhất một phôi.", 400);
    if (types.length > MAX_ITEMS) throw new ApiError(`Mỗi lần thêm tối đa ${MAX_ITEMS} phôi.`, 400);
    return Response.json({ added: await addProductTypes(types, actorName) });
  } catch (error) {
    return routeErrorResponse(error, "Không thêm được vào từ điển.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request, 200_000)) as { nicheIds?: unknown; productTypes?: unknown };
    const ids = Array.isArray(body.nicheIds)
      ? body.nicheIds.filter((v): v is number => Number.isInteger(v)).slice(0, MAX_ITEMS)
      : [];
    const removed = (await deleteDictionaryNiches(ids)) + (await deleteProductTypes(strings(body.productTypes).slice(0, MAX_ITEMS)));
    return Response.json({ removed });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được.", 500);
  }
}
