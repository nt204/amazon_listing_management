import { ApiError, authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import {
  deleteLaunchedKwSet,
  getLaunchedKwSet,
  searchLaunchedKwSets,
  updateLaunchedKwSet,
  type LaunchedKwPart,
} from "@/lib/ppc/new-camp-db";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

function idParam(request: Request): number {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) throw new ApiError("ID bộ keyword không hợp lệ.", 400);
  return id;
}

/** GET ?query=… tìm bộ keyword đã lên camp (rỗng → mới nhất); GET ?id=… lấy đủ keyword + bid của một bộ. */
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "ppc");
    const params = new URL(request.url).searchParams;
    if (params.has("id")) {
      const set = await getLaunchedKwSet(actor.teamId, idParam(request));
      if (!set) throw new ApiError("Không tìm thấy bộ keyword này.", 404);
      return Response.json({ success: true, data: set }, { headers: NO_STORE });
    }
    const query = (params.get("query") || "").trim().slice(0, 200);
    return Response.json({ success: true, data: await searchLaunchedKwSets(actor.teamId, query) }, { headers: NO_STORE });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được bộ keyword đã lên camp.", 500);
  }
}

/** PATCH ?id=… body { parts: [{ name, keywords[], bids[] }] }: sửa keyword / bid của bộ. */
export async function PATCH(request: Request) {
  try {
    const actor = await authorize(request, "write", "ppc");
    enforceRequestSize(request, 2_000_000);
    const id = idParam(request);
    const body = (await request.json().catch(() => null)) as { parts?: unknown } | null;
    const raw = Array.isArray(body?.parts) ? body.parts : null;
    if (!raw) throw new ApiError("Dữ liệu keyword không hợp lệ.", 400);
    const text = (v: unknown) => (v === undefined || v === null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").trim();
    const parts: LaunchedKwPart[] = [];
    for (const [pi, p] of raw.entries()) {
      const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const kws = Array.isArray(r.keywords) ? r.keywords.map(text) : [];
      const bids = Array.isArray(r.bids) ? r.bids.map(text) : [];
      const rows = kws.map((k, i) => ({ k: k.slice(0, 300), b: bids[i] ?? "" })).filter((x) => x.k);
      if (!rows.length) continue;
      const name = text(r.name).slice(0, 120) || `Part ${String(pi + 1).padStart(2, "0")}`;
      for (const x of rows) {
        if (!(Number.parseFloat(x.b) >= 0.02)) throw new ApiError(`Bid của "${x.k}" (${name}) phải từ 0.02 trở lên.`, 400);
      }
      parts.push({ name, keywords: rows.map((x) => x.k), bids: rows.map((x) => x.b) });
    }
    if (!parts.length) throw new ApiError("Bộ keyword phải còn ít nhất 1 keyword.", 400);
    let set;
    try {
      set = await updateLaunchedKwSet(actor.teamId, id, parts);
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : String(error), 409);
    }
    if (!set) throw new ApiError("Không tìm thấy bộ keyword này.", 404);
    return Response.json({ success: true, data: set }, { headers: NO_STORE });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được bộ keyword.", 500);
  }
}

/** DELETE ?id=…: xoá bộ khỏi danh sách "Đã lên camp" (camp trên Amazon không bị ảnh hưởng). */
export async function DELETE(request: Request) {
  try {
    const actor = await authorize(request, "write", "ppc");
    if (!(await deleteLaunchedKwSet(actor.teamId, idParam(request)))) throw new ApiError("Không tìm thấy bộ keyword này.", 404);
    return Response.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được bộ keyword.", 500);
  }
}
