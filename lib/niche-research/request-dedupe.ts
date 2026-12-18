// Gộp yêu cầu quét trùng: "sister", "sister gift", "sister gifts", "sisters gift" là MỘT keyword — cụm chưa có phôi thì
// máy quét đã tự search thêm "<cụm> gifts" (gifts-variant.ts), và Amazon coi gift/gifts, số ít/số nhiều như nhau.
// Người dùng gõ cụm trùng khoá với keyword đang có → dùng keyword đó (không tạo keyword mới, không quét thêm lần nữa).

const IRREGULAR_SINGULAR: Record<string, string> = {
  women: "woman",
  men: "man",
  children: "child",
  mice: "mouse",
  geese: "goose",
  teeth: "tooth",
  feet: "foot",
  people: "person",
};

/** Đổi từ số nhiều về số ít (đủ cho so khớp keyword: "sisters" → "sister", "puppies" → "puppy", "watches" → "watch"). */
function singularWord(w: string): string {
  if (IRREGULAR_SINGULAR[w]) return IRREGULAR_SINGULAR[w];
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(?:ch|sh|x|z|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/**
 * Khoá so khớp của cụm từ: chữ thường, bỏ dấu câu, số ít; bỏ "gift(s) [idea(s)]" ở cuối hoặc "gift(s) [idea(s)] for" ở đầu
 * khi phần còn lại chưa có phôi ("sister gifts", "gift for sister", "gift ideas for sister" → "sister",
 * nhưng "mug gift" giữ nguyên vì "mug" đã là phôi). `heads` = phôi (productHeads).
 */
export function requestKey(keyword: string, heads: Set<string>): string {
  const words = keyword
    .toLowerCase()
    .replace(/[’']s\b/g, "s")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singularWord);
  if (words.length > 3 && words[0] === "gift" && words[1] === "idea" && words[2] === "for") {
    const rest = words.slice(3);
    if (!rest.some((w) => heads.has(w))) return rest.join(" ");
  }
  if (words.length > 2 && words[0] === "gift" && words[1] === "for") {
    const rest = words.slice(2);
    if (!rest.some((w) => heads.has(w))) return rest.join(" ");
  }
  if (words.length > 2 && words[words.length - 2] === "gift" && words[words.length - 1] === "idea") {
    const rest = words.slice(0, -2);
    if (!rest.some((w) => heads.has(w))) return rest.join(" ");
  }
  if (words.length > 1 && words[words.length - 1] === "gift") {
    const rest = words.slice(0, -1);
    if (!rest.some((w) => heads.has(w))) return rest.join(" ");
  }
  return words.join(" ");
}

/**
 * Gộp trùng ngay trong một lần gửi (1 batch): mỗi khoá chọn 1 keyword đại diện (ưu tiên cụm ngắn nhất,
 * bằng độ dài thì giữ cụm xuất hiện trước). Trả map từ mỗi keyword → keyword đại diện của nó.
 */
export function dedupeBatchKeywords(keywords: string[], heads: Set<string>): Map<string, string> {
  const repByKey = new Map<string, string>();
  const keyOf = new Map<string, string>();
  for (const kw of keywords) {
    const key = requestKey(kw, heads);
    keyOf.set(kw, key);
    const cur = repByKey.get(key);
    if (!cur || kw.length < cur.length) repByKey.set(key, kw);
  }
  const out = new Map<string, string>();
  for (const kw of keywords) {
    const rep = repByKey.get(keyOf.get(kw)!) ?? kw;
    out.set(kw, rep);
  }
  return out;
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
