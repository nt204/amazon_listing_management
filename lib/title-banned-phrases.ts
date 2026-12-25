/** Cụm từ Amazon không nhận trong title (lỗi 100473). Amazon không công bố danh sách nên team tự gom từ các file lỗi. */
export const DEFAULT_BANNED_TITLE_PHRASES = ["Gifts For Dad", "Father's Day Gifts", "Mother's Day Gifts", "Anniversary Gifts"];

export const BANNED_PHRASE_MAX_LENGTH = 80;

// So nguyên cụm, bỏ qua hoa thường và dấu nháy. Dấu câu thành ranh giới: "Father's Day - Gifts" không tính là "Father's Day Gifts".
function comparable(value: string) {
  const text = value.normalize("NFKC").toLowerCase().replace(/['’‘`]/g, "").replace(/[^\p{L}\p{N}\s]+/gu, " | ");
  return ` ${text.replace(/\s+/g, " ").trim()} `;
}

export function cleanBannedPhrase(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function isSamePhrase(left: string, right: string) {
  return comparable(left) === comparable(right);
}

export function findBannedTitlePhrases(title: string, phrases: readonly string[]) {
  const text = comparable(title);
  return phrases.filter((phrase) => /[\p{L}\p{N}]/u.test(phrase) && text.includes(comparable(phrase)));
}
