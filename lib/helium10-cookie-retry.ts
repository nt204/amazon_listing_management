// Dữ liệu nút "Thử lại" của tin báo lỗi cookie Helium 10 (thuần, không DB) — test: tests/h10-cookie-sync.test.ts

export type H10CookieAccount = "bulk" | "xray";

export const H10_COOKIE_LABELS: Record<H10CookieAccount, string> = {
  bulk: "H10 crawl chính",
  xray: "H10 crawl ngách theo yêu cầu",
};

/** Nút chỉ dùng được trong 3 tiếng kể từ lúc gửi tin. */
export const H10_RETRY_TTL_MS = 3 * 60 * 60 * 1000;

export const H10_RETRY_PREFIX = "h10retry:";

export function isH10CookieAccount(value: unknown): value is H10CookieAccount {
  return value === "bulk" || value === "xray";
}

export function buildH10RetryData(account: H10CookieAccount, sentAtMs: number): string {
  return `${H10_RETRY_PREFIX}${account}:${Math.floor(sentAtMs / 1000)}`;
}

export function parseH10RetryData(data: string, nowMs: number): { account: H10CookieAccount; expired: boolean } | null {
  const m = data.match(/^h10retry:(bulk|xray):(\d{1,12})$/);
  if (!m) return null;
  return { account: m[1] as H10CookieAccount, expired: nowMs - Number(m[2]) * 1000 > H10_RETRY_TTL_MS };
}

/* ------------------------------------------------ Agent R&D gặp phiên chết, tự nhờ Mac mini nạp lại */

/** Một lượt nhờ nạp lại, lưu ở app setting `helium10_cookie_request_<account>`. */
export interface H10RefreshRequest {
  /** Lúc agent nhờ. */
  at?: number;
  /** Lúc Mac mini nhận việc. */
  takenAt?: number;
  /** Lúc có kết quả. */
  doneAt?: number;
  ok?: boolean;
  error?: string;
  /** Lỗi đã nhắn gần nhất, để cùng một file chết không nhắn lại. */
  notified?: { error: string; at: number };
}

/** Quá mốc này chưa ai nhận thì coi như Mac mini tắt; lượt cũ hơn thì Mac mini cũng không nhận nữa. */
export const H10_REFRESH_PICKUP_MS = 90 * 1000;
/** Nhận rồi mà quá mốc này chưa xong thì thôi chờ (Chrome tải hai file, mỗi file tối đa 1 phút). */
export const H10_REFRESH_RUN_MS = 4 * 60 * 1000;
/** Hai lượt nhờ của một tài khoản cách nhau ít nhất chừng này, để không mở Chrome liên tục với file đã chết. */
export const H10_REFRESH_GAP_MS = 30 * 60 * 1000;
/** Cùng một lỗi thì tối đa một tin trong khoảng này. */
export const H10_REFRESH_QUIET_MS = 12 * 60 * 60 * 1000;

/** ask: nhờ lượt mới · wait: đang có lượt chạy, chờ chung · done: lượt gần đây đã có kết quả · dead: không ai nhận hoặc chạy quá lâu. */
export function h10RefreshStep(request: H10RefreshRequest | null, nowMs: number): "ask" | "wait" | "done" | "dead" {
  if (!request?.at || nowMs - request.at >= H10_REFRESH_GAP_MS) return "ask";
  if (request.doneAt) return "done";
  if (request.takenAt) return nowMs - request.takenAt < H10_REFRESH_RUN_MS ? "wait" : "dead";
  return nowMs - request.at < H10_REFRESH_PICKUP_MS ? "wait" : "dead";
}

export function canTakeH10Refresh(request: H10RefreshRequest | null, nowMs: number): boolean {
  return Boolean(request?.at && !request.takenAt && !request.doneAt && nowMs - request.at < H10_REFRESH_PICKUP_MS);
}

export function shouldNotifyH10Refresh(request: H10RefreshRequest | null, error: string, nowMs: number): boolean {
  const last = request?.notified;
  return !last || last.error !== error || nowMs - last.at >= H10_REFRESH_QUIET_MS;
}

/** Lỗi do phiên đăng nhập chết (khác 429 là bị chặn vì gọi nhiều). */
export function isH10SessionDead(error: unknown): boolean {
  return /site token request failed with status 40[13]|Không thể trích xuất token API Helium 10/.test(String(error));
}
