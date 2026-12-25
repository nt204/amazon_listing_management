// AI R&D theo từng store. GET → danh sách store đã có báo cáo + báo cáo mới nhất của ?store=<id> (mặc định store mới nhất).
import { ApiError, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { latestReport, listReportStores } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const stores = await listReportStores();
    const wanted = new URL(request.url).searchParams.get("store");
    const store = wanted ? stores.find((s) => s.id === wanted) : stores[0];
    if (wanted && !store) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    return Response.json({ stores, storeId: store?.id ?? null, report: store ? await latestReport(store.id) : null });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được báo cáo R&D.");
  }
}
