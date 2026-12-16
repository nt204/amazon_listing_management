// Mở rộng keyword từ ngách đang bán (hàm thuần, dùng chung script + test).
//
// Ngách đang bán ở Bảng Mã SKU (niche + phôi kế toán) → keyword gốc "<ngách> <phôi tìm kiếm>" → Magnet (H10) trả các
// keyword liên quan → chọn top biến thể theo lượt tìm → thêm vào danh sách theo dõi, gắn đúng ngách mẹ để gom lại.

/** Phôi kế toán (Bảng Mã SKU) → chữ người mua gõ trên Amazon. Phôi không có ở đây thì bỏ qua (chưa rõ gõ gì). */
const PRODUCT_SEARCH_WORDS: Array<[RegExp, string]> = [
  [/ornament/, "ornament"],
  [/tumbler/, "tumbler"],
  [/suncatcher/, "suncatcher"],
  [/garden flag/, "garden flag"],
  [/\bflag\b/, "flag"],
  [/\bcard\b/, "card"],
  [/\btray\b/, "trinket dish"],
  [/\bmug\b/, "mug"],
  [/cake topper/, "cake topper"],
  [/bracelet/, "bracelet"],
  [/banner/, "banner"],
  [/\bhat\b/, "hat"],
  [/car coaster/, "car coaster"],
  [/coaster/, "coaster"],
  [/\bplate\b/, "plate"],
  [/kitchen towel/, "kitchen towel"],
  [/guest book/, "guest book"],
  [/badge reel/, "badge reel"],
  [/blanket/, "blanket"],
  [/pillow/, "pillow"],
  [/keychain/, "keychain"],
  [/plaque/, "plaque"],
  [/\bsign\b/, "sign"],
  [/canvas/, "canvas"],
  [/poster/, "poster"],
  [/sweatshirt/, "sweatshirt"],
  [/hoodie/, "hoodie"],
  [/\bt-?shirt|\bshirt\b/, "shirt"],
];

export function searchWordForProductType(productType: string): string | null {
  const pt = productType.toLowerCase().trim();
  for (const [re, word] of PRODUCT_SEARCH_WORDS) if (re.test(pt)) return word;
  return null;
}

const STOP_WORDS = new Set(["a", "an", "the", "and", "of", "for", "to", "with", "in", "on", "&"]);
/** Chữ thêm vào mà kết quả search gần như y hệt keyword gốc → không tính là biến thể mới. */
const FILLER_WORDS = new Set([
  ...STOP_WORDS, "christmas", "xmas", "tree", "decoration", "decor", "gift", "idea", "holiday", "hanging", "keepsake",
]);

const NOT_PLURAL = new Set(["christmas", "xmas", "always", "texas", "paris", "glass", "series", "news"]);

export const singularWord = (w: string) =>
  NOT_PLURAL.has(w) ? w : w.length > 3 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;

/** Brand lớn hay gặp trong Magnet — keyword có tên brand ra hàng của brand đó, không phải hàng POD. */
const BRAND_WORDS = [
  "yeti", "tervis", "stanley", "swig", "owala", "hydro flask", "contigo", "simple modern", "hallmark", "lenox", "lennox",
  "disney", "marvel", "pandora", "swarovski", "department 56", "old world christmas", "kurt adler", "nfl", "nba", "mlb",
];
const BRAND_RE = new RegExp(`\\b(${BRAND_WORDS.join("|")})\\b`, "i");
const MAX_VARIANT_WORDS = 8;

/** Keyword Magnet trông như một keyword thật (không phải tiêu đề sản phẩm dán vào, không có brand lớn). */
export function isUsableKeyword(keyword: string): boolean {
  if (/[|]/.test(keyword) || keyword.length > 80) return false;
  if (keyword.trim().split(/\s+/).length > MAX_VARIANT_WORDS) return false;
  // "stanley tumbler dog toy", "turtle tumbler for dogs": đồ chơi, không phải phôi
  return !BRAND_RE.test(keyword) && !/\btoys?\b/i.test(keyword);
}

export function keywordTokens(keyword: string): string[] {
  return keyword
    .toLowerCase()
    .replace(/\bsun catcher/g, "suncatcher")
    .replace(/[’']s\b/g, "s")
    .replace(/[^a-z0-9& ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map(singularWord);
}

/** Phần "lõi" của keyword: bỏ năm, chữ đệm, thứ tự — hai keyword cùng lõi coi là một (search ra gần như nhau). */
export function coreKey(keyword: string): string {
  return [...new Set(keywordTokens(keyword).filter((w) => !FILLER_WORDS.has(w) && !/^(19|20)\d\d$/.test(w)))].sort().join(" ");
}

export interface MagnetKeyword {
  keyword: string;
  searchVolume: number | null;
}

export interface PickVariantsOptions {
  niche: string;
  productWord: string;
  /** Keyword gốc (đã quét) — biến thể cùng lõi với nó bị bỏ. */
  seedKeyword: string;
  keywords: MagnetKeyword[];
  top: number;
  minSearchVolume: number;
  /** Lõi của keyword đã có trong danh sách theo dõi — không thêm trùng. */
  existingCores?: Set<string>;
}

/**
 * Chọn top biến thể: phải chứa đủ chữ của ngách + phôi (để vẫn đúng ngách mẹ), có thêm chữ có nghĩa so với keyword gốc,
 * lượt tìm ≥ ngưỡng, không trùng lõi với keyword đã theo dõi / biến thể đã chọn. Xếp theo lượt tìm giảm dần.
 */
export function pickVariants(o: PickVariantsOptions): MagnetKeyword[] {
  const need = [...keywordTokens(o.niche), ...keywordTokens(o.productWord)].filter((w) => !STOP_WORDS.has(w));
  const taken = new Set(o.existingCores ?? []);
  taken.add(coreKey(o.seedKeyword));
  const sorted = [...o.keywords]
    .filter((k) => (k.searchVolume ?? 0) >= o.minSearchVolume)
    .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0));
  const out: MagnetKeyword[] = [];
  for (const k of sorted) {
    if (out.length >= o.top) break;
    if (!isUsableKeyword(k.keyword)) continue;
    const words = new Set(keywordTokens(k.keyword));
    if (!need.every((w) => words.has(w))) continue;
    const core = coreKey(k.keyword);
    if (!core || taken.has(core)) continue;
    taken.add(core);
    out.push({ keyword: k.keyword.toLowerCase().replace(/\s+/g, " ").trim(), searchVolume: k.searchVolume });
  }
  return out;
}
