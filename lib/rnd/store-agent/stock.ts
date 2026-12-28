// Tồn kho Amazon từng ngày của store (bảng tồn của màn Kế toán, crawler nạp 16h10 mỗi ngày). Tính thuần, không DB.
// Trả lời câu hay bị đoán mò nhất: mẫu ngừng bán vì hết khách hay vì hết hàng.
import type { ProductResult } from "./core";

/** on = bán được ngay (FBA + AWD); held = Amazon đang giữ (đơn chờ giao, chuyển kho); inbound = đang gửi tới Amazon. */
export interface StockDay { d: string; on: number; held: number; inbound: number }
export interface StockNow {
  sku: string; asOf: string; on: number; held: number; inbound: number;
  /** Hết hẳn từ ngày này; null = còn hàng, hoặc chưa từng có. */
  emptySince: string | null;
  /** Không có hàng lần nào kể từ ngày này (ngày đầu có số tồn của mẫu); null = đã từng có hàng. */
  neverSince: string | null;
  /** Lần nhập đầu nằm trong số tồn đang có: trước ngày này chưa có hàng. null = có hàng ngay từ ngày đầu có số. */
  firstIn: string | null;
  /** Các đợt hết hàng đã qua, từ 7 ngày trở lên: [từ ngày, có lại ngày]. */
  gaps: Array<[string, string]>;
  /** Số bán các tháng 3–10 trong 12 tháng đã trọn gần nhất. */
  months: Array<[string, number]>;
  /** Bán trong 30 ngày gần nhất; đã hết hàng thì là 30 ngày trước khi hết. */
  sold30: number;
}
export interface StockPace extends StockNow {
  /** Bán một tháng thường (giữa các tháng 3–8 có đủ hàng); null = khi đó chưa lên kệ hoặc không có hàng. */
  usual: number | null;
  /** Còn đủ bán mấy ngày: tới 24/12 theo 30 ngày gần nhất, sau đó theo tháng thường; null = chưa biết nhịp tháng thường. */
  daysLeft: number | null;
}

/** Dưới chừng này cái một tháng thì hết hàng cũng chưa đáng gấp. */
export const SELLING = 10;
/** Còn dưới chừng này ngày là trễ cho lô sau. Hàng đi từ lúc gửi tới lúc kho nhận: giữa 33 ngày, 90% trong 45–50 ngày (900 lô năm 2026 của LIMIMA, MALFIRST), chưa tính sản xuất. */
export const LOW_DAYS = 45;

