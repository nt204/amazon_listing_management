import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { getLarkBotName, sendLarkTextNotification } from "@/lib/lark-notifications";
import { listActorLarkStores } from "@/lib/ppc/store-user-access";

// Liên kết tài khoản Lark ↔ NCE Hub bằng Lark OAuth ("Đăng nhập bằng Lark").
// Web biết chắc ai đang đăng nhập NCE Hub; Lark trả về open_id thật của người bấm Đồng ý.
// → Không ai gắn được Lark của mình vào tài khoản người khác (cú pháp cũ "kết nối <email>" cho phép điều đó),
//   và ai bấm link thì chỉ liên kết Lark của chính người đó.
// Docs: https://open.larksuite.com/document/common-capabilities/sso/api/obtain-oauth-code
//       https://open.larksuite.com/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/get-user-access-token
//       https://open.larksuite.com/document/uAjLw4CM/ukTMukTMukTM/reference/authen-v1/user_info/get

const STATE_TTL_MINUTES = 10;
export const LARK_OAUTH_STATE_COOKIE = "lark_oauth_state";
export const LARK_OAUTH_RETURN_COOKIE = "lark_oauth_return";

/** Chỉ nhận đường dẫn nội bộ ("/..."), chặn chuyển sang trang ngoài ("//evil.com", "/\\evil.com"). */
export function safeReturnPath(value: string | null | undefined): string {
  const path = (value || "").trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\") || path.length > 500) return "/";
  if (path.startsWith("/lark/") || path.startsWith("/api/")) return "/";
  return path;
}

/** Trang quay về sau khi liên kết xong, kèm ?lark=linked để web hiện thông báo. */
export function linkedReturnUrl(returnPath: string) {
  const url = new URL(safeReturnPath(returnPath), appBaseUrl());
  url.searchParams.set("lark", "linked");
  return `${url.pathname}${url.search}${url.hash}`;
}

const LARK_AUTHORIZE_URL = "https://accounts.larksuite.com/open-apis/authen/v1/authorize";
const LARK_TOKEN_URL = "https://open.larksuite.com/open-apis/authen/v2/oauth/token";
const LARK_USER_INFO_URL = "https://open.larksuite.com/open-apis/authen/v1/user_info";

export function appBaseUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    (process.env.NODE_ENV === "production" ? "https://ncehub.net" : "http://localhost:2411")
  ).replace(/\/+$/, "");
}

/** Link gửi cho người dùng: bấm là sang Lark đồng ý rồi tự liên kết. */
export function larkConnectUrl() {
  return `${appBaseUrl()}/lark/connect`;
}

function callbackUrl() {
  return `${appBaseUrl()}/api/lark/oauth/callback`;
}

function larkAppCredentials() {
  const appId = process.env.LARK_APP_ID?.trim();
  const appSecret = process.env.LARK_APP_SECRET?.trim();
  if (!appId || !appSecret) throw new Error("Thiếu LARK_APP_ID / LARK_APP_SECRET.");
  return { appId, appSecret };
}

export function larkLinkInstructions() {
  return [
    "⚠️ Tài khoản Lark của bạn chưa liên kết với NCE Hub.",
    "",
    "👉 Bấm link dưới đây, đăng nhập NCE Hub nếu được hỏi, rồi bấm Đồng ý trên Lark:",
    larkConnectUrl(),
    "",
    "Liên kết xong, quay lại đây hỏi bình thường.",
  ].join("\n");
}

/** Bắt đầu OAuth cho tài khoản đang đăng nhập: trả về URL trang đồng ý của Lark và state (đặt vào cookie). */
export async function startLarkOAuth(teamId: string, actorId: string) {
  const { appId } = larkAppCredentials();
  const state = crypto.randomUUID().replace(/-/g, "");
  const sql = await getDatabaseClient();
  await sql`DELETE FROM lark_oauth_states WHERE expires_at < NOW() - INTERVAL '1 day'`;
  await sql`
    INSERT INTO lark_oauth_states (state, team_id, actor_id, expires_at)
    VALUES (${state}, ${teamId}, ${actorId}, NOW() + ${STATE_TTL_MINUTES} * INTERVAL '1 minute')
  `;
  const url = new URL(LARK_AUTHORIZE_URL);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", callbackUrl());
  url.searchParams.set("state", state);
  return { url: url.toString(), state, maxAgeSeconds: STATE_TTL_MINUTES * 60 };
}

