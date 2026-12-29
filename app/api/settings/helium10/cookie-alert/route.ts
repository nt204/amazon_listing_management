// Mac mini (mac-crawler/h10_cookie_sync.ts) báo kết quả tự thay cookie Helium 10 và lấy lượt bấm "Thử lại" trên Telegram.
import { authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { resolveH10CookieAlert, sendH10CookieFailure, takeH10CookieRetries } from "@/lib/helium10-cookie-alert";
import { isH10CookieAccount } from "@/lib/helium10-cookie-retry";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    await authorize(request, "write");
    const body = (await readJsonBody(request, 10_000)) as {
      action?: string;
      account?: string;
      error?: string;
      note?: string;
      retried?: boolean;
      notify?: boolean;
    } | null;

    if (body?.action === "take-retries") return Response.json({ accounts: await takeH10CookieRetries() });

    if (!isH10CookieAccount(body?.account)) return Response.json({ error: "Tài khoản H10 không hợp lệ." }, { status: 400 });
    if (body.action === "ok") {
      await resolveH10CookieAlert(body.account, body.notify === true);
      return Response.json({ ok: true });
    }
    if (body.action === "failed") {
      const error = String(body.error || "không rõ lỗi");
      return Response.json(await sendH10CookieFailure(body.account, error, String(body.note || ""), body.retried === true));
    }
    return Response.json({ error: "Thao tác không hợp lệ." }, { status: 400 });
  } catch (error) {
    return routeErrorResponse(error, "Không gửi được tin báo cookie Helium 10.", 500);
  }
}
