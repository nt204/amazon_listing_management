// Cài đặt → Bot Telegram: xem trạng thái, đổi token / nơi nhận, gửi thử, gỡ người nhận. Chỉ admin (app/api/settings/telegram).
import "server-only";

import { ApiError } from "@/lib/api-guard";
import { getTelegramLink, sendTelegramHtml, setTelegramActionWebhook } from "@/lib/telegram-action-bot";
import {
  getTelegramBot,
  listTelegramPeople,
  saveTelegramBot,
  type TelegramBotConfig,
  type TelegramBotId,
  type TelegramBotSettings,
} from "@/lib/telegram-bots";
import {
  GROUP_NOTICES,
  groupReceives,
  personReceives,
  TELEGRAM_NOTICES,
  type NoticeChoices,
  type TelegramNoticeId,
} from "@/lib/telegram-notices";

const BOT_LABELS: Record<TelegramBotId, string> = { action: "NCE PPC Action", progress: "PPC telegram bot" };

export interface TelegramBotView {
  id: TelegramBotId;
  label: string;
  username: string;
  enabled: boolean;
  tokenHint: string;
  /** Rỗng = Telegram nhận token bình thường. */
  error: string;
  chatId: string;
  topicId: string;
  /** Bot action: người đã kết nối và tin họ nhận. */
  people: Array<{ actorId: string; name: string; email: string; telegram: string; enabled: boolean; notices: NoticeChoices }>;
  /** PPC telegram bot: tin nhóm nhận. */
  group: NoticeChoices;
}

async function callBot<T>(bot: Pick<TelegramBotConfig, "base" | "token">, method: string, payload: object = {}): Promise<T> {
  let body: { ok?: boolean; result?: T; description?: string } | null = null;
  try {
    const res = await fetch(`${bot.base}/bot${bot.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    body = await res.json();
  } catch {
    // Không đưa lỗi gốc ra ngoài: URL trong lỗi có chứa token.
    throw new ApiError("Không gọi được Telegram.", 502);
  }
  if (!body?.ok) throw new ApiError(`Telegram báo: ${body?.description || "không rõ lỗi"}`, 400);
  return body.result as T;
}

async function linkedPeople(teamId: string, bot: TelegramBotConfig): Promise<TelegramBotView["people"]> {
  const people = await listTelegramPeople();
  return people
    .filter((person) => person.teamId === teamId)
    .map(({ actorId, name, email, telegram, enabled }) => ({
      actorId, name, email, telegram, enabled,
      notices: Object.fromEntries(TELEGRAM_NOTICES.map(({ id }) => [id, personReceives(bot.people[actorId], id, email)])),
    }));
}

async function viewBot(id: TelegramBotId, teamId: string): Promise<TelegramBotView> {
  const bot = await getTelegramBot(id);
  let username = bot.username;
  let error = bot.token ? "" : "Chưa có token.";
  const [people] = await Promise.all([
    id === "action" ? linkedPeople(teamId, bot) : [],
    bot.token
      ? callBot<{ username?: string }>(bot, "getMe").then(
          (me) => { username = me.username || username; },
          (cause) => { error = cause instanceof Error ? cause.message : "Không kiểm tra được token."; },
        )
      : undefined,
  ]);
  return {
    id, username, error, people,
    label: BOT_LABELS[id],
    enabled: bot.enabled,
    tokenHint: bot.token ? `••••${bot.token.slice(-4)}` : "",
    chatId: bot.chatId,
    topicId: bot.topicId,
    group: id === "progress" ? Object.fromEntries(GROUP_NOTICES.map((notice) => [notice.id, groupReceives(bot.group, notice.id)])) : {},
  };
}

export async function listTelegramBots(teamId: string): Promise<TelegramBotView[]> {
  return Promise.all([viewBot("action", teamId), viewBot("progress", teamId)]);
}

/** Bật/tắt một loại tin cho một người (bot action) hoặc cho nhóm (PPC telegram bot). */
export async function setTelegramNotice(teamId: string, target: { actorId?: string; notice: TelegramNoticeId; on: boolean }) {
  const { actorId, notice, on } = target;
  if (!actorId) {
    if (!GROUP_NOTICES.some((item) => item.id === notice)) throw new ApiError("Tin này có nút bấm, chỉ bot NCE PPC Action gửi được.", 400);
    const { group } = await getTelegramBot("progress");
    await saveTelegramBot("progress", { group: { ...group, [notice]: on } });
    return;
  }
  const known = await listTelegramPeople();
  if (!known.some((person) => person.teamId === teamId && person.actorId === actorId)) throw new ApiError("Người này chưa kết nối bot.", 404);
  const { people } = await getTelegramBot("action");
  await saveTelegramBot("action", { people: { ...people, [actorId]: { ...people[actorId], [notice]: on } } });
}

export async function updateTelegramBot(
  id: TelegramBotId,
  patch: { enabled?: boolean; token?: string; chatId?: string; topicId?: string },
) {
  const next: TelegramBotSettings = {};
  if (patch.enabled !== undefined) next.enabled = patch.enabled;
  if (id === "progress") {
    if (patch.chatId !== undefined) next.chatId = patch.chatId;
    if (patch.topicId !== undefined) next.topicId = patch.topicId;
  }
  if (patch.token) {
    const { base } = await getTelegramBot(id);
    const me = await callBot<{ username?: string }>({ base, token: patch.token }, "getMe");
    // Token mới phải trỏ webhook về server này trước, không thì nút bấm và /start của bot mới không tới nơi.
    if (id === "action") await setTelegramActionWebhook(patch.token);
    next.token = patch.token;
    next.username = me.username || "";
  }
  await saveTelegramBot(id, next);
}

export async function sendTelegramBotTest(id: TelegramBotId, actor: { teamId: string; userId: string }) {
  const bot = await getTelegramBot(id);
  if (!bot.enabled) throw new ApiError("Bot đang tắt.", 400);
  const text = "🔔 Tin thử từ NCE Hub.";
  if (id === "progress") {
    if (!bot.chatId) throw new ApiError("Chưa có Chat ID.", 400);
    await callBot(bot, "sendMessage", {
      chat_id: bot.chatId,
      text,
      ...(bot.topicId ? { message_thread_id: Number(bot.topicId) } : {}),
    });
    return;
  }
  const link = await getTelegramLink(actor.teamId, actor.userId);
  if (!link?.enabled) throw new ApiError("Bạn chưa kết nối Telegram với bot này (PPC → Auto giảm Bid → Kết nối Telegram).", 400);
  try {
    await sendTelegramHtml(link.chatId, text);
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "Không gửi được tin thử.", 400);
  }
}
