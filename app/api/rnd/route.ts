// AI R&D theo từng store. GET → danh sách store đã có báo cáo + báo cáo mới nhất của ?store=<id> (mặc định store mới nhất) + quyết định của team + giá vốn, phí FBA team điền + từ khoá nào có ảnh biểu đồ Helium 10.
// Store có bản nháp chờ duyệt thì kèm draft { at, note }; ?nhap=1 → report là phần ý mới trong bản nháp.
// POST { storeId, niche, phoi, status: "approved" | "rejected" | null, reason } → team chọn Làm / Bỏ (Bỏ phải có lý do) / rút lại; trả { choices }.
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { parseChoice } from "@/lib/rnd/store-agent/choice";
import { chooseIdea, latestReport, listReportStores, pendingDraft, phoiFills, reportChoices, reviewDates, volumeShots } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const stores = await listReportStores();
    const query = new URL(request.url).searchParams;
    const wanted = query.get("store");
    const store = wanted ? stores.find((s) => s.id === wanted) : stores[0];
    if (wanted && !store) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    const draft = store ? await pendingDraft(store.id) : null;
    const live = store && !(draft && query.get("nhap")) ? await latestReport(store.id) : null;
    // Store mới chỉ có bản nháp thì mở luôn bản nháp
    const report = live ?? draft?.report ?? null;
    const [choices, fills, shots, reviewed] = store && report ? await Promise.all([reportChoices(store.id, report), phoiFills(store.id), volumeShots(report), reviewDates(store.id, report)]) : [[], [], {}, {}];
    return Response.json({ stores, storeId: store?.id ?? null, report, isDraft: !live && !!draft, draft: draft && { at: draft.at, note: draft.note }, choices, fills, shots, reviewed });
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
