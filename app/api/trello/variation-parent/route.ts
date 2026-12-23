import { NextRequest, NextResponse } from "next/server";
import { authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getVariationParentSkus } from "@/lib/db";

export const runtime = "nodejs";

/** GET ?cards=id1,id2 → các parent SKU mà những thẻ này đã được listing vào. */
export async function GET(request: NextRequest) {
  try {
    const { teamId } = dataScope(await authorize(request, "read"));
    const cardIds = (request.nextUrl.searchParams.get("cards") || "").split(",").filter(Boolean).slice(0, 200);
    return NextResponse.json({ parentSkus: await getVariationParentSkus(teamId, cardIds) });
  } catch (error) {
    return routeErrorResponse(error, "Không thể tìm parent cũ của thẻ.", 500);
  }
}
