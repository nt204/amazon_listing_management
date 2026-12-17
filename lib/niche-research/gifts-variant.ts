// Cụm người dùng gõ chưa có phôi (vd "hockey prayer") → search thêm "<cụm> gifts" để ra hàng POD.
// Cụm chỉ có ngách thì Amazon trả sách/tranh/đồ có thương hiệu, gần như không có POD; thêm "gifts" kéo về hàng quà tặng in theo yêu cầu.

/** Danh từ phôi hay gặp ngoài từ điển (từ điển phôi được thêm khi gọi). */
const EXTRA_HEADS = [
  "gift", "present", "shirt", "tshirt", "tee", "hoodie", "sweatshirt", "mug", "cup", "tumbler", "ornament", "decor", "decoration",
  "sticker", "decal", "sign", "plaque", "poster", "print", "canvas", "card", "blanket", "pillow", "flag", "banner", "hat", "cap",
  "socks", "keychain", "necklace", "bracelet", "jewelry", "earring", "bag", "tote", "apron", "towel", "coaster", "magnet", "case",
  "frame", "book", "notebook", "journal", "calendar", "planner", "costume", "toy", "puzzle", "set", "kit", "box", "jar", "candle",
];

const singular = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Từ cuối của mỗi phôi trong từ điển ("11oz ceramic mug" → "mug") + danh sách trên, dạng số ít. */
export function productHeads(productTypes: string[]): Set<string> {
  const heads = new Set(EXTRA_HEADS);
  for (const t of productTypes) {
    const words = t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const last = words[words.length - 1];
    if (last && last.length >= 3 && !/^\d/.test(last)) heads.add(singular(last));
  }
  return heads;
}

/** Trả "<keyword> gifts" nếu cụm chưa có phôi nào, ngược lại null. */
export function giftsVariant(keyword: string, heads: Set<string>): string | null {
  const kw = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const words = kw.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0 || kw.length < 3) return null;
  if (words.some((w) => heads.has(singular(w)))) return null;
  return `${kw} gifts`;
}
