import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { getShopifyDaily } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "shopify");
    return Response.json(await getShopifyDaily(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được số liệu Shopify.", 500);
  }
}
