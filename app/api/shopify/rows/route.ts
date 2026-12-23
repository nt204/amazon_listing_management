import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { parseShopifyFilter } from "@/lib/shopify/request";
import { listShopifyFees, listShopifyRaw, type RawTab } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RAW_TABS: readonly string[] = ["orders", "transactions", "ads", "basecost", "skumap"] satisfies RawTab[];

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "shopify");
    const { params, filter } = parseShopifyFilter(request);
    const tab = params.get("tab") ?? "";
    if (tab !== "fees" && !RAW_TABS.includes(tab)) throw new ApiError("Tab không hợp lệ.", 400);
    const result = tab === "fees"
      ? await listShopifyFees({ ...filter, missingOnly: params.get("missing") === "1" })
      : await listShopifyRaw(tab as RawTab, filter);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được dữ liệu Shopify.", 500);
  }
}
