// ASIN yêu thích của từng tài khoản (lib/niche-research/favorites.ts).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { clearFavoriteAsins, listFavoriteAsinIds, listFavoriteAsins, setFavoriteAsin } from "@/lib/niche-research/favorites";
import type { NicheResearchRow } from "@/lib/niche-research/types";

export const runtime = "nodejs";

const ASIN_RE = /^[A-Z0-9]{10}$/;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const params = new URL(request.url).searchParams;
    if (params.get("ids") === "1") {
      return Response.json({ asins: await listFavoriteAsinIds(scope.teamId, scope.actorId) });
    }
    return Response.json({ favorites: await listFavoriteAsins(scope.teamId, scope.actorId) });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách yêu thích.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const body = (await readJsonBody(request, 200_000)) as { asin?: unknown; favorite?: unknown; row?: unknown; clear?: unknown };
    if (body.clear === true) {
      const deleted = await clearFavoriteAsins(scope.teamId, scope.actorId);
      return Response.json({ ok: true, deleted });
    }
    const asin = typeof body.asin === "string" ? body.asin.trim().toUpperCase() : "";
    if (!ASIN_RE.test(asin)) throw new ApiError("Mã ASIN không hợp lệ.", 400);
    const favorite = body.favorite !== false;
    if (favorite && (!body.row || typeof body.row !== "object")) {
      throw new ApiError("Thiếu dữ liệu ASIN.", 400);
    }
    await setFavoriteAsin(
      scope.teamId,
      scope.actorId,
      asin,
      favorite,
      favorite ? (body.row as NicheResearchRow) : undefined,
    );
    return Response.json({ ok: true, favorite });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được yêu thích.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const deleted = await clearFavoriteAsins(scope.teamId, scope.actorId);
    return Response.json({ ok: true, deleted });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được danh sách yêu thích.", 500);
  }
}
