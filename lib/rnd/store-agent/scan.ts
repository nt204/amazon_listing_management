// Quét hết ngách trong dữ liệu thị trường × phôi store đang win, xếp hạng theo lịch sử win của chính store. Tính thuần: không DB, không AI.
// Kết quả là danh sách để kiểm tiếp (trang 1 Amazon, xem ảnh), chưa phải ý đã duyệt.
import { ipRiskOf } from "../ip-risk";
import { CROWD_LIMIT, ENOUGH_TESTED, keywordKey, matcher, oneProductEach, settled, stem, STRONG_SALES, tokens, withoutStrayKin, type DemandRule, type MarketAsin, type PairResult, type TrackRecord } from "./core";
import { kindOf, UNKNOWN_KIND } from "./niche-kinds";

/** Phôi ở Bảng mã → loại hàng trong dữ liệu quét, và cách khách gọi món đó khi tìm. */
export const PHOI_MARKET: Array<{ test: RegExp; pt: string[]; say: string[]; /** Món chỉ hợp người nhận là nữ (khay để nhẫn, khuyên tai). */ forHer?: boolean }> = [
  // Bảng đá để bàn có chân đỡ (BOZSPACER)
  { test: /^stone$/, pt: ["plaque", "stone", "desk plaque", "slate plate", "slate stone", "decorative stone"], say: ["plaque", "slate", "stone"] },
  { test: /blanket hoodie|hoodie blanket/, pt: ["blanket hoodie", "hoodie blanket", "wearable blanket hoodie"], say: ["blanket hoodie", "hoodie blanket", "wearable blanket"] },
  { test: /car coaster/, pt: ["car coaster"], say: ["car coaster"] },
  { test: /bunting/, pt: ["bunting", "bunting banner", "banner"], say: ["bunting", "banner"] },
  { test: /magnet/, pt: ["magnet", "fridge magnet"], say: ["magnet"] },
  { test: /wind chime/, pt: ["wind chime", "wind chimes"], say: ["wind chime"] },
  { test: /handkerchief/, pt: ["handkerchief"], say: ["handkerchief"] },
  { test: /block/, pt: ["block", "wooden block", "wood block", "block sign", "block decor", "box sign", "plaque"], say: ["block", "plaque", "box sign"] },
  { test: /plate/, pt: ["plate", "platter"], say: ["plate", "platter"] },
  { test: /^coin$/, pt: ["coin", "challenge coin"], say: ["coin"] },
  { test: /bracelet/, pt: ["bracelet"], say: ["bracelet"] },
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

/** Khách gọi cốc, ly bằng nhiều tên: "bullet thermos", "corgi mug" đều mua ly. */
const DRINKWARE = tokens("mug cup coffee thermos tumbler water bottle insulated travel drinking glasses");
/** Chữ còn lại của một câu gõ sau khi bỏ tên phôi, chữ tìm quà và chữ chung: "blue jay glass ornament" trên ornament → blue, jay. */
export function extraWords(term: string, phoi: string): string[] {
  const thing = new Set([...(phoiMarket(phoi)?.say ?? []).flatMap((s) => tokens(s)), ...tokens(phoi), ...(/mug|tumbler|cup/.test(phoi) ? DRINKWARE : [])]);
  return Array.from(new Set(tokens(receiverOf(term)))).filter((w) => !thing.has(w) && !GIFT.has(w) && !PLAIN.has(w) && !/^\d+$/.test(w));
}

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
  /** Phôi có win mà chưa khai báo trong PHOI_MARKET: chưa quét được, phải báo ra. */
  unmapped: string[];
}

