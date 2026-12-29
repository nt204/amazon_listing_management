// POST { storeId, at, action: "approve" | "discard", reason } → duyệt bản nháp AI R&D (gộp vào bản đang dùng) hoặc bỏ (mọi ý mới ghi là team đã bỏ, kèm lý do).
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { parseDraftAction } from "@/lib/rnd/store-agent/draft";
import { settleDraft } from "@/lib/rnd/store-agent/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const action = parseDraftAction(await readJsonBody(request, 5_000));
    if (typeof action === "string") throw new ApiError(action, 400);
    if (!(await settleDraft(action, actor))) throw new ApiError("Bản nháp đã đổi hoặc đã có người xử lý. Tải lại trang để xem.", 409);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được quyết định.");
  }
}