/** Phần giữ chỗ vẫn bán được: Navy Veteran có on = 0 suốt tháng 12/2026 mà ra 66 đơn nhờ hàng đang chuyển kho. Nên hết hẳn là cả hai cùng cạn. */
const isEmpty = (x: StockDay) => x.on <= 2 && x.on + x.held <= 5;
const shift = (d: string, days: number) => new Date(Date.parse(d) + days * 864e5).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export function stockNow(sku: string, days: StockDay[], orders: Record<string, number>): StockNow | null {
  const all = [...days].sort((a, b) => a.d.localeCompare(b.d));
  const last = all.at(-1);
  if (!last) return null;
  const sold = Object.keys(orders).filter((d) => orders[d] > 0).sort();
  const sum = (hit: (d: string) => boolean) => sold.reduce((s, d) => s + (hit(d) ? orders[d] : 0), 0);
  const before30 = (end: string) => { const begin = shift(end, -30); return sum((d) => d >= begin && d < end); };
  const months: Array<[string, number]> = [];
  for (let back = 12, [y, m] = last.d.split("-").map(Number); back >= 1; back -= 1) {
    const at = new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7), month = Number(at.slice(5));
    if (month >= 3 && month <= 10) months.push([at, sum((d) => d.startsWith(at))]);
  }
  const now = { sku, asOf: last.d, on: last.on, held: last.held, inbound: last.inbound, months };

  // Trước lần nhập đầu thì trống là chưa nhập, không phải hết hàng
  const start = all.findIndex((x) => !isEmpty(x));
  if (start < 0) {
    // Số tồn bắt đầu có khi mẫu đã hết: có đơn cũ tức là từng có hàng
    const end = sold.length ? shift(sold.at(-1)!, 1) : null;
    return { ...now, emptySince: end, neverSince: end ? null : all[0].d, firstIn: null, gaps: [], sold30: end ? before30(end) : 0 };
  }
  const list = all.slice(start);
  // Có đơn từ trước ngày đầu có số tồn: đoạn trống đầu là một đợt hết hàng, không phải chưa nhập
  const soldEarlier = sold.length > 0 && sold[0] < all[0].d;
  const gaps: Array<[string, string]> = start && soldEarlier && daysBetween(all[0].d, list[0].d) >= 7 ? [[all[0].d, list[0].d]] : [];
  let from: string | null = null, before = list[0].d;
  for (const x of list) {
    if (isEmpty(x)) from ??= x.d;
    else {
      if (from && daysBetween(from, x.d) >= 7) gaps.push([from, x.d]);
      from = null; before = x.d;
    }
  }
  // Đầu năm nửa tháng mới chụp tồn một lần: lấy ngày có đơn cuối giữa hai lần chụp, sát hơn ngày chụp
  const lastSale = from ? sold.filter((d) => d < from!).at(-1) : undefined;
  const emptySince = from && lastSale && lastSale >= before ? shift(lastSale, 1) : from;
  return { ...now, emptySince, neverSince: null, firstIn: start && !soldEarlier ? list[0].d : null, gaps, sold30: before30(emptySince ?? shift(last.d, 1)) };
}

/** Tháng (YYYY-MM) thiếu hàng từ nửa tháng trở lên: số bán tháng đó không nói lên khách có mua hay không. */
export function shortMonth(x: StockNow, month: string): boolean {
  const first = `${month}-01`, next = `${shift(first, 31).slice(0, 8)}01`;
  const out: Array<[string, string]> = [...x.gaps];
  if (x.firstIn) out.push(["", x.firstIn]);
  if (x.emptySince) out.push([x.emptySince, shift(x.asOf, 1)]);
  return out.reduce((s, [a, b]) => s + Math.max(0, daysBetween(a > first ? a : first, b < next ? b : next)), 0) >= 15;
}

/** Nhịp 30 ngày trước Noel gấp nhiều lần tháng thường: cốc săn bắn bán 2.085 cái so với chừng 90. Chia tồn cho nhịp đó thì mẫu nào cũng "sắp hết". */
export function withPace(x: StockNow, listing: string | null): StockPace {
  const fair = x.months.filter(([month]) => (!listing || listing.slice(0, 7) < month) && !shortMonth(x, month));
  const calm = fair.filter(([month]) => Number(month.slice(5)) <= 8);
  const usual = calm.length ? median(calm.map(([, q]) => q)) : null;
  // Mẫu bán cả năm thì lấy các tháng gần nhất, kể cả tháng 9, 10; mẫu mùa lễ mà tính hai tháng đó là tưởng nó bán cả năm
  const pace = usual != null && usual >= SELLING ? median(fair.slice(-5).map(([, q]) => q)) : usual;
  return { ...x, usual: usual == null ? null : Math.round(usual), daysLeft: x.emptySince ? 0 : x.neverSince ? null : lastFor(x, pace) };
}

/** Tồn hiện có bán được mấy ngày; quá một năm thì ghi 365. */
function lastFor(x: StockNow, usual: number | null): number | null {
  let left = x.on + x.held;
  for (let day = 1; day <= 365; day += 1) {
    const md = shift(x.asOf, day).slice(5), season = md >= "09-15" && md <= "12-24";
    if (!season && usual == null) return null;
    left -= (season ? Math.max(x.sold30, usual ?? 0) : usual!) / 30;
    if (left <= 0) return day;
  }
  return 365;
}

const short = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
const num = (n: number) => n.toLocaleString("en-US");