/** "step dad" = "stepdad", "funny dad" = "dad", "christmas dog" = "dog". */
const plainName = (niche: string) => niche.toLowerCase().replace(/\b(step|god|grand) (?=(mom|mother|dad|father|son|daughter)\b)/g, "$1").replace(/\bgrandmother\b/g, "grandma").replace(/\bgrandfather\b/g, "grandpa").replace(/\b(funny|cute|best|christmas|lovers?|gifts?|first time|appreciation)\b/g, " ").trim() || niche;
export const nicheKey = (niche: string) => keywordKey(plainName(niche)) || tokens(niche).sort().join(" ");
const isWin = (p: PairResult) => p.verdict === "win" || p.verdict === "win_weak";
const inverted = <T>(rows: T[], words: (row: T) => Iterable<string>) => {
  const by = new Map<string, T[]>();
  for (const r of rows) for (const w of new Set(words(r))) { const l = by.get(w); if (l) l.push(r); else by.set(w, [r]); }
  return by;
};

const total = (l: Array<[string, number]>) => l.reduce((s, [, v]) => s + v, 0);
/** Từ khoá nói đúng ngách này: item = có gọi tên món, gift = tìm quà cho họ. */
function searchFinder(keywords: readonly KeywordRow[]) {
  const by = inverted(keywords.filter(([k]) => !ipRiskOf(k)).map(([k, v]) => ({ k, v, words: new Set(tokens(k)) })), (r) => r.words);
  return (niche: string[], say: string[][]) => {
    const found = { item: [] as Array<[string, number]>, gift: [] as Array<[string, number]> };
    const rare = niche.map((w) => by.get(w) ?? []).sort((a, b) => a.length - b.length)[0] ?? [];
    for (const { k, v, words: set } of rare) {
      if (!niche.every((w) => set.has(w))) continue;
      const receiver = new Set(tokens(receiverOf(k)));
      // "great" nằm trong PLAIN ("great gifts for grandma"), nên bà cố phải loại riêng
      const own = new Set(tokens(withoutStrayKin(receiverOf(k), niche.join(" "))));
      if (!niche.every((w) => own.has(w))) continue;
      const thing = say.find((s) => s.every((w) => set.has(w)));
      const extra = Array.from(receiver).filter((w) => !niche.includes(w) && !thing?.includes(w) && !GIFT.has(w) && !PLAIN.has(w) && !/^\d+$/.test(w));
      if (extra.length) continue;
      if (thing) found.item.push([k, v]);
      else if (Array.from(set).some((w) => GIFT.has(w)) && !NOT_A_GIFT.test(k)) found.gift.push([k, v]);
    }
    return found;
  };
}

/**
 * Store chưa đặt mức lượt tìm: lấy mức mà 3/4 số cặp đang win có số đều đạt (ít win quá thì tính cả cặp có lãi), không mượn mức của store khác.
 * Mức này là sàn nên không lấy mức giữa: lấy mức giữa thì nửa số mẫu win của chính store bị coi là thiếu người tìm. null = chưa đủ 4 cặp để tính.
 */
export function ruleFromWins(pairs: PairResult[], keywords: readonly KeywordRow[]): DemandRule | null {
  const searched = searchFinder(keywords);
  const from = (good: (p: PairResult) => boolean) => rule(pairs.filter(good).flatMap((p) => {
    const m = phoiMarket(p.phoi);
    if (!m) return [];
    const f = searched(Array.from(new Set(tokens(p.niche))), m.say.map((s) => tokens(s)));
    return [{ item: total(f.item), gift: total(f.gift) }];
  }));
  const rule = (sums: DemandRule[]): DemandRule | null => {
    const floor = (key: "item" | "gift") => { const v = sums.map((x) => x[key]).filter((x) => x > 0).sort((a, b) => a - b); return v.length >= 4 ? v[v.length >> 2] : null; };
    const item = floor("item");
    const gift = floor("gift");
    return item && gift ? { item: Math.max(500, item), gift: Math.max(2000, gift) } : null;
  };
  return from(isWin) ?? from((p) => isWin(p) || p.verdict === "profit");
}

/**
 * Kết quả của store theo kiểu ngách. "20th anniversary", "50th anniversary"… là một ngách làm nhiều năm: đếm một lần, win khi ít nhất nửa số năm win.
 * Không gộp thì một mẫu win thành hai chục ngách win.
 */
