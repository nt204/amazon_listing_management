// Link "Liên kết Lark": tài khoản NCE Hub đang đăng nhập → sang trang đồng ý của Lark.
// Lark quay về /api/lark/oauth/callback. Xem lib/accounting/lark-account-link.ts.
import { authorize } from "@/lib/api-guard";
import {
  LARK_OAUTH_RETURN_COOKIE,
  LARK_OAUTH_STATE_COOKIE,
  safeReturnPath,
  startLarkOAuth,
} from "@/lib/accounting/lark-account-link";
import { larkLinkResultPage } from "@/lib/accounting/lark-link-page";

export const runtime = "nodejs";

export async function GET(request: Request) {
  let actor;
  try {
    actor = await authorize(request, "read");
  } catch {
    // Chưa đăng nhập: về trang chủ để đăng nhập, rồi bấm lại link.
    return larkLinkResultPage(false, "Bạn chưa đăng nhập NCE Hub. Mở NCE Hub, đăng nhập, rồi bấm lại link liên kết.", 401);
  }
  try {
    const { url, state, maxAgeSeconds } = await startLarkOAuth(actor.teamId, actor.userId);
    const secure = new URL(request.url).protocol === "https:" || process.env.NODE_ENV === "production";
    // Lax: cookie vẫn được gửi khi Lark chuyển trình duyệt quay về callback.
    const cookieAttrs = `Path=/api/lark/oauth; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
    // ?return=/đường-dẫn: trang đang mở khi bấm Liên kết → liên kết xong quay lại đó.
    const returnPath = safeReturnPath(new URL(request.url).searchParams.get("return"));
    const headers = new Headers({ location: url, "cache-control": "no-store" });
    headers.append("set-cookie", `${LARK_OAUTH_STATE_COOKIE}=${state}; ${cookieAttrs}`);
    headers.append("set-cookie", `${LARK_OAUTH_RETURN_COOKIE}=${encodeURIComponent(returnPath)}; ${cookieAttrs}`);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("[LarkConnect]", error);
    return larkLinkResultPage(false, "Chưa mở được trang liên kết Lark. Thử lại sau hoặc báo Admin.", 500);
  }
}
