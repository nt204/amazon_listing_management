// Tin báo "chưa nạp được cookie Helium 10" qua bot action PPC (lib/telegram-action-bot.ts), kèm nút Thử lại 3 tiếng.
//
// Việc lấy cookie chạy trên Mac mini (mac-crawler/h10_cookie_sync.ts). Mac mini gọi /api/settings/helium10/cookie-alert để
// báo lỗi / báo xong; lượt bấm nút về webhook trên server, được ghi lại đây và Mac mini hỏi lấy (takeH10CookieRetries).
// Người nhận (cũng là người bấm được nút): chọn ở Cài đặt → Bot Telegram.
import "server-only";

import { getAppSetting, setAppSetting } from "@/lib/db";
import {
  answerTelegramCallback,
  editTelegramHtml,
  escapeHtml,
  sendTelegramHtml,
} from "@/lib/telegram-action-bot";
import { getNoticeRecipients } from "@/lib/telegram-bots";
import {
  buildH10RetryData,
  canTakeH10Refresh,
  H10_COOKIE_LABELS,
  H10_RETRY_TTL_MS,
  parseH10RetryData,
  shouldNotifyH10Refresh,
  type H10CookieAccount,
  type H10RefreshRequest,
} from "@/lib/helium10-cookie-retry";
import { h10RequestKey } from "@/lib/helium10-refresh";

/** Mac mini tắt quá lâu thì bỏ lượt bấm cũ, không chạy lại bất ngờ khi máy bật lên. */
const RETRY_REQUEST_TTL_MS = 15 * 60 * 1000;

interface AlertRecord {
  messages: Array<{ chatId: string; messageId: number }>;
  retryAt?: number;
}

const settingKey = (account: H10CookieAccount) => `helium10_cookie_alert_${account}`;
const title = (account: H10CookieAccount) => `<b>${escapeHtml(H10_COOKIE_LABELS[account])}</b>`;
const clock = () =>
  new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });

async function readAlert(account: H10CookieAccount): Promise<AlertRecord> {
  const saved = await getAppSetting<Partial<AlertRecord>>(settingKey(account));
  return { messages: Array.isArray(saved?.messages) ? saved.messages : [], retryAt: saved?.retryAt };
}

async function saveAlert(account: H10CookieAccount, record: AlertRecord) {
  await setAppSetting(settingKey(account), record as unknown as Record<string, unknown>);
}

/** Sửa các tin cũ thành nội dung mới và bỏ nút. Tin đã bị xoá thì bỏ qua. */
async function closeMessages(record: AlertRecord, html: string) {
  await Promise.all(
    record.messages.map((m) =>
      editTelegramHtml(m.chatId, m.messageId, html).catch((error) =>
        console.warn("[h10-cookie] Không sửa được tin cũ:", error instanceof Error ? error.message : error),
      ),
    ),
  );
}

/**
 * Báo lỗi. Trả mốc hết hạn nút để Mac mini chỉ hỏi lượt bấm trong khoảng đó.
 * `retried` (vừa bấm Thử lại mà vẫn lỗi): sửa ngay tin cũ, có lại nút, không gửi thêm tin.
 */
export async function sendH10CookieFailure(account: H10CookieAccount, error: string, note: string, retried: boolean) {
  const chatIds = (await getNoticeRecipients("h10_cookie")).map((person) => person.chatId);
  if (!chatIds.length) return { retryUntil: 0 };
  const previous = await readAlert(account);
  const sentAt = Date.now();
  const html = [
    `❌ ${title(account)}: ${retried ? `thử lại lúc ${clock()} vẫn lỗi` : "chưa nạp được cookie"}`,
    escapeHtml(error.slice(0, 300)),
    ...(note ? [escapeHtml(note.slice(0, 200))] : []),
    "<i>Nút Thử lại dùng được trong 3 tiếng.</i>",
  ].join("\n");
  const keyboard = [[{ text: "🔄 Thử lại", callback_data: buildH10RetryData(account, sentAt) }]];
  if (retried && previous.messages.length) {
    await Promise.all(previous.messages.map((m) => editTelegramHtml(m.chatId, m.messageId, html, keyboard)));
    await saveAlert(account, { messages: previous.messages });
    return { retryUntil: sentAt + H10_RETRY_TTL_MS };
  }
  await closeMessages(previous, `❌ ${title(account)}: vẫn chưa nạp được, xem tin mới bên dưới`);
  const sent = await Promise.allSettled(
    chatIds.map(async (chatId) => ({ chatId, messageId: await sendTelegramHtml(chatId, html, keyboard) })),
  );
  const messages = sent.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  if (!messages.length) throw (sent[0] as PromiseRejectedResult).reason;
  await saveAlert(account, { messages });
  return { retryUntil: sentAt + H10_RETRY_TTL_MS };
}

