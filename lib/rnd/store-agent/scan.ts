// Quét hết ngách trong dữ liệu thị trường × phôi store đang win, xếp hạng theo lịch sử win của chính store. Tính thuần: không DB, không AI.
// Kết quả là danh sách để kiểm tiếp (trang 1 Amazon, xem ảnh), chưa phải ý đã duyệt.
import { ipRiskOf } from "../ip-risk";
import { CROWD_LIMIT, ENOUGH_TESTED, keywordKey, matcher, oneProductEach, stem, STRONG_SALES, tokens, type DemandRule, type MarketAsin, type PairResult, type TrackRecord } from "./core";
import { kindOf, UNKNOWN_KIND } from "./niche-kinds";

/** Phôi ở Bảng mã → loại hàng trong dữ liệu quét, và cách khách gọi món đó khi tìm. */
export const PHOI_MARKET: Array<{ test: RegExp; pt: string[]; say: string[]; /** Món chỉ hợp người nhận là nữ (khay để nhẫn, khuyên tai). */ forHer?: boolean }> = [
  { test: /ornament/, pt: ["ornament"], say: ["ornament"] },
  { test: /tray/, pt: ["jewelry dish", "trinket dish", "ring dish", "jewelry tray", "trinket tray", "dish", "tray", "ring holder"], say: ["jewelry dish", "trinket dish", "ring dish", "jewelry tray", "trinket tray", "ring holder"], forHer: true },
  { test: /mug/, pt: ["mug"], say: ["mug", "coffee cup"] },
  { test: /tumbler/, pt: ["tumbler"], say: ["tumbler"] },
  { test: /suncatcher/, pt: ["suncatcher"], say: ["suncatcher", "sun catcher"] },
  { test: /card/, pt: ["card", "greeting card"], say: ["card"] },
  { test: /cake topper/, pt: ["cake topper"], say: ["cake topper"] },
  { test: /garden flag/, pt: ["garden flag", "flag"], say: ["garden flag"] },
  { test: /blanket/, pt: ["blanket"], say: ["blanket", "throw"] },
];
export const phoiMarket = (phoi: string) => PHOI_MARKET.find((p) => p.test.test(phoi)) ?? null;

const stems = (text: string) => new Set(text.split(" ").map(stem));
const GIFT = stems("gift present keepsake decor decoration souvenir");
/** Chữ được phép đi kèm tên ngách. Có chữ lạ ("dallas COWBOYS ornament", "WHITE elephant gifts") là đang tìm thứ khác, không cộng. */
const PLAIN = stems("a an the of for to from in on as and or with my your our best funny cute unique cool great good small big new idea ideas christmas xmas holiday tree hanging personalized custom men man women woman him her adult kids girl boy male female lover fan 2024 2025 2026 2027 glass crystal ceramic acrylic wooden wood metal set who love day birthday");
const NOT_A_GIFT = /\bgift (cards?|shops?|bags?|wrap|wrapping|baskets?|certificates?|box(es)?)\b/i;
/** Tên ngách chung chung, kiểu dáng, dịp cả nước: không phải một nhóm người mua. */
const VAGUE = new Set("general|christmas|other|unknown|none|personalized|custom|holiday|family|home decor|decor|gift|party|outdoor|vintage|aesthetic|funny|cute|novelty|santa|tree|christmas tree|winter|snowman|snowflake|reindeer|baby|gag|gag gift|prank|old man|kitchen|office|fashion|pattern|quote|motivational|inspirational|white elephant|mother day|father day|kids christmas|sibling|parents|women|men|girl|boy|kid".split("|").map((n) => tokens(n).sort().join(" ")));
const FOR_HIM = matcher("dad|daddy|father|grandpa|grandfather|papa|papaw|pawpaw|abuelo|opa|brother|son|grandson|nephew|uncle|godfather|godson|stepdad|stepson|husband|boyfriend|fiance|groom|groomsmen|groomsman|best man|men|man|guy|boy");
/** Từ khoá "gift from daughter": daughter là người tặng, không phải người nhận. */
const receiverOf = (keyword: string) => keyword.toLowerCase().split(/\bfrom\b/)[0];

export type KeywordRow = readonly [string, number, ...unknown[]];
export interface ScanItem {
  phoi: string; niche: string; kind: string;
  /** Kết quả của store: kiểu này trên đúng phôi này. */
  like: TrackRecord;
  /** Tỷ lệ win ước theo like, ít số thì kéo về mức chung của phôi. */
  rate: number;
  crowd: number; item: number; gift: number; keywords: string[];
  /** Mẫu bán từ 50/tháng cho ngách này ở mọi phôi. */
  strong: number;
  /** strong = kiểu store hay win; thu = kiểu store chưa có đủ kết quả. */
  lane: "win" | "thu"; enough: boolean; score: number;
}
export interface ScanReport {
  items: ScanItem[];
  /** Mỗi phôi: số ngách rơi ở từng bước. */
  steps: Array<{ phoi: string; seen: number; done: number; crowded: number; noSearch: number; poorKind: number; kept: number }>;
  kinds: Array<{ phoi: string; kind: string } & TrackRecord>;
}

