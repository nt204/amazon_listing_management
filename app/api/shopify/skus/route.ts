import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { parseShopifyFilter } from "@/lib/shopify/request";
import { getShopifySkuReport } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "shopify");
    const { filter } = parseShopifyFilter(request);
    return Response.json({ rows: await getShopifySkuReport(filter) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được báo cáo SKU Shopify.", 500);
  }
}
