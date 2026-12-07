// Lark chuyển về đây sau khi người dùng bấm Đồng ý (hoặc Từ chối) trên trang OAuth.
import {
  LARK_OAUTH_RETURN_COOKIE,
  LARK_OAUTH_STATE_COOKIE,
  finishLarkOAuth,
  linkedReturnUrl,
} from "@/lib/accounting/lark-account-link";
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
  const clearReturnCookie = `${LARK_OAUTH_RETURN_COOKIE}=; Path=/api/lark/oauth; Max-Age=0; HttpOnly; SameSite=Lax`;
  if (params.get("error")) {
    return larkLinkResultPage(false, "Bạn đã từ chối trên Lark nên chưa liên kết. Muốn liên kết thì bấm lại link.", 200, clearCookie);
  }
  const code = params.get("code") || "";
  const state = params.get("state") || "";
  if (!code || !state) return larkLinkResultPage(false, "Thiếu thông tin từ Lark. Bấm lại link liên kết.", 400, clearCookie);
  try {
    const result = await finishLarkOAuth({ code, state, cookieState: readCookie(request, LARK_OAUTH_STATE_COOKIE) });
    if (!result.ok) return larkLinkResultPage(false, result.reason, 400, clearCookie);
    // Thành công: quay về trang đang mở lúc bấm Liên kết (mặc định trang chủ); web hiện thông báo từ ?lark=linked.
    const returnCookie = readCookie(request, LARK_OAUTH_RETURN_COOKIE);
    const headers = new Headers({ location: linkedReturnUrl(returnCookie ? decodeURIComponent(returnCookie) : "/"), "cache-control": "no-store" });
    headers.append("set-cookie", clearCookie);
    headers.append("set-cookie", clearReturnCookie);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("[LarkOAuthCallback]", error);
    return larkLinkResultPage(false, "Lark không xác nhận được tài khoản. Bấm lại link liên kết, nếu vẫn lỗi thì báo Admin.", 502, clearCookie);
  }
}
