/**
 * Chuẩn hoá Keyword Text trước khi ghi vào bulk file Amazon Ads.
 *
 * Amazon từ chối dấu gạch đứng riêng làm dấu phân cách cụm từ
 * ("gifts for besties - personalized jewelry dish" → "Keyword name has invalid syntax: - personalized…").
 * - Dấu gạch dài / gạch ngang Unicode (–, —, ‒, ―, −) → khoảng trắng.
 * - Dấu "-" (và gạch nối Unicode ‐ ‑) nằm giữa hai chữ/số thì giữ: "t-shirt", "3-pack", "20-oz".
 *   Dấu "-" đứng riêng, ở đầu hay cuối từ ("a - b", "-gift", "gift-") → khoảng trắng.
 * - Gộp khoảng trắng thừa, bỏ khoảng trắng hai đầu. Không đổi chữ hoa/thường, không đụng "+" của KW plus.
 */
export function normalizeKeywordText(value: unknown): string {
  return String(value ?? "")
    .replace(/[‒–—―−]/g, " ")
    .replace(/[‐‑]/g, "-")
    .replace(/-+/g, "-")
    .replace(/(?<![\p{L}\p{N}])-|-(?![\p{L}\p{N}])/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Khoá so trùng: keyword chỉ khác hoa/thường hay khoảng trắng / dấu gạch phân cách được coi là trùng. */
export function keywordDedupKey(value: unknown): string {
  return normalizeKeywordText(value).toLowerCase();
}

/** Chuẩn hoá danh sách keyword, bỏ dòng rỗng và dòng trùng sau chuẩn hoá (giữ dòng đầu tiên). */
export function normalizeKeywordList<T>(items: T[], textOf: (item: T) => unknown, make: (item: T, text: string) => T): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    const text = normalizeKeywordText(textOf(it));
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(make(it, text));
  }
  return out;
}
