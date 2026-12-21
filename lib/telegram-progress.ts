// Báo tiến độ từ SERVER vào cùng nhóm/topic Telegram với bot tiến độ crawler của Mac mini
// (PPC_TELEGRAM_BOT_TOKEN / _CHAT_ID / _TOPIC_ID / _PROXY_URL — cùng bộ biến với sync_r2.py).
// Dùng để đóng vòng "Mac đẩy R2 → server nạp DB": Mac báo "đã bàn giao", server báo "nạp xong/lỗi".
// Không bao giờ ném lỗi: chưa cấu hình hoặc gửi hỏng thì chỉ ghi log, không làm hỏng job nạp.
// Chỉ máy production gửi (máy dev/Mac không có token này trong .env hoặc bị chặn bằng PPC_TELEGRAM_PROGRESS=off).

export function escapeTelegramHtml(value: string): string {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function shortTelegramError(error: unknown, max = 160): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const oneLine = raw.replace(/\s+/g, " ").trim();
  return escapeTelegramHtml(oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine) || "không rõ lỗi";
}

export async function sendProgressTelegram(html: string): Promise<boolean> {
  const token = process.env.PPC_TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.PPC_TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId || process.env.PPC_TELEGRAM_PROGRESS === "off" || process.platform === "darwin") return false;
  const topicId = process.env.PPC_TELEGRAM_TOPIC_ID?.trim();
  const base = (process.env.PPC_TELEGRAM_PROXY_URL?.trim() || "https://api.telegram.org").replace(/\/+$/, "");
  try {
    const response = await fetch(`${base}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: html.slice(0, 3900),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(topicId ? { message_thread_id: Number(topicId) } : {}),
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) console.warn(`[telegram-progress] HTTP ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
    return response.ok;
  } catch (error) {
    console.warn("[telegram-progress] Gửi lỗi:", error instanceof Error ? error.message : error);
    return false;
  }
}

/** Server nạp xong 1 đợt crawl PPC. */
export function notifyIngestionDone(params: { batchDate?: string | null; storeNames?: string[] | null; files: number }) {
  const stores = (params.storeNames || []).map(escapeTelegramHtml).join(", ");
  return sendProgressTelegram(
    [`📥 <b>Server nạp PPC xong</b>${params.batchDate ? ` · ${escapeTelegramHtml(String(params.batchDate).slice(0, 10))}` : ""}`,
      `${params.files} file${stores ? ` · ${stores}` : ""}`].join("\n"),
  );
}

/** Server nạp 1 đợt crawl PPC lỗi hẳn (đã hết lượt retry). */
export function notifyIngestionFailed(params: { batchDate?: string | null; storeNames?: string[] | null; error: unknown; attempts: number }) {
  const stores = (params.storeNames || []).map(escapeTelegramHtml).join(", ");
  return sendProgressTelegram(
    [`❌ <b>Server nạp PPC lỗi</b>${params.batchDate ? ` · ${escapeTelegramHtml(String(params.batchDate).slice(0, 10))}` : ""}`,
      `Đã thử ${params.attempts} lần${stores ? ` · ${stores}` : ""}`,
      shortTelegramError(params.error),
      "Dữ liệu PPC trên app chưa cập nhật — xem Quản lý ingest hoặc chạy lại đợt này."].join("\n"),
  );
}