/** Một dòng cho cả cặp ngách × phôi. */
export function stockNote(list: StockPace[]): string {
  const selling = list.filter((x) => x.sold30 >= SELLING || (x.usual ?? 0) >= SELLING);
  if (!selling.length) return "";
  const sum = (key: "on" | "held" | "inbound" | "sold30") => selling.reduce((s, x) => s + x[key], 0);
  const empty = selling.filter((x) => x.emptySince);
  const low = selling.filter((x) => !x.emptySince && x.daysLeft != null && x.daysLeft < LOW_DAYS);
  const all = empty.length === selling.length;
  const state = all
    ? `đã hết hàng${empty.length === 1 ? ` từ ${short(empty[0].emptySince!)}` : ` cả ${empty.length} mẫu`}`
    : [
      `còn ${num(sum("on") + sum("held"))} cái`,
      selling.length === 1 && selling[0].daysLeft != null ? `đủ bán chừng ${selling[0].daysLeft} ngày` : "",
      empty.length ? `${empty.length}/${selling.length} mẫu đã hết hàng` : "",
      selling.length > 1 && low.length ? `${low.length}/${selling.length} mẫu còn dưới ${LOW_DAYS} ngày bán` : "",
    ].filter(Boolean).join(", ");
  return `Kho ${short(selling.map((x) => x.asOf).sort().at(-1)!)}: ${state}; ${sum("inbound") ? `${num(sum("inbound"))} cái đang về` : "không có hàng đang về"}. Bán ${num(sum("sold30"))} cái trong 30 ngày ${all ? "trước khi hết" : "gần nhất còn hàng"}`;
}

/** "Hết từ 14/12", "Còn đủ 12 ngày". */
export const stockState = (x: StockPace) =>
  x.neverSince ? "Chưa có hàng lần nào" : x.emptySince ? `Hết từ ${short(x.emptySince)}` : x.daysLeft == null ? "Còn hàng" : x.daysLeft >= 365 ? "Đủ trên 1 năm" : `Đủ ${x.daysLeft} ngày`;

/** now = nhập ngay còn bán được; next = mẫu bán dịp cuối năm đã hết trước Noel, nhập nhiều hơn cho mùa sau. */
export interface StockAlert extends StockPace { niche: string; phoi: string; perItem: number | null; status: string | null; kind: "now" | "next" }

/** Mẫu có lãi mà hết hoặc không đủ hàng tới lô sau, mẫu mất nhiều lãi nhất đứng trước. `once` = các ngách dịp một lần, không nhập lại. */
export function stockAlerts(products: ProductResult[], stock: Map<string, StockPace>, once: ReadonlySet<string> = new Set()): StockAlert[] {
  const list = products.flatMap((p): StockAlert[] => {
    const s = stock.get(p.sku.toUpperCase());
    if (p.channel !== "FBA" || !s || s.neverSince || p.totals.profit <= 0 || once.has(p.niche)) return [];
    const row = { ...s, niche: p.niche, phoi: p.phoi, perItem: p.totals.perItem, status: p.status };
    const md = s.asOf.slice(5);
    // Hàng gửi sau 10/11 không kịp Noel
    if ((s.usual ?? 0) >= SELLING || (md >= "09-15" && md <= "11-10" && s.sold30 >= SELLING)) {
      const pace = Math.max(s.usual ?? 0, SELLING);
      const coming = (s.inbound / pace) * 30 >= LOW_DAYS;
      return !coming && s.daysLeft != null && s.daysLeft < LOW_DAYS ? [{ ...row, kind: "now" }] : [];
    }
    return s.emptySince && s.sold30 >= SELLING && s.emptySince.slice(5) >= "10-01" && s.emptySince.slice(5) <= "12-20" ? [{ ...row, kind: "next" }] : [];
  });
  const lost = (x: StockAlert) => (x.perItem ?? 0) * (x.kind === "now" ? x.usual ?? x.sold30 : x.sold30);
  return list.sort((a, b) => Number(a.kind === "next") - Number(b.kind === "next") || lost(b) - lost(a));
}
