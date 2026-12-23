import { ApiError, authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { importShopifyFile } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write", "shopify");
    enforceRequestSize(request, 25_000_000);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError("Chưa chọn file.", 400);
    const counts = await importShopifyFile(file, Number(form.get("store_id")), actor.email || actor.userId);
    return Response.json({ counts });
  } catch (error) {
    return routeErrorResponse(error, "Không nạp được file Shopify.", 500);
  }
}
