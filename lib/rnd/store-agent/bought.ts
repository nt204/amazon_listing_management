// Câu khách gõ rồi mua hàng của chính store (báo cáo quảng cáo). Khác lượt tìm Helium 10: đây là người đã trả tiền. Tính thuần, không DB.
import { ipRiskOf } from "../ip-risk";
import { keywordKey, matcher, tokens, withoutStrayKin, type ProductResult } from "./core";
import { extraWords } from "./scan";

export interface BoughtRow { sku: string; term: string; orders: number; clicks: number; spend: number; sales: number }
export interface BoughtTerm {
  term: string; phoi: string;
  /** Ngách của các SKU khách đã mua khi gõ câu này, nhiều đơn trước. */
  niches: string[]; skus: string[];
  orders: number; clicks: number; spend: number; sales: number;
}

/** SKU bên quảng cáo có thể thiếu chữ cái đầu so với Bảng mã (EVERPHANT: ONLEP1020MB01C ↔ AONLEP1020MB01C). Ra hai sản phẩm khác nhau thì không đoán. */
export function skuFinder(products: ProductResult[]): (sku: string) => ProductResult | null {
  const exact = new Map(products.map((p) => [p.sku.toUpperCase(), p]));
  const tail = new Map<string, ProductResult | null>();
  for (const p of products) {
    const key = p.sku.toUpperCase().slice(1);
    const had = tail.get(key);
    tail.set(key, had === undefined || (had && had.niche === p.niche && had.phoi === p.phoi) ? p : null);
  }
  return (sku) => exact.get(sku.toUpperCase()) ?? tail.get(sku.toUpperCase()) ?? null;
}

/** Gộp theo câu gõ × phôi. missed = đơn của SKU không có trong Bảng mã. */
export function boughtTerms(rows: BoughtRow[], products: ProductResult[]): { terms: BoughtTerm[]; missed: number } {
  const find = skuFinder(products);
  const by = new Map<string, BoughtTerm & { per: Map<string, number> }>();
  let missed = 0;
  for (const r of rows) {
    // Báo cáo trộn cả ASIN đối thủ mà quảng cáo hiện trên đó
    if (/^b0[a-z0-9]{8}$/i.test(r.term.trim())) continue;
    const p = find(r.sku);
    if (!p) { missed += r.orders; continue; }
    const key = `${r.term.trim().toLowerCase()}|${p.phoi}`;
    const t: BoughtTerm & { per: Map<string, number> } = by.get(key) ?? { term: r.term.trim().toLowerCase(), phoi: p.phoi, niches: [], skus: [], orders: 0, clicks: 0, spend: 0, sales: 0, per: new Map() };
    t.orders += r.orders; t.clicks += r.clicks; t.spend += r.spend; t.sales += r.sales;
    t.per.set(p.niche, (t.per.get(p.niche) ?? 0) + r.orders);
    if (!t.skus.includes(p.sku)) t.skus.push(p.sku);
    by.set(key, t);
  }
  const terms = Array.from(by.values(), ({ per, ...t }) => ({ ...t, niches: Array.from(per).sort((a, b) => b[1] - a[1]).map(([n]) => n) }));
  return { terms: terms.sort((a, b) => b.orders - a.orders || a.clicks - b.clicks), missed };
}

/**
 * Khách gõ một thứ khác hẳn ngách của mẫu mà vẫn mua: hoặc là ngách mới store chưa làm, hoặc là cách gọi khác của ngách cũ. Đọc rồi tự phân biệt.
 * word = chữ lạ còn lại sau khi bỏ tên phôi, chữ tìm quà, tên ngách; các câu cùng chữ lạ trên cùng phôi được gộp, said = những câu đó.
 */
export function otherNiches(terms: BoughtTerm[]): Array<BoughtTerm & { word: string; said: string[] }> {
  const by = new Map<string, BoughtTerm & { word: string; said: string[] }>();
  for (const t of terms.flatMap(strayWord)) {
    const key = `${t.word.split(" ").sort().join(" ")}|${t.phoi}`;
    const had = by.get(key);
    if (!had) { by.set(key, { ...t, said: [t.term] }); continue; }
    by.set(key, {
      ...had, said: [...had.said, t.term], orders: had.orders + t.orders, clicks: had.clicks + t.clicks, spend: had.spend + t.spend, sales: had.sales + t.sales,
      niches: Array.from(new Set([...had.niches, ...t.niches])), skus: Array.from(new Set([...had.skus, ...t.skus])),
    });
  }
  return Array.from(by.values()).sort((a, b) => b.orders - a.orders || a.clicks - b.clicks);
}
function strayWord(t: BoughtTerm): Array<BoughtTerm & { word: string }> {
  if (ipRiskOf(t.term)) return [];
  const own = new Set(t.niches.flatMap((n) => [...tokens(n), ...keywordKey(n).split(" ")]));
  const words = extraWords(t.term, t.phoi);
  if (!words.length || words.some((w) => own.has(w) || own.has(keywordKey(w)))) return [];
  return [{ ...t, word: words.join(" ") }];
}

const wordCache = new WeakMap<BoughtTerm, Set<string>>();
const wordsOf = (t: BoughtTerm) => { const had = wordCache.get(t) ?? new Set(tokens(t.term)); wordCache.set(t, had); return had; };
const indexCache = new WeakMap<BoughtTerm[], Map<string, BoughtTerm[]>>();
/** Câu theo phôi và từng chữ: lệnh quét hỏi hàng nghìn ngách, không lục lại mọi câu mỗi lần. */
const indexOf = (terms: BoughtTerm[]) => {
  const had = indexCache.get(terms);
  if (had) return had;
  const by = new Map<string, BoughtTerm[]>();
  for (const t of terms) for (const w of wordsOf(t)) { const key = `${t.phoi}|${w}`; const l = by.get(key); if (l) l.push(t); else by.set(key, [t]); }
  indexCache.set(terms, by);
  return by;
};
/** Đơn của chính store trên phôi này từ các câu có nhắc ngách đang xét. Không vào điểm (chưa đo được nó có đoán ra mẫu win không), nhưng đủ đơn thì lệnh quét không tự bỏ cặp. */
export function ordersFor(terms: BoughtTerm[], niche: string, phoi: string): number {
  const want = Array.from(new Set(tokens(niche)));
  if (!want.length) return 0;
  const rare = want.map((w) => indexOf(terms).get(`${phoi}|${w}`) ?? []).sort((a, b) => a.length - b.length)[0];
  return rare.reduce((s, t) => {
    if (!want.every((w) => wordsOf(t).has(w))) return s;
    const said = new Set(tokens(withoutStrayKin(t.term.split(/\bfrom\b/)[0], niche)));
    return s + (want.every((w) => said.has(w)) && !ipRiskOf(t.term) ? t.orders : 0);
  }, 0);
}

/** Như ordersFor (chữ sau "from" là người tặng, không phải người nhận) nhưng theo bộ lọc chữ của ý (nhiều cách gọi, có chữ phải loại). Cũng chỉ in ra và xếp thứ tự trong cùng nhãn, không vào điểm. */
export function boughtBy(terms: BoughtTerm[], phoi: string, f: { text?: string; not?: string }): number {
  if (!f.text) return 0;
  const match = matcher(f.text);
  const not = f.not ? matcher(f.not) : () => false;
  return terms.filter((t) => t.phoi === phoi.trim().toLowerCase() && !not(t.term) && !ipRiskOf(t.term) && match(withoutStrayKin(t.term.split(/\bfrom\b/)[0], f.text!)))
    .reduce((s, t) => s + t.orders, 0);
}
