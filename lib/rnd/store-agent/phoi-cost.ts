// Sup, giá vốn, MOQ của từng phôi: đọc từ file "NCE SẢN PHẨM FBA - SUP" team R&D điền, ghép với phôi ở Bảng mã. Tính thuần: không DB, không đọc file.
// Số nào cũng là số trong file hoặc trong lô đã nhập; ô trống thì để trống, không suy ra.
import { ipRiskOf, makerOf } from "../ip-risk";
import { keywordKey, MATERIAL_VI, materialOf, measured, oneProductEach, settled, STRONG_SALES, tokens, type MarketAsin, type PairResult } from "./core";
import type { PhoiFacts, PhoiFee, PhoiScale, PhoiWord, PhoiWords, PlanInput } from "./phoi-facts";
import { inPool, isVague, isWin, nicheKey, NOT_A_GIFT, PHOI_MARKET, phoiMarket, poolOf, type KeywordRow, type Pool } from "./scan";

export interface SupRow {
  sup: string; name: string; price: number | null; moq: number | null; lead: string | null; material: string | null;
  /** Chỉ có khi ô "Vật liệu & Kích thước" thật sự ghi số đo. */
  size: string | null;
  weight: string | null; risk: string | null; status: string | null; /** yyyy-mm-dd */ updated: string | null;
  /** Giá theo số lượng đặt, chỉ khi ô "Giá theo bậc SL" có ghi số lượng. */
  tiers?: Array<{ qty: number; price: number }>;
}
/** Lô store đã nhập. landed = giá về kho, đã cộng card, tag, hộp túi, ship nếu kế toán có ghi. */
export interface PhoiLot { sup: string; qty: number; price: number; landed: number | null; date: string | null }
export interface PhoiCost {
  sups: SupRow[];
  /** Lô gần nhất của store ở mỗi sup, mới nhất trước. */
  lots: PhoiLot[];
  /** Lô nhỏ nhất đặt được = MOQ × giá trong file, sup tốn ít tiền nhất. null = file thiếu MOQ hoặc giá. */
  trial: { sup: string; name: string; qty: number; money: number } | null;
  /** P/L, phí FBA, hạn đặt hàng, từ khoá, số ngách. Báo cáo lập trước 28/12/2026 không có. */
  facts?: PhoiFacts;
}

const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const orNull = (v: unknown) => clean(v) || null;
/** "1.26$" → 1.26, "0,45" → 0.45. */
const number = (v: unknown): number | null => { const m = /\d+(?:[.,]\d+)?/.exec(clean(v)); return m ? Number(m[0].replace(",", ".")) : null; };
const dateOf = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = clean(v);
  const vi = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  return vi ? `${vi[3]}-${vi[2].padStart(2, "0")}-${vi[1].padStart(2, "0")}` : /^\d{4}-\d{2}-\d{2}/.exec(s)?.[0] ?? null;
};
/** "ELLA" và "Ella" là một; tên viết tắt (BFF) giữ nguyên. */
export const supName = (v: unknown) => { const s = clean(v); return s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|\s)\S/gu, (c) => c.toUpperCase()) : s; };

/** "50c: $1.85 · 200c: $1.60" → hai bậc. Ô chỉ ghi một con số thì không biết của số lượng nào nên bỏ. */
const tiersOf = (v: unknown) => Array.from(clean(v).matchAll(/(\d+)\s*(?:c|cái|pcs?)\s*:\s*\$?\s*(\d+(?:[.,]\d+)?)/gi), (m) => ({ qty: Number(m[1]), price: Number(m[2].replace(",", ".")) })).sort((a, b) => a.qty - b.qty);

