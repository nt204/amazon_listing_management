// Quét chiều "thêm mẫu": cặp store đang win còn thiếu mẫu nào mà khách đang tìm và đang mua. Tính thuần: không DB, không AI.
// Kết quả chỉ là manh mối (chữ khách gõ kèm số). AI còn phải đọc nghĩa, xem mẫu store đã có và ảnh trên Amazon rồi mới quyết.
import { ipRiskOf } from "../ip-risk";
import type { BoughtTerm } from "./bought";
import { CLOSE_VOLUME, CROWD_LIMIT, measured, oneProductEach, STRONG_SALES, tokens, type MarketAsin, type PairResult } from "./core";
import { kindOf } from "./niche-kinds";
import { extraWords, PAID_ENOUGH, phoiMarket, poolOf, inPool, type KeywordRow, type PhoiFamily, type Pool, type ScanItem } from "./scan";

export interface DesignLead {
  /** Chữ riêng của mẫu: "4th" ở wedding anniversary, "costa rica" ở traveling. */
  word: string;
  /** Câu khách gõ nhiều nhất, và tổng lượt tìm của các câu cùng chữ. */
  ask: string; volume: number;
  /** Số mẫu cùng món đang có trên Amazon, bao nhiêu mẫu bán từ STRONG_SALES cái/tháng, và đơn của chính store từ câu có chữ này. */
  crowd: number; strong: number; orders: number;
}
/** Mỗi cặp đưa ra tối đa chừng này manh mối. */
const MAX_LEADS = 12;
/** Chữ tả món hàng hoặc cách mua, không phải một mẫu khác. */
const NOT_DESIGN = new Set(tokens("personalized personalised customized custom engraved photo picture name year years bulk pack set box bag cheap sale amazon near store shop etsy diy craft kit supplies large small mini big oz inch hook stand holder light led hanging window outdoor indoor clear blown handmade made color white black red blue green pink gold silver couple couples women men him her parents who has have everything under dollar dollars prime delivery one two i you his their th party themed theme sentimental special meaningful luxury expensive creative accessories accessory everything something that this it be is are will soon time date day season stocking stuffer stuffers card cards cash money room home player players rider riders lover lovers fan fans gifting suncatcher ornament ornaments stuff gear hat shirt us happy united states merch memorabilia merchandise apparel"));
const GIFTED = new Set(tokens("gift present keepsake decor decoration souvenir"));

/** "10 year anniversary", "10th anniversary" là một mẫu. */
const oneNumber = (text: string) => text.toLowerCase().replace(/\b(\d{1,3})(?:st|nd|rd|th)?[- ]years?\b/g, "$1th").replace(/\b(\d{1,3})(?:st|nd|rd)\b/g, "$1th");
const hasAll = (words: Set<string>, want: string[]) => want.every((w) => words.has(w) || (/^\d+th$/.test(w) && words.has(w.slice(0, -2))));

