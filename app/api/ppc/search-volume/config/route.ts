// app/api/ppc/search-volume/config/route.ts
// Cấu hình crawl Helium 10 rank/SV cho PPC (Admin → H10): store, ngưỡng spend 30 ngày, chu kỳ kéo lại, chỉ ads đang bật.
import { authorize, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getH10RankCrawlConfig, saveH10RankCrawlConfig } from "@/lib/ppc/search-volume";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "ppc");
    return Response.json({ success: true, data: await getH10RankCrawlConfig() });
  } catch (error) {
    return routeErrorResponse(error, "Không đọc được cấu hình crawl Helium 10.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "write", "ppc"));
    const config = await saveH10RankCrawlConfig(scope.teamId, await readJsonBody(request));
    return Response.json({ success: true, message: "Đã lưu cấu hình crawl Helium 10.", data: config });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được cấu hình crawl Helium 10.", 500);
  }
}
