// GET ?store=<id>&niche=&phoi=[&nhap=1] → file Excel SOP R&D của phôi: tab 1 nghiên cứu phôi, tab 2 các ngách cùng phôi trong báo cáo (ngách đang mở đứng đầu, tối đa 20).
import { ApiError, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { latestReport, listReportStores, pendingDraft, phoiFills, reportChoices } from "@/lib/rnd/store-agent/report-store";
import { sopData } from "@/lib/rnd/store-agent/sop-data";
import { sopFile, sopFileName } from "@/lib/rnd/store-agent/sop-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const query = new URL(request.url).searchParams;
    const [storeId, niche, phoi] = ["store", "niche", "phoi"].map((k) => query.get(k)?.trim() ?? "");
    if (!storeId || !niche || !phoi) throw new ApiError("Thiếu store, ngách hoặc phôi.", 400);
    if (!(await listReportStores()).some((s) => s.id === storeId)) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    const report = (query.get("nhap") ? null : await latestReport(storeId)) ?? (await pendingDraft(storeId))?.report;
    const [fills, choices] = report ? await Promise.all([phoiFills(storeId), reportChoices(storeId, report)]) : [[], []];
    const data = report && sopData(report, { niche, phoi }, fills, choices);
    if (!data) throw new ApiError("Báo cáo đã đổi, không còn ý này. Tải lại trang để xem bản mới.", 409);
    return new Response(new Uint8Array(await sopFile(data)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${sopFileName(data)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không xuất được file SOP.");
  }
}
