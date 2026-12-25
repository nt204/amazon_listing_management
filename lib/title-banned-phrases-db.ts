import "server-only";

import { getAppSetting, getDatabaseClient, recordAuditEvent, type DataScope } from "@/lib/db";
import { logEvent } from "@/lib/logger";
import { DEFAULT_BANNED_TITLE_PHRASES, isSamePhrase } from "@/lib/title-banned-phrases";

// Luật của Amazon giống nhau cho mọi shop nên cả công ty dùng chung một danh sách.
const SETTING_KEY = "listing:title_banned_phrases";

const phrasesOf = (value: unknown) => {
  const phrases = (value as { phrases?: unknown } | null)?.phrases;
  return Array.isArray(phrases)
    ? phrases.filter((phrase): phrase is string => typeof phrase === "string")
    : DEFAULT_BANNED_TITLE_PHRASES;
};

export async function getBannedTitlePhrases() {
  return phrasesOf(await getAppSetting(SETTING_KEY));
}

/** Dùng lúc viết listing: không đọc được danh sách thì dùng bản mặc định, không làm hỏng cả listing. */
export async function loadBannedTitlePhrases() {
  try {
    return await getBannedTitlePhrases();
  } catch (error) {
    logEvent("warn", "listing.banned_phrases_unavailable", { error: error instanceof Error ? error.message : String(error) });
    return DEFAULT_BANNED_TITLE_PHRASES;
  }
}

// Sửa từng cụm trong transaction có khoá dòng: hai người thêm cùng lúc không ghi đè nhau.
async function changePhrases(change: (current: string[]) => string[]) {
  const sql = await getDatabaseClient();
  return sql.begin(async (tx) => {
    await tx`
      INSERT INTO app_settings (key, value) VALUES (${SETTING_KEY}, ${tx.json({ phrases: DEFAULT_BANNED_TITLE_PHRASES })})
      ON CONFLICT (key) DO NOTHING
    `;
    const [row] = await tx<{ value: unknown }[]>`SELECT value FROM app_settings WHERE key = ${SETTING_KEY} FOR UPDATE`;
    const phrases = change(phrasesOf(row?.value));
    await tx`UPDATE app_settings SET value = ${tx.json({ phrases })}, updated_at = NOW() WHERE key = ${SETTING_KEY}`;
    return phrases;
  });
}

export async function addBannedTitlePhrase(scope: DataScope, phrase: string) {
  const phrases = await changePhrases((current) =>
    current.some((item) => isSamePhrase(item, phrase)) ? current : [...current, phrase]);
  await recordAuditEvent(scope, "listing.banned_phrase_added", "app_setting", SETTING_KEY, { phrase });
  return phrases;
}

export async function removeBannedTitlePhrase(scope: DataScope, phrase: string) {
  const phrases = await changePhrases((current) => current.filter((item) => !isSamePhrase(item, phrase)));
  await recordAuditEvent(scope, "listing.banned_phrase_removed", "app_setting", SETTING_KEY, { phrase });
  return phrases;
}