/** "step dad" = "stepdad", "funny dad" = "dad", "christmas dog" = "dog". */
const plainName = (niche: string) => niche.toLowerCase().replace(/\b(step|god|grand) (?=(mom|mother|dad|father|son|daughter)\b)/g, "$1").replace(/\bgrandmother\b/g, "grandma").replace(/\bgrandfather\b/g, "grandpa").replace(/\b(funny|cute|best|christmas|lovers?|gifts?|first time|appreciation)\b/g, " ").trim() || niche;
const canon = (niche: string) => keywordKey(plainName(niche)) || tokens(niche).sort().join(" ");
const isWin = (p: PairResult) => p.verdict === "win" || p.verdict === "win_weak";
const inverted = <T>(rows: T[], words: (row: T) => Iterable<string>) => {
  const by = new Map<string, T[]>();
  for (const r of rows) for (const w of new Set(words(r))) { const l = by.get(w); if (l) l.push(r); else by.set(w, [r]); }
  return by;
};

export function scanStore(input: {
  pairs: PairResult[]; market: MarketAsin[]; keywords: readonly KeywordRow[]; rule: DemandRule; nicheKinds?: Record<string, string[]>;
  /** Cặp đã cân nhắc rồi bỏ hoặc đã có trong báo cáo. */
  skip?: Array<{ niche: string; phoi: string }>; minListings?: number;
}): ScanReport {
  const { pairs, market, rule, nicheKinds = {}, minListings = 5 } = input;
  // Ngách trong dữ liệu quét, gộp các tên cùng nghĩa
  const niches = new Map<string, { name: string; words: string[]; items: MarketAsin[] }>();
  for (const a of market) {
    const key = canon(a.niche);
    const n = niches.get(key);
    if (n) n.items.push(a); else niches.set(key, { name: a.niche, words: [], items: [a] });
  }
  // Tên của nhóm là cách gọi có nhiều mẫu nhất
  for (const n of niches.values()) {
    const count = new Map<string, number>();
    for (const a of n.items) count.set(a.niche, (count.get(a.niche) ?? 0) + 1);
    n.name = Array.from(count).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    n.words = Array.from(new Set(tokens(n.name)));
  }
  const real = Array.from(niches, ([key, n]) => ({ key, ...n }))
    .filter((n) => n.words.length > 0 && n.items.length >= minListings && !VAGUE.has([...n.words].sort().join(" ")) && !ipRiskOf(n.name))
    .map((n) => { const own = oneProductEach(n.items); return { ...n, kind: kindOf(n.name, nicheKinds), listings: own.length, strong: own.filter((a) => a.sales >= STRONG_SALES).length }; })
    .filter((n) => n.listings >= minListings);
  const words = inverted(input.keywords.filter(([k]) => !ipRiskOf(k)).map(([k, v]) => ({ k, v, words: new Set(tokens(k)) })), (r) => r.words);

  const items: ScanItem[] = [];
  const steps: ScanReport["steps"] = [];
  const kinds: ScanReport["kinds"] = [];
  for (const phoi of Array.from(new Set(pairs.filter(isWin).map((p) => p.phoi)))) {
    const m = phoiMarket(phoi);
    if (!m) continue;
    const mine = pairs.filter((p) => p.phoi === phoi);
    const tested = mine.filter((p) => p.verdict !== "new");
    // Phôi mới có một hai cặp có kết quả thì một cặp win chưa nói lên gì
    if (tested.length < 3) continue;
    const base = tested.filter(isWin).length / tested.length;
    const record = new Map<string, TrackRecord>();
    for (const p of tested) {
      const kind = kindOf(p.niche, nicheKinds);
      const r = record.get(kind) ?? { win: 0, tested: 0 };
      record.set(kind, { win: r.win + (isWin(p) ? 1 : 0), tested: r.tested + 1 });
    }
    for (const [kind, r] of record) kinds.push({ phoi, kind, ...r });
    const done = [...mine, ...(input.skip ?? []).filter((s) => s.phoi.trim().toLowerCase() === phoi)].map((p) => ({ key: canon(p.niche), words: Array.from(new Set(tokens(p.niche))) }));
    const pts = new Set(m.pt);
    const pool = inverted(market.filter((a) => pts.has(a.pt)), (a) => tokens(`${a.title} ${a.niche}`));
    const poolWords = new Map<MarketAsin, Set<string>>();
    const wordsOf = (a: MarketAsin) => { let w = poolWords.get(a); if (!w) poolWords.set(a, (w = new Set(tokens(`${a.title} ${a.niche}`)))); return w; };
    const say = m.say.map((s) => tokens(s));
    const step = { phoi, seen: 0, done: 0, crowded: 0, noSearch: 0, poorKind: 0, kept: 0 };
    for (const n of real) {
      if (m.forHer && FOR_HIM(n.name) && !/\b(mom|mother|daughter|sister) in law\b/.test(n.name)) continue;
      step.seen += 1;
      // "mom" đã làm không có nghĩa "step mom" đã làm; với ngách khác thì "dachshund mom" vẫn là dachshund
      const exact = n.kind === "người trong nhà" || n.kind === "đám cưới";
      if (done.some((d) => d.key === n.key || (!exact && (d.words.every((w) => n.words.includes(w)) || n.words.every((w) => d.words.includes(w)))))) { step.done += 1; continue; }
      const like = record.get(n.kind) ?? { win: 0, tested: 0 };
      const rate = (like.win + base * ENOUGH_TESTED) / (like.tested + ENOUGH_TESTED);
      const known = like.tested >= ENOUGH_TESTED && n.kind !== UNKNOWN_KIND;
      if (known && like.win * 2 < like.tested) { step.poorKind += 1; continue; }
      const rare = <T,>(by: Map<string, T[]>) => n.words.map((w) => by.get(w) ?? []).sort((a, b) => a.length - b.length)[0];
      const crowd = oneProductEach(rare(pool).filter((a) => n.words.every((w) => wordsOf(a).has(w)))).length;
      const sure = known && like.win * 4 >= like.tested * 3;
      // Đã đông chỉ giữ khi kiểu này store win từ 3/4: thử một mẫu
      if (crowd >= CROWD_LIMIT && !sure) { step.crowded += 1; continue; }
      const found = { item: [] as Array<[string, number]>, gift: [] as Array<[string, number]> };
      for (const { k, v, words: set } of rare(words)) {
        if (!n.words.every((w) => set.has(w))) continue;
        const receiver = new Set(tokens(receiverOf(k)));
        if (!n.words.every((w) => receiver.has(w))) continue;
        const thing = say.find((s) => s.every((w) => set.has(w)));
        const extra = Array.from(receiver).filter((w) => !n.words.includes(w) && !thing?.includes(w) && !GIFT.has(w) && !PLAIN.has(w) && !/^\d+$/.test(w));
        if (extra.length) continue;
        if (thing) found.item.push([k, v]);
        else if (Array.from(set).some((w) => GIFT.has(w)) && !NOT_A_GIFT.test(k)) found.gift.push([k, v]);
      }
      const total = (l: Array<[string, number]>) => l.reduce((s, [, v]) => s + v, 0);
      const item = total(found.item);
      const gift = total(found.gift);
      // Lượt tìm "quà cho mẹ" chỉ nói có người mua quà, không nói họ muốn món này: chỉ tính khi store đã chứng minh kiểu này hợp phôi này
      const enough = item >= rule.item || (sure && gift >= rule.gift);
      const reach = Math.max(item / rule.item, sure ? gift / rule.gift : 0);
      // Chưa đủ mức vẫn giữ nếu được 1/5: mức là sàn nhu cầu, và kho từ khoá còn thiếu
      if (reach < 0.2 && !sure) { step.noSearch += 1; continue; }
      step.kept += 1;
      const best = (!sure || item / rule.item >= gift / rule.gift ? found.item : found.gift).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
      items.push({
        phoi, niche: n.name, kind: n.kind, like, rate, crowd, item, gift, keywords: best, strong: n.strong, lane: known ? "win" : "thu", enough,
        // Tỷ lệ win của store là chính; nhu cầu và độ thưa chỉ phân thứ tự trong cùng mức
        score: rate * (0.6 + 0.4 * Math.min(1, reach)) * (crowd < CROWD_LIMIT ? 1 : 0.7) * (n.kind === UNKNOWN_KIND ? 0.7 : 1),
      });
    }
    steps.push(step);
  }
  items.sort((a, b) => b.score - a.score || b.item + b.gift - a.item - a.gift);
  return { items, steps, kinds };
}

/** Lấy `limit` cặp đầu: phần `explore` dành cho kiểu store chưa có đủ kết quả, và không để một phôi × kiểu chiếm hết. */
export function shortlist(items: ScanItem[], limit = 100, explore = 0.3, perKind = 30): ScanItem[] {
  const take = (lane: ScanItem["lane"], max: number) => {
    const used = new Map<string, number>();
    return items.filter((i) => {
      if (i.lane !== lane) return false;
      const key = `${i.phoi}|${i.kind}`;
      const n = (used.get(key) ?? 0) + 1;
      used.set(key, n);
      return n <= (lane === "win" && i.like.win * 4 >= i.like.tested * 3 ? perKind : Math.ceil(perKind / 4));
    }).slice(0, max);
  };
  const tries = take("thu", Math.round(limit * explore));
  return [...take("win", limit - tries.length), ...tries];
}