/** Cookie đã dùng được lại → sửa tin lỗi đang treo (không gửi tin mới). */
export async function resolveH10CookieAlert(account: H10CookieAccount) {
  const record = await readAlert(account);
  if (!record.messages.length) return;
  await saveAlert(account, { messages: [] });
  await closeMessages(record, `✅ ${title(account)}: cookie đã dùng được lúc ${clock()}`);
}

/** Mac mini lấy các lượt bấm Thử lại đang chờ; mỗi lượt chỉ được lấy một lần. */
export async function takeH10CookieRetries(): Promise<H10CookieAccount[]> {
  const taken: H10CookieAccount[] = [];
  for (const account of Object.keys(H10_COOKIE_LABELS) as H10CookieAccount[]) {
    const record = await readAlert(account);
    if (!record.retryAt) continue;
    await saveAlert(account, { messages: record.messages });
    if (Date.now() - record.retryAt <= RETRY_REQUEST_TTL_MS) taken.push(account);
  }
  return taken;
}

/** Mac mini lấy các lượt agent R&D nhờ nạp lại (lib/helium10-refresh.ts). */
export async function takeH10AgentRequests(): Promise<H10CookieAccount[]> {
  const taken: H10CookieAccount[] = [];
  for (const account of Object.keys(H10_COOKIE_LABELS) as H10CookieAccount[]) {
    const request = await getAppSetting<H10RefreshRequest>(h10RequestKey(account));
    if (!canTakeH10Refresh(request, Date.now())) continue;
    await setAppSetting(h10RequestKey(account), { ...request, takenAt: Date.now() });
    taken.push(account);
  }
  return taken;
}

/** Kết quả lượt agent nhờ: ghi lại cho agent đang chờ trước, rồi mới nhắn. Cùng một lỗi (cùng file chết) chỉ nhắn một lần mỗi 12 tiếng. */
export async function finishH10AgentRequest(account: H10CookieAccount, error: string, file: string) {
  const request = (await getAppSetting<H10RefreshRequest>(h10RequestKey(account))) ?? {};
  const now = Date.now();
  const notify = !error || shouldNotifyH10Refresh(request, error, now);
  const done: H10RefreshRequest = {
    ...request, doneAt: now, ok: !error, error: error || undefined,
    notified: !error ? undefined : notify ? { error, at: now } : request.notified,
  };
  await setAppSetting(h10RequestKey(account), done as Record<string, unknown>);
  if (!notify) return { retryUntil: 0, sent: false };
  if (error) {
    const sent = await sendH10CookieFailure(account, error, "Agent R&D gặp phiên chết nên tự gọi nạp lại nhưng không được, vẫn chạy tiếp với số đang có.", false);
    return { ...sent, sent: true };
  }
  await resolveH10CookieAlert(account);
  const html = `✅ ${title(account)}: phiên chết lúc agent R&D đang chạy, đã tự nạp cookie mới lúc ${clock()}\n${escapeHtml(file.slice(0, 120))}`;
  const chatIds = (await getNoticeRecipients("h10_cookie")).map((person) => person.chatId);
  await Promise.allSettled(chatIds.map((chatId) => sendTelegramHtml(chatId, html)));
  return { retryUntil: 0, sent: true };
}

export async function handleH10CookieRetryCallback(input: {
  callbackId: string;
  data: string;
  chatId: string;
  fromId: string;
  messageId: number;
}) {
  const retry = parseH10RetryData(input.data, Date.now());
  if (!retry) {
    await answerTelegramCallback(input.callbackId, "Nút không hợp lệ.");
    return;
  }
  const { account } = retry;
  const recipients = await getNoticeRecipients("h10_cookie");
  if (input.chatId !== input.fromId || !recipients.some((person) => person.chatId === input.chatId)) {
    await answerTelegramCallback(input.callbackId, "Bạn không có quyền dùng nút này.", true);
    return;
  }
  const record = await readAlert(account);
  if (!record.messages.some((m) => m.chatId === input.chatId && m.messageId === input.messageId)) {
    await answerTelegramCallback(input.callbackId, "Tin này đã xử lý xong.");
    await editTelegramHtml(input.chatId, input.messageId, `☑️ ${title(account)}: tin cũ, đã xử lý`);
    return;
  }
  if (retry.expired) {
    await answerTelegramCallback(input.callbackId, "Nút đã hết hạn (quá 3 tiếng).", true);
    await editTelegramHtml(
      input.chatId,
      input.messageId,
      `⌛ ${title(account)}: nút Thử lại đã hết hạn. Có thể nạp cookie tay trên NCE Hub.`,
    );
    return;
  }
  await saveAlert(account, { ...record, retryAt: Date.now() });
  await answerTelegramCallback(input.callbackId, "Đang thử lại...");
  await closeMessages(
    record,
    `⏳ ${title(account)}: đang thử lại (bấm lúc ${clock()})\n<i>Quá 5 phút không đổi thì Mac mini đang tắt hoặc mất mạng.</i>`,
  );
}
