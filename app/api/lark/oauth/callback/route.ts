// Lark chuyển về đây sau khi người dùng bấm Đồng ý (hoặc Từ chối) trên trang OAuth.
import { LARK_OAUTH_STATE_COOKIE, finishLarkOAuth } from "@/lib/accounting/lark-account-link";
import { larkLinkResultPage } from "@/lib/accounting/lark-link-page";

export const runtime = "nodejs";

function readCookie(request: Request, name: string) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const clearCookie = `${LARK_OAUTH_STATE_COOKIE}=; Path=/api/lark/oauth; Max-Age=0; HttpOnly; SameSite=Lax`;
  if (params.get("error")) {
    return larkLinkResultPage(false, "Bạn đã từ chối trên Lark nên chưa liên kết. Muốn liên kết thì bấm lại link.", 200, clearCookie);
  }
  const code = params.get("code") || "";
  const state = params.get("state") || "";
  if (!code || !state) return larkLinkResultPage(false, "Thiếu thông tin từ Lark. Bấm lại link liên kết.", 400, clearCookie);
  try {
    const result = await finishLarkOAuth({ code, state, cookieState: readCookie(request, LARK_OAUTH_STATE_COOKIE) });
    if (!result.ok) return larkLinkResultPage(false, result.reason, 400, clearCookie);
    return larkLinkResultPage(
      true,
      `Đã liên kết Lark với tài khoản ${result.accountName}. Bot ${result.botName} vừa nhắn riêng cho bạn trên Lark: mở tin nhắn đó để hỏi dữ liệu.`,
      200,
      clearCookie,
    );
  } catch (error) {
    console.error("[LarkOAuthCallback]", error);
    return larkLinkResultPage(false, "Lark không xác nhận được tài khoản. Bấm lại link liên kết, nếu vẫn lỗi thì báo Admin.", 502, clearCookie);
  }
}
