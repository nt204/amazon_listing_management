// Keyword người dùng yêu cầu quét (không gắn phôi) thuộc tab "Gifts" ở Khám phá ngách (24/12/2026): cụm máy quét tự search
// thêm "<cụm> gifts" (gifts-variant.ts) hoặc cụm gõ sẵn chữ gift. Chỉ xếp lúc đọc, không ghi product_type xuống DB —
// ghi vào sẽ đổi cách máy quét search/phân loại và cách gộp cụm trùng của keyword đó.
import { giftsVariant } from "./gifts-variant";
import { requestKey } from "./request-dedupe";

export const GIFTS_PRODUCT_TYPE = "gifts";

export interface GiftsTabItem {
  id: string;
  keyword: string;
  productType: string | null;
  /** Keyword trùng nghĩa đã gộp vào dòng này. */
  variants?: string[];
  /** ASIN POD của lượt quét gần nhất — nhiều dòng tự do cùng một ngách thì lấy dòng nhiều nhất. */
  podCount?: number | null;
}

/** Cụm (chưa gắn phôi) là ngách quà tặng: đã / sẽ được search kèm "gifts", và không nói tới phôi cụ thể nào. */
export function isGiftsKeyword(keyword: string, heads: Set<string>, productTypes: string[] = []): boolean {
  const kw = ` ${keyword.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(" ")} `;
  // Phôi nhiều chữ đang có tab riêng ("trinket dish") mà từ cuối không nằm trong danh sách phôi
  if (productTypes.some((t) => t.includes(" ") && kw.includes(` ${t.toLowerCase()} `))) return false;
  if (giftsVariant(keyword, heads)) return true;
  if (!/ gifts? /.test(kw)) return false;
  const rest = kw.replace(/ gifts?(?= )/g, "").trim();
  return rest.length >= 3 && giftsVariant(rest, heads) !== null;
}

/** Id các keyword tự do được đưa vào tab Gifts: chỉ ngách mới, tức tab Gifts chưa có keyword cùng nghĩa. */
export function pickGiftsTabIds(items: GiftsTabItem[], heads: Set<string>): Set<string> {
  const productTypes = Array.from(new Set(items.flatMap((i) => (i.productType ? [i.productType] : []))));
  const taken = new Set(
    items
      .filter((i) => i.productType === GIFTS_PRODUCT_TYPE)
      .flatMap((i) => [i.keyword, ...(i.variants ?? [])])
      .map((k) => requestKey(k, heads)),
  );
  const best = new Map<string, GiftsTabItem>();
  for (const item of items) {
    if (item.productType || !isGiftsKeyword(item.keyword, heads, productTypes)) continue;
    const key = requestKey(item.keyword, heads);
    if (taken.has(key)) continue;
    const cur = best.get(key);
    if (!cur || (item.podCount ?? -1) > (cur.podCount ?? -1)) best.set(key, item);
  }
  return new Set(Array.from(best.values(), (i) => i.id));
}