export function scanDesigns(input: {
  pairs: PairResult[]; market: MarketAsin[]; keywords: readonly KeywordRow[]; terms: BoughtTerm[];
  nicheKinds?: Record<string, string[]>; nicheText?: Record<string, string>;
  /** Tên thật của các mẫu store đã có, theo "ngách|phôi": mẫu đã làm thì không đưa ra lại. */
  titles?: Map<string, string[]>;
}): ScanItem[] {
  const { pairs, market, keywords, terms, nicheKinds = {}, nicheText = {}, titles = new Map<string, string[]>() } = input;
  const by = new Map<string, Array<{ k: string; v: number; words: Set<string> }>>();
  for (const [k, v] of keywords) {
    if (!(v > 0) || ipRiskOf(k)) continue;
    const row = { k, v, words: new Set(tokens(oneNumber(k))) };
    for (const w of row.words) { const l = by.get(w); if (l) l.push(row); else by.set(w, [row]); }
  }
  const pools = new Map<PhoiFamily, Pool>();
  const items: ScanItem[] = [];
  for (const p of pairs) {
    const m = phoiMarket(p.phoi);
    if (p.verdict !== "win" || !m || ipRiskOf(p.niche)) continue;
    const pool = pools.get(m) ?? poolOf(market, m.pt);
    pools.set(m, pool);
    const alts = (nicheText[p.niche] ?? p.niche).split("|").map((t) => Array.from(new Set(tokens(oneNumber(t.replace(/"/g, "")))))).filter((w) => w.length > 0);
    const own = new Set([...alts.flat(), ...tokens(p.niche)]);
    const say = m.say.map((s) => tokens(s));
    // Mẫu store đã có: đọc theo tên thật, và theo ngách khác đã làm trên cùng phôi
    const made = [...(titles.get(`${p.niche}|${p.phoi}`) ?? []), ...pairs.filter((x) => x.phoi === p.phoi && x.niche !== p.niche).map((x) => x.niche)].map((t) => new Set(tokens(oneNumber(t))));
    const special = (text: string) => extraWords(oneNumber(text), p.phoi).filter((w) => !own.has(w) && !NOT_DESIGN.has(w)).sort();
    const found = new Map<string, { words: string[]; asks: Map<string, number>; said: string; orders: number }>();
    const at = (words: string[]) => { const key = words.join(" "); const had = found.get(key) ?? { words, asks: new Map<string, number>(), said: "", orders: 0 }; found.set(key, had); return had; };
    for (const alt of alts) {
      const rare = alt.map((w) => by.get(w) ?? []).sort((a, b) => a.length - b.length)[0] ?? [];
      for (const r of rare) {
        if (!alt.every((w) => r.words.has(w)) || !(say.some((s) => s.every((w) => r.words.has(w))) || Array.from(GIFTED).some((w) => r.words.has(w)))) continue;
        const words = special(r.k);
        if (words.length && words.length <= 3) at(words).asks.set(r.k, r.v);
      }
    }
    for (const t of terms) {
      if (t.phoi !== p.phoi || !t.niches.includes(p.niche) || ipRiskOf(t.term)) continue;
      const words = special(t.term);
      if (!words.length || words.length > 3) continue;
      const f = at(words);
      f.orders += t.orders;
      // Câu mua xếp nhiều đơn trước nên câu đầu là câu tiêu biểu
      f.said ||= t.term;
    }
    const leads: DesignLead[] = [];
    const near = oneProductEach(Array.from(new Set(alts.flatMap((w) => inPool(pool, w.filter((x) => !/^\d+th$/.test(x)))))));
    // Tách chữ một lần cho mỗi mẫu, vì một cặp có thể có hàng trăm manh mối
    const listed = near.map((a) => ({ a, words: new Set(tokens(oneNumber(`${a.title} ${a.niche}`))) }));
    for (const f of found.values()) {
      const asks = Array.from(f.asks).sort((a, b) => b[1] - a[1]);
      const volume = asks.reduce((s, [, v]) => s + v, 0);
      if (made.some((words) => hasAll(words, f.words))) continue;
      if (volume < CLOSE_VOLUME && f.orders < PAID_ENOUGH) continue;
      const list = listed.filter((x) => hasAll(x.words, f.words)).map((x) => x.a);
      const strong = list.filter((a) => measured(a) && a.sales >= STRONG_SALES).length;
      // Phải có cả người tìm lẫn người mua, và chưa đông
      if (list.length >= CROWD_LIMIT || (!strong && !f.orders)) continue;
      leads.push({ word: f.words.join(" "), ask: asks[0]?.[0] ?? f.said, volume, crowd: list.length, strong, orders: f.orders });
    }
    if (!leads.length) continue;
    leads.sort((a, b) => b.orders - a.orders || b.volume - a.volume);
    const shown = leads.slice(0, MAX_LEADS);
    items.push({
      phoi: p.phoi, niche: p.niche, kind: kindOf(p.niche, nicheKinds), direction: "them_mau", like: { win: p.winSkus, tested: p.tested }, rate: p.tested ? p.winSkus / p.tested : 0,
      crowd: Math.min(...shown.map((l) => l.crowd)), item: shown.reduce((s, l) => s + l.volume, 0), gift: 0, keywords: shown.slice(0, 3).map((l) => l.ask),
      strong: null, strongHere: Math.max(...shown.map((l) => l.strong)), paid: shown.reduce((s, l) => s + l.orders, 0), lane: "win", enough: true, score: 1, profit: p.totals.profit, leads: shown,
    });
  }
  return items.sort((a, b) => (b.profit ?? 0) - (a.profit ?? 0));
}

export const leadText = (l: DesignLead): string =>
  `${l.word} ("${l.ask}", ${l.volume} lượt, ${l.crowd} mẫu, ${l.strong} mẫu bán chạy${l.orders ? `, store đã có ${l.orders} đơn` : ""})`;
