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
