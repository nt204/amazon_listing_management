// Xác thực máy quét từ xa (vd nceminipc) gọi API /api/niche-research/worker/*.
// Máy quét gửi "Authorization: Bearer <NICHE_SCANNER_TOKEN>"; token đặt trong .env của server và của máy quét.
// Ngoài ra Cloudflare Access chặn ở rìa — máy quét còn phải gửi Service Token của Cloudflare (CF-Access-Client-*).
import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "../api-guard";
import { getAppSetting, setAppSetting } from "../db";

const HEARTBEAT_KEY = "niche_scanner_heartbeat";
const HEARTBEAT_BY_HOST_KEY = "niche_scanner_heartbeats";

export interface ScannerHeartbeat {
  host: string;
  at: string;
  note: string;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/** Ném 401 nếu thiếu / sai token máy quét. Trả về tên máy (header X-Scanner-Host) để ghi nhịp tim. */
export function authorizeScanner(request: Request): string {
  const expected = process.env.NICHE_SCANNER_TOKEN?.trim();
  if (!expected || expected.length < 24) {
    throw new ApiError("Máy quét từ xa chưa được bật (thiếu NICHE_SCANNER_TOKEN trên server).", 503);
  }
  const given = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  // So sánh băm cùng độ dài, thời gian không đổi → không lộ token qua thời gian phản hồi
  if (!given || !timingSafeEqual(digest(given), digest(expected))) {
    throw new ApiError("Token máy quét không hợp lệ.", 401);
  }
  return (request.headers.get("x-scanner-host") || "máy quét").slice(0, 60);
}

/** Ghi "máy quét còn sống" để màn Quản lý quét hiện lần báo gần nhất. Lỗi ghi không làm hỏng request. */
export async function recordScannerHeartbeat(host: string, note: string) {
  const beat = { host, note: note.slice(0, 200), at: new Date().toISOString() };
  await setAppSetting(HEARTBEAT_KEY, beat).catch(() => {});
  // Từng luồng riêng (main, us1…) để màn Quản lý quét biết luồng nào đang đứng; bỏ luồng im quá 24 giờ
  const all = (await getAppSetting<Record<string, ScannerHeartbeat>>(HEARTBEAT_BY_HOST_KEY).catch(() => null)) ?? {};
  all[host] = beat;
  for (const [key, value] of Object.entries(all)) {
    if (Date.now() - Date.parse(value.at) > 24 * 3_600_000) delete all[key];
  }
  await setAppSetting(HEARTBEAT_BY_HOST_KEY, all).catch(() => {});
}

/** Nhịp tim từng luồng máy quét (host → lần báo gần nhất). */
export async function getScannerHeartbeats(): Promise<ScannerHeartbeat[]> {
  const all = (await getAppSetting<Record<string, ScannerHeartbeat>>(HEARTBEAT_BY_HOST_KEY).catch(() => null)) ?? {};
  return Object.values(all).sort((a, b) => a.host.localeCompare(b.host));
}

export async function getScannerHeartbeat(): Promise<ScannerHeartbeat | null> {
  return getAppSetting<ScannerHeartbeat>(HEARTBEAT_KEY).catch(() => null);
}
