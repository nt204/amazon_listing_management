// Trạng thái kết nối của máy quét từ xa, tính theo lần báo về gần nhất (heartbeat).
// Máy quét chạy theo cron mỗi giờ (phút :05) và báo về mỗi lần nhận / trả ngách, kể cả khi không có gì để quét,
// nên lúc nghỉ giữa hai lượt cron (tới ~1 giờ không báo) vẫn là bình thường.
export type ScannerConnection = "connected" | "connecting" | "disconnected";

/** Báo về trong vòng 70 phút (một chu kỳ cron + dư) → đang kết nối bình thường. */
export const CONNECTED_MS = 70 * 60_000;
/** Lỡ một lượt cron (70 phút – 3 giờ) → đang chờ kết nối lại; quá 3 giờ → mất kết nối. */
export const CONNECTING_MS = 3 * 60 * 60_000;

export function scannerConnection(at: string | null | undefined, now = Date.now()): ScannerConnection {
  if (!at) return "disconnected";
  const age = now - Date.parse(at);
  if (!(age <= CONNECTING_MS)) return "disconnected";
  return age <= CONNECTED_MS ? "connected" : "connecting";
}

export const CONNECTION_LABEL: Record<ScannerConnection, string> = {
  connected: "Connected",
  connecting: "Connecting",
  disconnected: "Disconnected",
};
