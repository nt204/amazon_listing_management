// Tin báo từ SERVER: vào nhóm của PPC telegram bot và tới người đã chọn nhận ở bot action (Cài đặt → Bot Telegram).
// Dùng để đóng vòng "Mac đẩy R2 → server nạp DB": Mac báo "đã bàn giao", server báo "nạp xong/lỗi".
// Không bao giờ ném lỗi: chưa cấu hình hoặc gửi hỏng thì chỉ ghi log, không làm hỏng job nạp.
// Chỉ máy production gửi (máy dev/Mac không có token này trong .env hoặc bị chặn bằng PPC_TELEGRAM_PROGRESS=off).
import { sendTelegramHtml } from "@/lib/telegram-action-bot";
import { getNoticeRecipients, getTelegramBot } from "@/lib/telegram-bots";
import { groupReceives, type TelegramNoticeId } from "@/lib/telegram-notices";

export function escapeTelegramHtml(value: string): string {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function shortTelegramError(error: unknown, max = 160): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const oneLine = raw.replace(/\s+/g, " ").trim();
  return escapeTelegramHtml(oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine) || "không rõ lỗi";
}

async function sendToGroup(notice: TelegramNoticeId, html: string): Promise<boolean> {
  const { enabled, token, chatId, topicId, base, group } = await getTelegramBot("progress");
  if (!enabled || !token || !chatId || !groupReceives(group, notice)) return false;
  const response = await fetch(`${base}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(topicId ? { message_thread_id: Number(topicId) } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  return true;
}

/** Gửi tin tới nhóm và những người đã chọn nhận (Cài đặt → Bot Telegram). Trả số nơi nhận được / gửi hỏng. */
export async function sendTelegramNotice(notice: TelegramNoticeId, html: string): Promise<{ sent: number; failed: number }> {
  if (process.env.PPC_TELEGRAM_PROGRESS === "off" || process.platform === "darwin") return { sent: 0, failed: 0 };
  const text = html.slice(0, 3900);
  const people = await getNoticeRecipients(notice).catch((error) => {
    console.warn("[telegram-progress] Không đọc được người nhận:", error instanceof Error ? error.message : error);
    return [];
  });
  const results = await Promise.allSettled([
    sendToGroup(notice, text),
    ...people.map((person) => sendTelegramHtml(person.chatId, text).then(() => true)),
  ]);
  let sent = 0;
  let failed = 0;
  for (const result of results) {
    if (result.status === "rejected") {
      failed += 1;
      console.warn("[telegram-progress] Gửi lỗi:", result.reason instanceof Error ? result.reason.message : result.reason);
    } else if (result.value) sent += 1;
  }
  return { sent, failed };
}

/** Server nạp xong 1 đợt crawl PPC. */
export function notifyIngestionDone(params: { batchDate?: string | null; storeNames?: string[] | null; files: number }) {
  const stores = (params.storeNames || []).map(escapeTelegramHtml).join(", ");
  return sendTelegramNotice(
    "ppc_ingest",
    [`📥 <b>Server nạp PPC xong</b>${params.batchDate ? ` · ${escapeTelegramHtml(String(params.batchDate).slice(0, 10))}` : ""}`,
      `${params.files} file${stores ? ` · ${stores}` : ""}`].join("\n"),
  );
}

/** Server nạp 1 đợt crawl PPC lỗi hẳn (đã hết lượt retry). */
export function notifyIngestionFailed(params: { batchDate?: string | null; storeNames?: string[] | null; error: unknown; attempts: number }) {
  const stores = (params.storeNames || []).map(escapeTelegramHtml).join(", ");
  return sendTelegramNotice(
    "ppc_ingest",
    [`❌ <b>Server nạp PPC lỗi</b>${params.batchDate ? ` · ${escapeTelegramHtml(String(params.batchDate).slice(0, 10))}` : ""}`,
      `Đã thử ${params.attempts} lần${stores ? ` · ${stores}` : ""}`,
      shortTelegramError(params.error),
      "Dữ liệu PPC trên app chưa cập nhật — xem Quản lý ingest hoặc chạy lại đợt này."].join("\n"),
  );
}
