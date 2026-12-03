// Trang "Máy quét" + "Cài đặt" của Nghiên cứu ngách.
// GET → { health, queue, queueTotal, settings }; PUT { settings } → lưu cài đặt máy quét;
// POST { prioritize: ids, on } → đưa ngách lên đầu hàng đợi / bỏ ưu tiên.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getSourceHealth } from "@/lib/niche-research/source-health";
import {
  DEFAULT_SCANNER_SETTINGS,
  getScannerSettings,
  saveScannerSettings,
} from "@/lib/niche-research/scanner-settings";
import { countDueWatchItems, listDueWatchItems, prioritizeWatchItems } from "@/lib/niche-research/watch-store";

export const runtime = "nodejs";

const QUEUE_PREVIEW = 30;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const [health, queue, queueTotal, settings] = await Promise.all([
      getSourceHealth(scope.teamId),
      listDueWatchItems(QUEUE_PREVIEW, scope.teamId),
      countDueWatchItems(scope.teamId),
      getScannerSettings(),
    ]);
    return Response.json({
      health,
      // Không trả teamId về trình duyệt
      queue: queue.map((item) => ({ ...item, teamId: undefined })),
      queueTotal,
      settings,
      defaults: DEFAULT_SCANNER_SETTINGS,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được thông tin máy quét.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request, 10_000)) as { settings?: unknown };
    if (!body.settings || typeof body.settings !== "object") throw new ApiError("Thiếu cài đặt.", 400);
    return Response.json({ settings: await saveScannerSettings(body.settings) });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được cài đặt.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "write"));
    const body = (await readJsonBody(request, 200_000)) as { prioritize?: unknown; on?: unknown };
    const ids = Array.isArray(body.prioritize)
      ? body.prioritize.filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)).slice(0, 2000)
      : [];
    if (ids.length === 0) throw new ApiError("Chưa chọn ngách nào.", 400);
    return Response.json({ changed: await prioritizeWatchItems(scope.teamId, ids, body.on !== false) });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được hàng đợi.", 500);
  }
}