const HEAD = {
  id: /^mã sp/i, sup: /^mã sup/i, name: /^tên sản phẩm/i, material: /^vật liệu/i, price: /^giá vốn/i, moq: /^moq/i, tiers: /^giá theo bậc/i, freight: /^freight/i, lead: /^lead time/i, risk: /^nhược điểm/i, status: /^trạng thái/i, updated: /^ngày cập nhật/i,
};
/** rows: các dòng của tab "Sản phẩm & Phôi", mỗi dòng là mảng ô. Tìm cột theo tên nên đổi chỗ cột không sao; thiếu cột bắt buộc thì báo lỗi. */
export function readSupRows(rows: unknown[][]): SupRow[] {
  const top = rows.findIndex((r) => r.some((c) => HEAD.name.test(clean(c))) && r.some((c) => HEAD.price.test(clean(c))));
  if (top < 0) throw new Error('Không thấy dòng tiêu đề có "Tên sản phẩm / phôi" và "Giá vốn".');
  const col = Object.fromEntries(Object.entries(HEAD).map(([k, re]) => [k, rows[top].findIndex((c) => re.test(clean(c)))])) as Record<keyof typeof HEAD, number>;
  if (col.sup < 0) throw new Error('Không thấy cột "Mã Sup".');
  return rows.slice(top + 1).flatMap((r) => {
    const at = (k: keyof typeof HEAD) => (col[k] < 0 ? "" : r[col[k]]);
    // SP-001 là dòng vàng ví dụ của file, số không thật
    if (!clean(at("name")) || !clean(at("sup")) || /^SP-001$/i.test(clean(at("id")))) return [];
    const material = orNull(at("material"));
    const freight = clean(at("freight"));
    const tiers = tiersOf(at("tiers"));
    return [{
      sup: supName(at("sup")), name: clean(at("name")), price: number(at("price")), moq: number(at("moq")),
      lead: orNull(clean(at("lead")).replace(/\bdays?\b/gi, "ngày").replace(/^sx:/i, "SX")), material, size: material && /\d/.test(material) ? material : null,
      // Cột "Freight" đang được dùng để ghi cân nặng
      weight: /\d\s*(?:kgs?|lbs?|g)\b/i.test(freight) ? freight.replace(/^weight:\s*/i, "") : null,
      risk: orNull(at("risk")), status: orNull(at("status")), updated: dateOf(at("updated")),
      ...(tiers.length ? { tiers } : {}),
    }];
  });
}

/** File và Bảng mã gọi cùng một món bằng tên khác nhau, và cả hai có chỗ gõ sai. */
const SAME: Array<[RegExp, string]> = [
  [/(\d+)\s*oz\b/g, "$1oz"], [/\bstain(?:ed)? glass\b/g, "stained glass"], [/\bpepple\b/g, "pebble"], [/\bpop[- ]?up\b/g, "popup"], [/\baryclic\b/g, "acrylic"], [/\bsuprise\b/g, "surprise"],
  [/^(?:3d card|popup card)$/, "3d popup card"], [/^stained glass$/, "stained glass suncatcher"], [/^pebble$/, "pebble card"],
];
export const phoiName = (name: string) => SAME.reduce((s, [from, to]) => s.replace(from, to), clean(name).toLowerCase());
const words = (name: string) => new Set(tokens(phoiName(name)));
const covers = (big: Set<string>, small: Set<string>) => small.size > 0 && [...small].every((w) => big.has(w));

/** Dòng nào nói về phôi này. "glass ornament" gồm cả bản tròn, bản tim; "blanket" không lấy "blanket hoodie" vì là món khác. */
function sameGoods<T>(rows: T[], nameOf: (row: T) => string, phoi: string): T[] {
  const want = words(phoi);
  const family = phoiMarket(phoiName(phoi));
  const direct = rows.filter((r) => covers(words(nameOf(r)), want) && phoiMarket(phoiName(nameOf(r))) === family);
  // Tên chung khi đề xuất món mới ("jewelry tray") thì lấy cả loại hàng
  return direct.length || !PHOI_MARKET.some((m) => m === family && m.fresh === phoiName(phoi)) ? direct : rows.filter((r) => phoiMarket(phoiName(nameOf(r))) === family);
}
export function supsFor(rows: SupRow[], phoi: string): SupRow[] {
  const all = sameGoods(rows, (r) => r.name, phoi);
  const key = (r: SupRow) => `${r.sup.toLowerCase()}|${[...words(r.name)].sort().join(" ")}`;
  // Cùng sup, cùng món ghi hai lần: bỏ dòng không ghi ngày khi đã có dòng ghi ngày
  const dated = new Map<string, string>();
  for (const r of all) if (r.updated && r.updated > (dated.get(key(r)) ?? "")) dated.set(key(r), r.updated);
  return all.filter((r) => !dated.has(key(r)) || r.updated === dated.get(key(r))).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
}

