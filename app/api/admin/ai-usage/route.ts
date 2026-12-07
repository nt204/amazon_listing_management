// Admin: đã dùng / còn lại của CheapKeyAI (tài khoản + từng key đang cấu hình). Chỉ admin.
import { getAiUsageReport } from "@/lib/admin/cheapkeyai-usage";
import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    if (actor.role !== "admin") throw new ApiError("Bạn không có quyền xem chi phí AI.", 403);
    return Response.json(await getAiUsageReport(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được số dư CheapKeyAI.");
  }
}
