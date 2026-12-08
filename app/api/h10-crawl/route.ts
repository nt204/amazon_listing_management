// Crawl H10 theo 1 ASIN (nút "Crawl H10" ở các màn có cột SV / Org / SP — lib/ppc/h10-asin-crawl.ts).
// POST {asin, marketplace?} → xếp hàng; GET ?asin= → lần crawl gần nhất của ASIN; GET → job của chính người gọi (đang chờ / đang chạy / xong chưa báo);
// PATCH {ids} → đánh dấu đã hiện thông báo.
import { authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { enqueueAsinCrawl, getAsinLastCrawl, listMyAsinCrawls, markAsinCrawlsNotified } from "@/lib/ppc/h10-asin-crawl";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "read"));
    // ?asin=… → lần gần nhất có số liệu H10 cho ASIN đó (hiện cạnh nút Crawl H10)
    const params = new URL(request.url).searchParams;
    const asin = params.get("asin");
    if (asin) {
      return Response.json({ success: true, ...(await getAsinLastCrawl({ asin, marketplace: params.get("marketplace") || undefined })) });
    }
    return Response.json({ success: true, jobs: await listMyAsinCrawls(scope) });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được trạng thái crawl H10.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "write"));
    const body = (await request.json().catch(() => ({}))) as { asin?: unknown; marketplace?: unknown };
    const result = await enqueueAsinCrawl({
      ...scope,
      asin: String(body.asin ?? ""),
      marketplace: typeof body.marketplace === "string" ? body.marketplace : undefined,
    });
    return Response.json({ success: true, ...result });
  } catch (error) {
    return routeErrorResponse(error, "Không xếp được lượt crawl H10.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "read"));
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    await markAsinCrawlsNotified({ ...scope, ids });
    return Response.json({ success: true });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được thông báo crawl H10.", 500);
  }
}
