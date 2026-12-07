import { authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { getLauncherName, saveLauncherName } from "@/lib/ppc/user-launch-settings";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/** GET: { launcherName } — tên "Người làm" đã lưu của tài khoản đang đăng nhập ("" nếu chưa lưu). */
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "ppc");
    return Response.json({ success: true, launcherName: await getLauncherName(actor.teamId, actor.userId) }, { headers: NO_STORE });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tên người làm.", 500);
  }
}

/** PUT body { launcherName }: lưu tên "Người làm" cho tài khoản đang đăng nhập. */
export async function PUT(request: Request) {
  try {
    enforceRequestSize(request, 10_000);
    const actor = await authorize(request, "read", "ppc");
    const body = await request.json().catch(() => ({}));
    const launcherName = await saveLauncherName(actor.teamId, actor.userId, String(body?.launcherName ?? ""));
    return Response.json({ success: true, launcherName }, { headers: NO_STORE });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được tên người làm.", 500);
  }
}
