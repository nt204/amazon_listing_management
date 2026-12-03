// Trạng thái máy quét ngách: hôm nay đã quét bao nhiêu / hạn mức, bao nhiêu ngách có dữ liệu, đang chạy gì, lỗi gần đây.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getScannerSettings } from "@/lib/niche-research/scanner-settings";
import { getScanStatus } from "@/lib/niche-research/watch-store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const settings = await getScannerSettings();
    return Response.json({ ...(await getScanStatus(scope.teamId, settings.dailyLimit)), scannerPaused: settings.paused });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được trạng thái máy quét.", 500);
  }
}