async function exchangeCodeForOpenId(code: string): Promise<string> {
  const { appId, appSecret } = larkAppCredentials();
  const tokenResponse = await fetch(LARK_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: appId,
      client_secret: appSecret,
      code,
      redirect_uri: callbackUrl(),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const token = (await tokenResponse.json().catch(() => ({}))) as {
    code?: number; access_token?: string; error?: string; error_description?: string;
  };
  if (!tokenResponse.ok || token.code || !token.access_token) {
    throw new Error(`Lark không cấp token (${token.code ?? tokenResponse.status}: ${token.error_description || token.error || "unknown"}).`);
  }

  const userResponse = await fetch(LARK_USER_INFO_URL, {
    headers: { authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(15_000),
  });
  const user = (await userResponse.json().catch(() => ({}))) as { code?: number; msg?: string; data?: { open_id?: string } };
  const openId = user.data?.open_id;
  if (!userResponse.ok || user.code || !openId) {
    throw new Error(`Không đọc được tài khoản Lark (${user.code ?? userResponse.status}: ${user.msg || "unknown"}).`);
  }
  return openId;
}

/**
 * Lark gọi lại sau khi người dùng bấm Đồng ý. `cookieState` phải khớp `state` (chặn giả mạo từ trình duyệt khác).
 * Trả về tài khoản đã liên kết, hoặc lỗi để hiện cho người dùng.
 */
export async function finishLarkOAuth(input: { code: string; state: string; cookieState: string | undefined }) {
  if (!/^[a-f0-9]{32}$/.test(input.state) || input.cookieState !== input.state) {
    return { ok: false as const, reason: "Phiên liên kết không hợp lệ. Mở lại link liên kết và thử lại." };
  }
  const sql = await getDatabaseClient();
  const claimed = await sql<Array<{ team_id: string; actor_id: string }>>`
    UPDATE lark_oauth_states SET used_at = NOW()
    WHERE state = ${input.state} AND used_at IS NULL AND expires_at > NOW()
    RETURNING team_id, actor_id
  `;
  const owner = claimed[0];
  if (!owner) return { ok: false as const, reason: "Link liên kết đã hết hạn hoặc đã dùng. Mở lại link và thử lại." };

  const openId = await exchangeCodeForOpenId(input.code);
  await linkLarkOpenId(owner.team_id, owner.actor_id, openId);
  await sql`UPDATE lark_oauth_states SET linked_open_id = ${openId} WHERE state = ${input.state}`;
  const users = await sql<Array<{ display_name: string; username: string }>>`
    SELECT display_name, username FROM app_users WHERE team_id = ${owner.team_id} AND user_id = ${owner.actor_id} LIMIT 1
  `;
  const accountName = users[0]?.display_name || users[0]?.username || owner.actor_id;
  // Bot nhắn riêng báo liên kết thành công (lỗi gửi không làm hỏng việc liên kết).
  await sendLinkedConfirmation(owner.team_id, owner.actor_id, openId, accountName).catch((error) => {
    console.error("[LarkOAuth] Không gửi được tin báo liên kết:", error);
  });
  return { ok: true as const, accountName, botName: await getLarkBotName() };
}

async function sendLinkedConfirmation(teamId: string, actorId: string, openId: string, accountName: string) {
  const stores = await listActorLarkStores(teamId, actorId);
  const storeLine = stores.length > 0
    ? `Store bạn được hỏi đáp: ${stores.map((store) => store.name).join(", ")}.`
    : "Bạn chưa được cấp store nào để hỏi đáp. Nhờ Admin tích cột Hỏi đáp trong bảng Phân quyền Store.";
  await sendLarkTextNotification(
    [`✅ Đã liên kết Lark với tài khoản NCE Hub: ${accountName}.`, storeLine, "", `Từ giờ hỏi dữ liệu thì nhắn ngay tại đây, cho bot ${await getLarkBotName()}.`].join("\n"),
    { receiveId: openId, receiveIdType: "open_id" },
  );
}

/** Huỷ liên kết: xoá địa chỉ Lark của tài khoản này (bot không nhận ra nữa, không gửi thông báo cá nhân). */
export async function unlinkLark(teamId: string, actorId: string) {
  const sql = await getDatabaseClient();
  await sql`DELETE FROM lark_user_connections WHERE team_id = ${teamId} AND actor_id = ${actorId}`;
}

/** Một Lark ↔ một tài khoản: liên kết cũ của open_id này ở tài khoản khác bị tắt. */
export async function linkLarkOpenId(teamId: string, actorId: string, openId: string) {
  const sql = await getDatabaseClient();
  await sql.begin(async (tx) => {
    await tx`
      UPDATE lark_user_connections SET enabled = FALSE, updated_at = NOW()
      WHERE receive_id = ${openId} AND receive_id_type IN ('open_id', 'user_id')
        AND NOT (team_id = ${teamId} AND actor_id = ${actorId})
    `;
    await tx`
      INSERT INTO lark_user_connections (team_id, actor_id, receive_id, receive_id_type, enabled, updated_at)
      VALUES (${teamId}, ${actorId}, ${openId}, 'open_id', TRUE, NOW())
      ON CONFLICT (team_id, actor_id) DO UPDATE SET
        receive_id = EXCLUDED.receive_id,
        receive_id_type = EXCLUDED.receive_id_type,
        enabled = TRUE,
        updated_at = NOW()
    `;
  });
}
