// POST { storeId, phoi, base, fba } → team điền giá vốn về kho và phí FBA cho phôi mới (null = để trống); trả { fills }: mọi số đã điền của store.
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { parseFill } from "@/lib/rnd/store-agent/phoi-fill";
import { listReportStores, savePhoiFill } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const fill = parseFill(await readJsonBody(request, 5_000));
    if (typeof fill === "string") throw new ApiError(fill, 400);
    if (!(await listReportStores()).some((s) => s.id === fill.storeId)) throw new ApiError("Store này chưa có báo cáo R&D.", 404);
    const fills = await savePhoiFill(fill, actor);
    if (!fills) throw new ApiError("Báo cáo đã đổi, phôi này không còn thiếu số. Tải lại trang để xem bản mới.", 409);
    return Response.json({ fills });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được giá vốn.");
  }
}
