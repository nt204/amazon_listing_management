// Link "Liên kết Lark": tài khoản NCE Hub đang đăng nhập → sang trang đồng ý của Lark.
// Lark quay về /api/lark/oauth/callback. Xem lib/accounting/lark-account-link.ts.
import { authorize } from "@/lib/api-guard";
import { LARK_OAUTH_STATE_COOKIE, startLarkOAuth } from "@/lib/accounting/lark-account-link";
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
    return new Response(null, {
      status: 302,
      headers: {
        location: url,
        // Lax: cookie vẫn được gửi khi Lark chuyển trình duyệt quay về callback.
        "set-cookie": `${LARK_OAUTH_STATE_COOKIE}=${state}; Path=/api/lark/oauth; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    console.error("[LarkConnect]", error);
    return larkLinkResultPage(false, "Chưa mở được trang liên kết Lark. Thử lại sau hoặc báo Admin.", 500);
  }
}