export function kindRecord(tested: PairResult[], nicheKinds: Record<string, string[]> = {}): Map<string, TrackRecord> {
  const groups = new Map<string, { kind: string; win: number; all: number }>();
  for (const p of tested) {
    const key = nicheKey(p.niche).split(" ").filter((w) => !/^\d+(st|nd|rd|th)?$/.test(w)).join(" ") || p.niche;
    const g = groups.get(key) ?? { kind: kindOf(p.niche, nicheKinds), win: 0, all: 0 };
    groups.set(key, { ...g, win: g.win + (isWin(p) ? 1 : 0), all: g.all + 1 });
  }
  const record = new Map<string, TrackRecord>();
  for (const g of groups.values()) {
    const r = record.get(g.kind) ?? { win: 0, tested: 0 };
    record.set(g.kind, { win: r.win + (g.win * 2 >= g.all ? 1 : 0), tested: r.tested + 1 });
  }
  return record;
}

export function scanStore(input: {
  pairs: PairResult[]; market: MarketAsin[]; keywords: readonly KeywordRow[]; rule: DemandRule; nicheKinds?: Record<string, string[]>;
  minListings?: number;
}): ScanReport {
  const { pairs, market, rule, nicheKinds = {}, minListings = 5 } = input;
  // Ngách trong dữ liệu quét, gộp các tên cùng nghĩa
  const niches = new Map<string, { name: string; words: string[]; items: MarketAsin[] }>();
  for (const a of market) {
    const key = nicheKey(a.niche);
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
  const searched = searchFinder(input.keywords);

  const items: ScanItem[] = [];
  const steps: ScanReport["steps"] = [];
  const kinds: ScanReport["kinds"] = [];
  const unmapped: string[] = [];
  // Nhiều phôi cùng loại hàng (glass / acrylic / ceramic ornament) dùng chung một bảng tra
  const pools = new Map<string, ReturnType<typeof poolOf>>();
  const poolOf = (pt: string[]) => {
    const words = new Map<MarketAsin, Set<string>>();
    for (const a of market) if (pt.includes(a.pt)) words.set(a, new Set(tokens(`${a.title} ${a.niche}`)));
    return { words, by: inverted(Array.from(words.keys()), (a) => words.get(a)!), crowd: new Map<string, number>() };
  };
  for (const phoi of Array.from(new Set(pairs.filter(isWin).map((p) => p.phoi)))) {
    const m = phoiMarket(phoi);
    if (!m) { unmapped.push(phoi); continue; }
    const mine = pairs.filter((p) => p.phoi === phoi);
    const tested = mine.filter((p) => settled(p.verdict));
    // Phôi mới có một hai cặp có kết quả thì một cặp win chưa nói lên gì
    if (tested.length < 3) continue;
    const base = tested.filter(isWin).length / tested.length;
    const record = kindRecord(tested, nicheKinds);
    for (const [kind, r] of record) kinds.push({ phoi, kind, ...r });
    const done = mine.map((p) => ({ key: nicheKey(p.niche), words: Array.from(new Set(tokens(p.niche))) }));
    const poolKey = m.pt.join("|");
    const pool = pools.get(poolKey) ?? poolOf(m.pt);
    pools.set(poolKey, pool);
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
      let crowd = pool.crowd.get(n.key);
      if (crowd == null) {
        const rare = n.words.map((w) => pool.by.get(w) ?? []).sort((a, b) => a.length - b.length)[0];
        crowd = oneProductEach(rare.filter((a) => n.words.every((w) => pool.words.get(a)!.has(w)))).length;
        pool.crowd.set(n.key, crowd);
      }
      const sure = known && like.win * 4 >= like.tested * 3;
      // Đã đông chỉ giữ khi kiểu này store win từ 3/4: thử một mẫu
      if (crowd >= CROWD_LIMIT && !sure) { step.crowded += 1; continue; }
      const found = searched(n.words, say);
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
  return { items, steps, kinds, unmapped };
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
  const wins = take("win", limit - tries.length);
  // Store ít kiểu win thì phần trống dành cho kiểu thử mới
  return [...wins, ...take("thu", limit - wins.length)];
}
