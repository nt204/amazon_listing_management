// Trạng thái máy quét ngách: hôm nay đã quét bao nhiêu / hạn mức, bao nhiêu ngách có dữ liệu, đang chạy gì, lỗi gần đây.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getScannerSettings } from "@/lib/niche-research/scanner-settings";
import { getScanStatus } from "@/lib/niche-research/watch-store";
import { getH10BackfillOverview } from "@/lib/niche-research/h10-backfill";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const settings = await getScannerSettings();
    // Bảng hàng chờ H10 chưa có (chưa migrate) thì bỏ qua, không làm hỏng cả trang
    const [status, h10Backfill] = await Promise.all([
      getScanStatus(scope.teamId, settings.dailyLimit),
      getH10BackfillOverview().catch(() => null),
    ]);
    return Response.json({ ...status, scannerPaused: settings.paused, h10Backfill });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được trạng thái máy quét.", 500);
  }
}
