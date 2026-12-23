import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { listShopifyStores } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "shopify");
    return Response.json({ stores: await listShopifyStores() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách store Shopify.", 500);
  }
}
