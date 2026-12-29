import { authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { syncPrintbelleCosts } from "@/lib/shopify/printbelle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await authorize(request, "write", "shopify");
    const body = (await readJsonBody(request, 4_000).catch(() => ({}))) as { full?: unknown };
    const full = Boolean(body?.full);
    const result = await syncPrintbelleCosts({ full });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không đồng bộ được base cost từ Printbelle.", 500);
  }
}
