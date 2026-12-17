// Gộp yêu cầu quét trùng: "sister", "sister gift", "sister gifts", "sisters gift" là MỘT keyword — cụm chưa có phôi thì
// máy quét đã tự search thêm "<cụm> gifts" (gifts-variant.ts), và Amazon coi gift/gifts, số ít/số nhiều như nhau.
// Người dùng gõ cụm trùng khoá với keyword đang có → dùng keyword đó (không tạo keyword mới, không quét thêm lần nữa).

/** Đổi từ số nhiều về số ít (đủ cho so khớp keyword: "sisters" → "sister", "puppies" → "puppy"). */
function singularWord(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/**
 * Khoá so khớp của cụm từ: chữ thường, bỏ dấu câu, số ít; bỏ "gift(s)" ở cuối khi phần còn lại chưa có phôi
 * ("sister gifts" → "sister", nhưng "mug gift" giữ nguyên vì "mug" đã là phôi). `heads` = phôi (productHeads).
 */
export function requestKey(keyword: string, heads: Set<string>): string {
  const words = keyword
    .toLowerCase()
    .replace(/[’']s\b/g, "s")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singularWord);
  if (words.length > 1 && words[words.length - 1] === "gift") {
    const rest = words.slice(0, -1);
    if (!rest.some((w) => heads.has(w))) return rest.join(" ");
  }
  return words.join(" ");
}

export interface DedupeCandidate {
  id: string;
  keyword: string;
  mergedInto: string | null;
  /** Lượt xong gần nhất (null = chưa quét xong lần nào). */
  lastDoneAt: Date | null;
  createdAt: Date;
}

/**
 * Chọn keyword đại diện cho mỗi khoá: keyword đã gộp (merged_into) thì theo keyword chính; còn lại ưu tiên keyword có
 * lượt xong mới nhất, rồi keyword tạo sớm nhất. Trả khoá → keyword đại diện.
 */
export function pickCanonical(items: DedupeCandidate[], heads: Set<string>): Map<string, DedupeCandidate> {
  const byKeyword = new Map(items.map((i) => [i.keyword, i]));
  const best = new Map<string, DedupeCandidate>();
  for (const raw of items) {
    const item = (raw.mergedInto && byKeyword.get(raw.mergedInto)) || raw;
    const key = requestKey(raw.keyword, heads);
    const cur = best.get(key);
    if (!cur) {
      best.set(key, item);
      continue;
    }
    const t = (i: DedupeCandidate) => i.lastDoneAt?.getTime() ?? -1;
    if (t(item) > t(cur) || (t(item) === t(cur) && item.createdAt < cur.createdAt)) best.set(key, item);
  }
  return best;
}
