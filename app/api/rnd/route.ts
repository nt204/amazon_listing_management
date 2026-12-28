// AI R&D theo từng store. GET → danh sách store đã có báo cáo + báo cáo mới nhất của ?store=<id> (mặc định store mới nhất) + quyết định của team + giá vốn, phí FBA team điền + từ khoá nào có ảnh biểu đồ Helium 10.
// POST { storeId, niche, phoi, status: "approved" | "rejected" | null, reason } → team chọn Làm / Bỏ (Bỏ phải có lý do) / rút lại; trả { choices }.
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { parseChoice } from "@/lib/rnd/store-agent/choice";
import { chooseIdea, latestReport, listReportStores, phoiFills, reportChoices, volumeShots } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const stores = await listReportStores();
    const wanted = new URL(request.url).searchParams.get("store");
    const store = wanted ? stores.find((s) => s.id === wanted) : stores[0];
    if (wanted && !store) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    const report = store ? await latestReport(store.id) : null;
    const [choices, fills, shots] = store && report ? await Promise.all([reportChoices(store.id, report), phoiFills(store.id), volumeShots(report)]) : [[], [], {}];
    return Response.json({ stores, storeId: store?.id ?? null, report, choices, fills, shots });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được báo cáo R&D.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const choice = parseChoice(await readJsonBody(request, 20_000));
    if (typeof choice === "string") throw new ApiError(choice, 400);
    if (!(await listReportStores()).some((s) => s.id === choice.storeId)) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    const choices = await chooseIdea(choice, actor);
    if (!choices) throw new ApiError("Báo cáo đã đổi, không còn ý này. Tải lại trang để xem bản mới.", 409);
    return Response.json({ choices });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được quyết định.");
  }
}
