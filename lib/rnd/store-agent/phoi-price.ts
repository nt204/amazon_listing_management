// Giá thị trường để so với giá store: giá giữa của các mẫu đúng phôi, đúng ngách đang bán tốt trên Amazon; ngách chưa đủ mẫu thì lấy mọi ngách trên phôi đó.
// Tính thuần: không DB, không AI. Trước 28/12/2026 chỉ lọc theo ngách, nên cốc viên đạn marine bị so với cốc có quai 40oz.
import { materialOf, measured, median, oneProductEach, samePriceClass, STRONG_SALES, tokens, type MarketAsin } from "./core";
import { phoiName } from "./phoi-cost";
import { phoiMarket } from "./scan";

/** Dưới chừng này listing khác nhau thì chưa đủ để nói giá thị trường. */
export const PRICE_MIN = 3;
/** Từ chừng này mẫu thì khoảng giá bỏ một phần tư rẻ nhất và đắt nhất: vài mẫu lạc giá làm khoảng rộng vô nghĩa. */
const TRIM_FROM = 8;
const LIST_MAX = 8;
/** Bán theo bộ nhiều cái ("12 Pcs", "Set of 4"): giá cả bộ không so được với giá một cái. */
const PACK = /\b(?:(?:set|pack|box|bundle) of (?!1\b)\d+|(?!1\b)\d+[ -]?(?:pcs?|packs?|pieces?|count|sets?))\b/i;

export interface PhoiPrice {
  /** Số mẫu đã lấy giá. */
  count: number;
  /** Giá giữa. null = chưa đủ PRICE_MIN listing. */
  mid: number | null; low: number | null; high: number | null;
  /** low, high là khoảng của nửa số mẫu ở giữa, không phải rẻ nhất và đắt nhất. */
  trimmed: boolean;
  /** Số mẫu đúng phôi nhưng rẻ hơn nửa giá store nên không tính. */
  cheap: number;
  /** Số mẫu đúng phôi nhưng bán theo bộ nhiều cái nên không tính. */
  packs: number;
  /** Các mẫu bán nhiều nhất đã lấy giá, xếp theo giá để người đọc tự dò ra giá giữa. */
  list: Array<Pick<MarketAsin, "asin" | "title" | "sales" | "basis"> & { price: number }>;
}
/** scope: số lấy từ đúng ngách, hay từ mọi ngách vì ngách này chưa đủ mẫu. near: vài mẫu đúng ngách đã thấy khi phải lấy mọi ngách. */
export interface IdeaPrice extends PhoiPrice { scope: "niche" | "phoi"; near: PhoiPrice["list"] }
/** Người mua so giá với mẫu cùng ngách trước, nên có đủ mẫu đúng ngách thì không trộn ngách khác vào. */
export const ideaPrice = (niche: PhoiPrice | null, wide: PhoiPrice | null): IdeaPrice | null =>
  niche?.mid != null ? { ...niche, scope: "niche", near: [] } : wide && { ...wide, scope: "phoi", near: niche?.list ?? [] };

/** Mẫu có đúng phôi này không: đúng loại hàng, chất liệu, cỡ và kiểu dáng ("bullet", "popup") ghi trong tên phôi. */
function samePhoi(phoi: string): ((a: MarketAsin) => boolean) | null {
  const name = phoiName(phoi);
  const family = phoiMarket(name);
  if (!family) return null;
  const material = materialOf(name);
  const generic = new Set([...family.pt, ...family.say].flatMap((s) => tokens(s)));
  // Tiêu đề thiệp nổi hiếm khi ghi thêm "3d"
  const all = tokens(name).filter((w) => w !== "3d");
  const must = all.filter((w) => !generic.has(w) && w !== material);
  const shaped = must.some((w) => !/^\d+oz$/.test(w));
  return (a) => {
    const listed = family.pt.includes(a.pt);
    // Tên có kiểu dáng riêng thì tin cả tiêu đề: "bullet tumbler" có mẫu bị xếp vào loại "thermo"
    if ((!listed && !shaped) || (material && a.material !== material)) return false;
    const title = new Set(tokens(phoiName(a.title)));
    return (listed ? must : all).every((w) => title.has(w));
  };
}

/** market phải qua withBought trước. ours: ASIN của chính store, không tự so với mình. null = phôi chưa khai báo loại hàng. */
export function phoiPriceOf(market: MarketAsin[], phoi: string, ownPrice: number | null, ours: Set<string> = new Set(), priceNow: (a: MarketAsin) => number | null = (a) => a.price): PhoiPrice | null {
  const same = samePhoi(phoi);
  if (!same) return null;
  const found = market.filter((a) => measured(a) && a.sales >= STRONG_SALES && !ours.has(a.asin) && same(a))
    .map((a) => ({ ...a, price: priceNow(a) ?? 0 })).filter((a) => a.price > 0);
  const sold = found.filter((a) => !PACK.test(a.title));
  // Biến thể cùng listing, cùng giá chỉ tính một lần; khác giá thì mỗi giá đều có người mua nên giữ cả
  const byPrice = new Map<number, typeof sold>();
  for (const a of sold) byPrice.set(a.price, [...(byPrice.get(a.price) ?? []), a]);
  const each = Array.from(byPrice.values()).flatMap((l) => oneProductEach(l)) as typeof sold;
  const kept = samePriceClass(each, ownPrice) as typeof sold;
  const prices = kept.map((a) => a.price).sort((a, b) => a - b);
  const enough = oneProductEach(kept).length >= PRICE_MIN;
  const trimmed = prices.length >= TRIM_FROM;
  const at = (part: number) => prices[Math.round((prices.length - 1) * part)];
  return {
    count: kept.length, mid: enough ? median(prices) : null,
    low: enough ? at(trimmed ? 0.25 : 0) : null, high: enough ? at(trimmed ? 0.75 : 1) : null, trimmed,
    cheap: each.length - kept.length, packs: oneProductEach(found.filter((a) => PACK.test(a.title))).length,
    list: kept.sort((a, b) => b.sales - a.sales).slice(0, LIST_MAX).sort((a, b) => a.price - b.price)
      .map(({ asin, title, sales, basis, price }) => ({ asin, title, sales, basis, price })),
  };
}