export function phoiCost(rows: SupRow[], phoi: string, lots: PhoiLot[]): PhoiCost {
  const sups = supsFor(rows, phoi);
  const last = new Map<string, PhoiLot>();
  for (const l of [...lots].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))) if (!last.has(l.sup.toLowerCase())) last.set(l.sup.toLowerCase(), l);
  const trial = sups.flatMap((s) => (s.price && s.moq ? [{ sup: s.sup, name: s.name, qty: s.moq, money: Math.round(s.price * s.moq * 100) / 100 }] : [])).sort((a, b) => a.money - b.money)[0] ?? null;
  return { sups, lots: Array.from(last.values()), trial };
}
/** Có người làm được món này chưa: file có tên, hoặc store từng nhập. */
export const hasSup = (c: PhoiCost) => c.sups.length > 0 || c.lots.length > 0;
export const supShort = (rows: SupRow[], phoi: string) => supsFor(rows, phoi).map((s) => `${s.sup} ${s.price == null ? "chưa có giá" : `$${s.price}`}${s.moq ? `, MOQ ${s.moq}` : ""}`).join("; ") || "file sup chưa có";

/** Giá vốn để tính P/L khi store chưa bán đủ phôi này: lô gần nhất của store, chưa nhập bao giờ thì giá sup của lô thử nhỏ nhất. */
export function quoteOf(c: PhoiCost): PlanInput["quote"] {
  const lot = c.lots[0];
  if (lot) return { price: lot.landed ?? lot.price, bulk: null, from: `lô gần nhất ở ${lot.sup}` };
  const sup = c.sups.find((s) => s.sup === c.trial?.sup && s.name === c.trial.name) ?? c.sups.find((s) => s.price);
  if (!sup?.price) return null;
  const bulk = sup.tiers?.at(-1)?.price;
  return { price: sup.price, bulk: bulk != null && bulk < sup.price ? bulk : null, from: `giá ${sup.sup} báo trong file` };
}

/** Phí FBA và cân nặng của từng SKU ở mọi store. Chỉ hai số này được mượn giữa các store: Amazon tính theo món hàng, không theo người bán. */
export interface FeeRow { store: string; phoi: string; fee: number; lb: number | null }
export function feeFor(rows: FeeRow[], store: string, phoi: string): PhoiFee | null {
  const same = (list: FeeRow[]) => {
    const exact = list.filter((r) => phoiName(r.phoi) === phoiName(phoi));
    return exact.length ? exact : sameGoods(list, (r) => r.phoi, phoi);
  };
  const own = same(rows.filter((r) => r.store === store));
  const use = own.length ? own : same(rows.filter((r) => r.store !== store));
  if (!use.length) return null;
  // Lấy một số có thật ở giữa, không lấy trung bình của hai số
  const mid = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : null; };
  const fees = use.map((r) => r.fee);
  const lbs = use.flatMap((r) => (r.lb ? [r.lb] : [])).sort((a, b) => a - b);
  const at = (p: number) => lbs[Math.min(lbs.length - 1, Math.max(0, Math.ceil(lbs.length * p) - 1))];
  const wide = lbs.length > 1 && at(0.9) >= at(0.1) * 1.5;
  return { fba: mid(fees)!, lo: Math.min(...fees), hi: Math.max(...fees), skus: use.length, lb: mid(lbs), ...(wide ? { lbRange: [at(0.1), at(0.9)] as [number, number] } : {}), from: own.length ? null : Array.from(new Set(use.map((r) => r.store))).sort() };
}

