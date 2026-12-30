// Lấy mã gọi Helium 10; phiên chết thì tự nhờ Mac mini nạp cookie mới rồi thử lại một lần (agent R&D).
// Đường đi: ghi app setting → mac-crawler/h10_cookie_sync.ts hỏi thấy, lấy file trên Sheet, nạp → lib/helium10-cookie-alert.ts ghi kết quả và nhắn Telegram.
import { getAppSetting, setAppSetting } from "./db";
import { h10RefreshStep, isH10SessionDead, type H10CookieAccount, type H10RefreshRequest } from "./helium10-cookie-retry";
import {
  buildHelium10CookieHeader, getHelium10ApiTokens, getHelium10PlaywrightConfig, parseHelium10Cookies, type Helium10Account,
} from "./helium10-playwright";

const POLL_MS = 4_000;
export const h10RequestKey = (account: H10CookieAccount) => `helium10_cookie_request_${account}`;

async function login(account: Helium10Account) {
  const config = await getHelium10PlaywrightConfig(account);
  const cookies = parseHelium10Cookies(config.cookies);
  try {
    return { cookies, tokens: await getHelium10ApiTokens(buildHelium10CookieHeader(cookies), config.accountId) };
  } catch (error) {
    return { error, updatedAt: config.updatedAt };
  }
}

/** Nhờ nạp lại và chờ. Trả chuỗi rỗng khi đã có cookie mới, ngược lại là lý do. */
async function refresh(account: H10CookieAccount, usedAt: string | undefined): Promise<string> {
  const key = h10RequestKey(account);
  for (let asked = false; ;) {
    // Có người vừa nạp (tay hoặc lượt khác) sau bản mình dùng thì khỏi nhờ
    if ((await getHelium10PlaywrightConfig(account)).updatedAt !== usedAt) return "";
    const request = await getAppSetting<H10RefreshRequest>(key);
    const step = h10RefreshStep(request, Date.now());
    if (step === "ask") {
      if (asked) return "chờ quá lâu";
      asked = true;
      await setAppSetting(key, { at: Date.now(), ...(request?.notified ? { notified: request.notified } : {}) });
      console.log(`  Helium 10 ${account}: phiên đã chết, đang nhờ Mac mini nạp cookie mới`);
    } else if (step === "done") {
      return request?.ok ? "cookie vừa nạp đã chết lại" : request?.error || "không rõ lỗi";
    } else if (step === "dead") {
      return "Mac mini không trả lời";
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

export async function openHelium10Login(account: Helium10Account) {
  const first = await login(account);
  if (first.tokens) return first;
  if (account === "single" || !isH10SessionDead(first.error)) throw first.error;
  const problem = await refresh(account, first.updatedAt).catch((error) => (error instanceof Error ? error.message : String(error)));
  if (problem) throw new Error(`Phiên Helium 10 đã chết (401), tự nạp lại không được: ${problem}`);
  const second = await login(account);
  if (!second.tokens) throw second.error;
  console.log(`  Helium 10 ${account}: đã có cookie mới, chạy tiếp`);
  return second;
}
