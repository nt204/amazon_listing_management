// Cấu hình các bot Telegram của server. Admin sửa ở Cài đặt → Bot Telegram (app setting `telegram_bots`);
// ô nào chưa sửa trên web thì lấy từ .env. Bot của Mac mini đọc config.env trên máy đó, không qua đây.
import "server-only";

import { getAppSetting, getDatabaseClient, setAppSetting } from "@/lib/db";
import { personReceives, type NoticeChoices, type TelegramNoticeId } from "@/lib/telegram-notices";

export type TelegramBotId = "action" | "progress";

export interface TelegramBotSettings {
  enabled?: boolean;
  token?: string;
  username?: string;
  chatId?: string;
  topicId?: string;
  /** Bot action: ai nhận tin nào (theo user_id). */
  people?: Record<string, NoticeChoices>;
  /** PPC telegram bot: nhóm nhận tin nào. */
  group?: NoticeChoices;
}

export interface TelegramBotConfig {
  enabled: boolean;
  token: string;
  username: string;
  chatId: string;
  topicId: string;
  base: string;
  people: Record<string, NoticeChoices>;
  group: NoticeChoices;
}

const SETTING_KEY = "telegram_bots";
const ENV_PREFIX: Record<TelegramBotId, string> = { action: "PPC_ACTION_TELEGRAM", progress: "PPC_TELEGRAM" };

type SavedBots = Partial<Record<TelegramBotId, TelegramBotSettings>>;

export async function getTelegramBot(id: TelegramBotId): Promise<TelegramBotConfig> {
  const env = (name: string) => process.env[`${ENV_PREFIX[id]}_${name}`]?.trim() || "";
  const saved = await getAppSetting<SavedBots>(SETTING_KEY)
    .then((bots) => bots?.[id] || {})
    .catch((error): TelegramBotSettings => {
      console.warn("[telegram-bots] Không đọc được cấu hình, dùng .env:", error instanceof Error ? error.message : error);
      return {};
    });
  return {
    enabled: saved.enabled !== false,
    token: saved.token || env("BOT_TOKEN"),
    username: (saved.username || env("BOT_USERNAME")).replace(/^@/, ""),
    chatId: saved.chatId ?? env("CHAT_ID"),
    topicId: saved.topicId ?? env("TOPIC_ID"),
    base: (env("PROXY_URL") || "https://api.telegram.org").replace(/\/+$/, ""),
    people: saved.people || {},
    group: saved.group || {},
  };
}

export async function saveTelegramBot(id: TelegramBotId, patch: TelegramBotSettings) {
  const bots = (await getAppSetting<SavedBots>(SETTING_KEY)) || {};
  await setAppSetting(SETTING_KEY, { ...bots, [id]: { ...bots[id], ...patch } });
}

export interface TelegramPerson {
  teamId: string;
  actorId: string;
  name: string;
  email: string;
  telegram: string;
  chatId: string;
  /** false = người đó đã gõ /stop. */
  enabled: boolean;
}

/** Người đã kết nối Telegram với bot action, tài khoản còn hoạt động. */
export async function listTelegramPeople(): Promise<TelegramPerson[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{
    team_id: string; actor_id: string; display_name: string; username: string; telegram: string | null; chat_id: string; enabled: boolean;
  }>>`
    SELECT link.team_id, link.actor_id, app_user.display_name, app_user.username, link.chat_id, link.enabled,
           COALESCE(link.telegram_username, link.telegram_name) AS telegram
    FROM ppc_telegram_links link
    JOIN app_users app_user ON app_user.team_id = link.team_id AND app_user.user_id = link.actor_id
    WHERE app_user.status = 'approved'
    ORDER BY app_user.display_name
  `;
  return rows.map((row) => ({
    teamId: row.team_id,
    actorId: row.actor_id,
    name: row.display_name,
    email: row.username,
    telegram: row.telegram || "",
    chatId: row.chat_id,
    enabled: row.enabled,
  }));
}

/** Những người sẽ nhận loại tin này qua bot action. */
export async function getNoticeRecipients(notice: TelegramNoticeId): Promise<TelegramPerson[]> {
  const [bot, people] = await Promise.all([getTelegramBot("action"), listTelegramPeople()]);
  if (!bot.enabled || !bot.token) return [];
  return people.filter((person) => person.enabled && personReceives(bot.people[person.actorId], notice, person.email));
}