const GIFT_TAIL = /^(?:gift|present)s?$/;
/** Đếm trên dữ liệu thị trường theo phôi. Gọi nhiều lần trong một lượt save nên nhóm hàng chỉ dựng một lần. */
export function phoiMarketFacts(market: MarketAsin[], keywords: readonly KeywordRow[]) {
  const pools = new Map<string, Pool>();
  const sorted = [...keywords].sort((a, b) => b[1] - a[1]);
  const word = (k: KeywordRow): PhoiWord => ({ keyword: k[0], volume: k[1], date: typeof k[4] === "string" ? k[4] : null });
  return (phoi: string, pairs: PairResult[]): { words: PhoiWords; scale: PhoiScale } | null => {
    const m = phoiMarket(phoiName(phoi));
    if (!m) return null;
    const pool = pools.get(m.pt.join()) ?? poolOf(market, m.pt);
    pools.set(m.pt.join(), pool);
    const say = m.say.map((s) => tokens(s));
    // Từ khoá của đúng loại hàng: tên món đứng cuối ("ornament hooks" là móc treo), và nhiều mẫu cùng loại có dùng các chữ đó ("whiskey stones" không phải bảng đá)
    const enough = Math.max(5, pool.words.size * 0.0025);
    const clean = (k: string) => !NOT_A_GIFT.test(k) && !makerOf(k) && !ipRiskOf(k);
    const tail = (k: string) => tokens(k.split(/\b(?:for|with|from)\b/i)[0]).filter((w) => !GIFT_TAIL.test(w)).at(-1);
    const ours = (k: string) => {
      const all = tokens(k);
      const thing = say.find((s) => s.every((w) => all.includes(w)));
      return thing != null && clean(k) && tail(k) === thing.at(-1) && inPool(pool, all).length >= enough;
    };
    const top: KeywordRow[] = [];
    const seen = new Set<string>();
    for (const k of sorted) {
      if (top.length === 3) break;
      const key = keywordKey(k[0]) || k[0];
      if (seen.has(key) || !ours(k[0])) continue;
      seen.add(key);
      top.push(k);
    }
    // Gọi đúng tên phôi, tên có cỡ thì thử cả cỡ trước. Bỏ cỡ mà chỉ còn tên loại hàng ("tumbler") thì không phải gọi đúng tên
    const full = Array.from(words(phoi));
    const bare = full.filter((w) => !/^\d+oz$/.test(w));
    const call = (name: string[]) => (name.length ? sorted.find(([k]) => { const all = tokens(phoiName(k)); return name.every((w) => all.includes(w)) && tail(phoiName(k)) === tokens(phoiName(phoi)).at(-1) && clean(k); }) : undefined);
    const sized = call(full);
    const exact = sized ?? (bare.length < full.length && bare.length > 1 ? call(bare) : undefined);
    const material = materialOf(phoiName(phoi));
    const strong = oneProductEach(Array.from(pool.words.keys())).filter((a) => measured(a) && a.sales >= STRONG_SALES && (!material || a.material === material));
    const niches = new Set(strong.filter((a) => a.niche && !isVague(tokens(a.niche))).map((a) => nicheKey(a.niche)));
    const says = (re: RegExp) => strong.filter((a) => re.test(a.title)).length;
    const mine = pairs.filter((p) => p.phoi === phoi.trim().toLowerCase() && settled(p.verdict));
    return {
      words: { kind: m.fresh ?? m.say[0], top: top.map(word), exact: exact ? word(exact) : null, ...(exact && !sized ? { noSize: true } : {}) },
      scale: {
        kind: [m.fresh ?? m.say[0], material && (MATERIAL_VI[material] ?? material)].filter(Boolean).join(" "), niches: niches.size, strong: strong.length,
        personal: says(/\b(?:personali[sz]ed|custom(?:i[sz]ed)?|engraved)\b/i), sets: says(/\b(?:set of|pack of|bundle|\d+ ?-?(?:pcs?|packs?|pieces?|sets?))\b/i), boxed: says(/\bgift[- ]?(?:box(?:ed)?|bag)\b|\bwith box\b/i),
        tried: mine.length, won: mine.filter(isWin).length,
      },
    };
  };
}
