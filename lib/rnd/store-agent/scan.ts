// Quét hết ngách trong dữ liệu thị trường × phôi store đang win, xếp hạng theo lịch sử win của chính store. Tính thuần: không DB, không AI.
// Kết quả là danh sách để kiểm tiếp (trang 1 Amazon, xem ảnh), chưa phải ý đã duyệt.
import type { PhoiSource } from "./app-report";
import type { DesignLead } from "./scan-mau";
import { ipRiskOf, makerOf } from "../ip-risk";
import { asksForGift, CROWD_LIMIT, ENOUGH_TESTED, keywordKey, matcher, oneProductEach, settled, stem, STRONG_SALES, tokens, withoutStrayKin, type DemandRule, type MarketAsin, type PairResult, type TrackRecord } from "./core";
import { kindOf, UNKNOWN_KIND } from "./niche-kinds";

export interface PhoiFamily {
  test: RegExp; pt: string[]; say: string[];
  /** Món chỉ hợp người nhận là nữ (khay để nhẫn, khuyên tai). */
  forHer?: boolean;
  /** Tên dùng khi đề xuất cho store chưa làm món này bao giờ. Không ghi = không tự đề xuất. */
  fresh?: string;
}
/** Phôi ở Bảng mã → loại hàng trong dữ liệu quét, và cách khách gọi món đó khi tìm. Phôi lấy dòng khớp đầu tiên, nên dòng mới thêm ở cuối. */
export const PHOI_MARKET: PhoiFamily[] = [
  // Bảng đá để bàn có chân đỡ (BOZSPACER)
  { test: /^stone$/, pt: ["plaque", "stone", "desk plaque", "slate plate", "slate stone", "decorative stone"], say: ["plaque", "slate", "stone"], fresh: "desk plaque" },
  { test: /blanket hoodie|hoodie blanket/, pt: ["blanket hoodie", "hoodie blanket", "wearable blanket hoodie"], say: ["blanket hoodie", "hoodie blanket", "wearable blanket"], fresh: "blanket hoodie" },
  { test: /car coaster/, pt: ["car coaster"], say: ["car coaster"], fresh: "car coaster" },
  { test: /bunting/, pt: ["bunting", "bunting banner", "banner"], say: ["bunting", "banner"] },
  { test: /magnet/, pt: ["magnet", "fridge magnet"], say: ["magnet"], fresh: "magnet" },
  { test: /wind chime/, pt: ["wind chime", "wind chimes"], say: ["wind chime"], fresh: "wind chime" },
  { test: /handkerchief/, pt: ["handkerchief"], say: ["handkerchief"], fresh: "handkerchief" },
  { test: /block/, pt: ["block", "wooden block", "wood block", "block sign", "block decor", "box sign", "plaque"], say: ["block", "plaque", "box sign"], fresh: "wooden block" },
  { test: /plate/, pt: ["plate", "platter"], say: ["plate", "platter"], fresh: "plate" },
  { test: /^coin$/, pt: ["coin", "challenge coin"], say: ["coin"], fresh: "coin" },
  { test: /bracelet/, pt: ["bracelet"], say: ["bracelet"], fresh: "bracelet" },
  { test: /ornament/, pt: ["ornament"], say: ["ornament"], fresh: "ornament" },
  { test: /tray/, pt: ["jewelry dish", "trinket dish", "ring dish", "jewelry tray", "trinket tray", "dish", "tray", "ring holder"], say: ["jewelry dish", "trinket dish", "ring dish", "jewelry tray", "trinket tray", "ring holder"], forHer: true, fresh: "jewelry tray" },
  { test: /mug/, pt: ["mug"], say: ["mug", "coffee cup"], fresh: "mug" },
  { test: /tumbler/, pt: ["tumbler"], say: ["tumbler"], fresh: "tumbler" },
  { test: /suncatcher/, pt: ["suncatcher"], say: ["suncatcher", "sun catcher"], fresh: "suncatcher" },
  { test: /card/, pt: ["card", "greeting card"], say: ["card"], fresh: "card" },
  { test: /cake topper/, pt: ["cake topper"], say: ["cake topper"], fresh: "cake topper" },
  { test: /garden flag/, pt: ["garden flag", "flag"], say: ["garden flag"], fresh: "garden flag" },
  { test: /blanket/, pt: ["blanket"], say: ["blanket", "throw"], fresh: "blanket" },
  { test: /water bottle/, pt: ["water bottle"], say: ["water bottle"], fresh: "water bottle" },
  { test: /whiske?y glass/, pt: ["whiskey glass"], say: ["whiskey glass", "whiskey glasses", "bourbon glass", "rocks glass"], fresh: "whiskey glass" },
  { test: /wine glass/, pt: ["wine glass"], say: ["wine glass", "wine glasses"], fresh: "wine glass" },
  { test: /shot glass/, pt: ["shot glass"], say: ["shot glass", "shot glasses"], fresh: "shot glass" },
  { test: /glass cup|glass can/, pt: ["glass cup"], say: ["glass cup", "glass cups", "iced coffee cup"], fresh: "glass cup" },
  { test: /can cooler|koozie/, pt: ["can cooler"], say: ["can cooler", "koozie"], fresh: "can cooler" },
  { test: /wallet/, pt: ["wallet"], say: ["wallet"], fresh: "wallet" },
  { test: /cutting board/, pt: ["cutting board"], say: ["cutting board", "charcuterie board"], fresh: "cutting board" },
  { test: /night light/, pt: ["night light"], say: ["night light", "lamp"], fresh: "night light" },
  { test: /keychain/, pt: ["keychain"], say: ["keychain", "key chain"], fresh: "keychain" },
  { test: /coaster/, pt: ["coaster"], say: ["coaster", "coasters"], fresh: "coaster" },
  { test: /(kitchen|dish|tea) towel/, pt: ["kitchen towel", "dish towel"], say: ["kitchen towel", "dish towel", "tea towel"], fresh: "kitchen towel" },
  { test: /(picture|photo) frame/, pt: ["picture frame", "photo frame", "frame"], say: ["picture frame", "photo frame", "frame"], fresh: "picture frame" },
  { test: /bookmark/, pt: ["bookmark"], say: ["bookmark"], fresh: "bookmark" },
  { test: /(makeup|cosmetic) bag/, pt: ["makeup bag", "cosmetic bag"], say: ["makeup bag", "cosmetic bag"], fresh: "makeup bag" },
  { test: /tote/, pt: ["tote bag", "tote"], say: ["tote bag", "tote"], fresh: "tote bag" },
  { test: /doormat|door mat/, pt: ["doormat"], say: ["doormat", "door mat"], fresh: "doormat" },
  { test: /pillow/, pt: ["pillow", "pillow cover"], say: ["pillow", "pillow cover", "throw pillow"], fresh: "pillow cover" },
  // Món nhiều ngách đang win có mua mà trước 29/12/2026 máy chưa quét
  { test: /sign/, pt: ["sign", "wood sign", "door sign"], say: ["sign"], fresh: "wooden sign" },
  { test: /candle(?! holder)/, pt: ["candle"], say: ["candle"], fresh: "candle" },
  { test: /sock/, pt: ["sock", "socks"], say: ["sock"], fresh: "sock" },
  { test: /notebook|journal/, pt: ["notebook", "journal"], say: ["notebook", "journal"], fresh: "notebook" },
  { test: /apron/, pt: ["apron"], say: ["apron"], fresh: "apron" },
  { test: /puzzle/, pt: ["puzzle", "jigsaw puzzle"], say: ["puzzle"], fresh: "puzzle" },
  { test: /wine bag/, pt: ["wine bag"], say: ["wine bag"], fresh: "wine bag" },
  { test: /badge reel/, pt: ["badge reel"], say: ["badge reel"], fresh: "badge reel" },
  { test: /spoon/, pt: ["spoon"], say: ["spoon"], fresh: "spoon" },
  { test: /\bhat\b/, pt: ["hat", "baseball cap"], say: ["hat"], fresh: "hat" },
  // "resin" ở Bảng mã BOZSPACER là tượng để bàn; đúc theo khuôn, không in theo mẫu được nên không tự đề xuất cho store khác
  { test: /^resin$|figurine/, pt: ["figurine", "statue", "sculpture"], say: ["figurine", "statue"] },
  { test: /book nook/, pt: ["book nook"], say: ["book nook"], fresh: "book nook" },
  { test: /stole/, pt: ["graduation stole", "stole", "graduation sash"], say: ["graduation stole", "stole"], fresh: "graduation stole" },
  { test: /handprint/, pt: ["handprint kit"], say: ["handprint kit", "handprint"] },
];
export const phoiMarket = (phoi: string) => PHOI_MARKET.find((p) => p.test.test(phoi)) ?? PHOI_MARKET.find((p) => p.fresh === phoi) ?? null;

const stems = (text: string) => new Set(text.split(" ").map(stem));
const GIFT = stems("gift present keepsake decor decoration souvenir");
/** Chữ được phép đi kèm tên ngách. Có chữ lạ ("dallas COWBOYS ornament", "WHITE elephant gifts") là đang tìm thứ khác, không cộng. */
const PLAIN = stems("a an the of for to from in on as and or with my your our best funny cute unique cool great good small big new idea ideas christmas xmas holiday tree hanging personalized custom men man women woman him her adult kids girl boy male female lover fan 2024 2025 2026 2027 glass crystal ceramic acrylic wooden wood metal set who love day birthday");
export const NOT_A_GIFT = /\bgift (cards?|shops?|bags?|wrap|wrapping|baskets?|certificates?|box(es)?)\b/i;
/** Tên ngách chung chung, kiểu dáng, dịp cả nước: không phải một nhóm người mua. */
const VAGUE_NAMES = new Set("general|christmas|other|unknown|none|personalized|custom|holiday|family|home decor|decor|gift|party|outdoor|vintage|aesthetic|funny|cute|novelty|santa|tree|christmas tree|winter|snowman|snowflake|reindeer|baby|gag|gag gift|prank|old man|kitchen|office|fashion|pattern|quote|motivational|inspirational|white elephant|mother day|father day|kids christmas|sibling|parents|women|men|girl|boy|kid".split("|").map((n) => tokens(n).sort().join(" ")));
export const isVague = (words: string[]) => VAGUE_NAMES.has([...words].sort().join(" "));
const FOR_HIM = matcher("dad|daddy|father|grandpa|grandfather|papa|papaw|pawpaw|abuelo|opa|brother|son|grandson|nephew|uncle|godfather|godson|stepdad|stepson|husband|boyfriend|fiance|groom|groomsmen|groomsman|best man|men|man|guy|boy");
/** Khay nữ trang, khuyên tai cho bố thì không ai mua; "sister in law" có chữ law nhưng vẫn là nữ. */
export const wrongReceiver = (m: PhoiFamily, niche: string) => Boolean(m.forHer) && FOR_HIM(niche) && !/\b(mom|mother|daughter|sister) in law\b/.test(niche);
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
/** Từ chừng này đơn quảng cáo thì cặp phải có người xét, máy không tự bỏ. Một hai đơn có thể là tình cờ. */
export const PAID_ENOUGH = 5;
/** Chữ khách gõ rồi mua phôi này của store mà không phải tên ngách nào store đã gắn (bought.ts otherNiches). */
export interface PaidLead { phoi: string; word: string; orders: number }
export interface ScanItem {
  phoi: string; niche: string; kind: string;
  /** ngach_moi: phôi đang win × ngách khác. ghep_win: ngách đang win × phôi đang win chưa ghép. phoi_moi: ngách đang win × phôi store chưa win hoặc chưa làm. them_mau: cặp đang win còn thiếu mẫu (scan-mau.ts). */
  direction: "ngach_moi" | "ghep_win" | "phoi_moi" | "them_mau";
  /** Kết quả của store: kiểu này trên đúng phôi này. */
  like: TrackRecord;
  /** Tỷ lệ win ước theo like, ít số thì kéo về mức chung của phôi. */
  rate: number;
  crowd: number; item: number; gift: number; keywords: string[];
  /** Mẫu bán từ 50/tháng cho ngách này ở mọi phôi. null = chữ khách gõ, dữ liệu thị trường không có ngách tên này. */
  strong: number | null;
  /** Đơn quảng cáo 60 ngày của store trên phôi này từ câu có nhắc ngách. */
  paid: number;
  /** Hướng thêm phôi: ngách này đang win trên phôi nào, và bao nhiêu mẫu của món này bán từ 50/tháng cho ngách. */
  winsOn?: string[]; strongHere?: number;
  /** Ngách này chưa ai bán mạnh món đó, nhưng các ngách cùng kiểu thì đang bán được mà còn ít người bán: mang món sang thử. */
  soldAt?: string[];
  /** Hướng thêm mẫu: các mẫu khách đang tìm và mua mà store chưa có, và lãi của cặp. */
  leads?: DesignLead[]; profit?: number;
  /** Phôi dễ hay khó có, xem phoi-source.ts. */
  source?: PhoiSource;
  /** win = kiểu store hay win; thu = kiểu store chưa có đủ kết quả; mua = khách đã gõ rồi mua, dù đông hay ít người tìm. */
  lane: "win" | "thu" | "mua"; enough: boolean;
  /** Chưa đủ lượt tìm gọi đúng món nhưng có từ 1/5, và cộng với lượt tìm quà thì đạt mức của store. Bằng chứng yếu hơn enough nên xét sau. */
  mixed?: boolean;
  score: number;
  /** Team mở lại cặp AI đã bỏ: phải có trong đợt kế và phải mở trang 1 mới được bỏ lần nữa. */
  reopened?: boolean;
  /** Báo cáo đang để sau, còn thiếu thông tin: lần quét nào cũng đưa lại, chế độ chạy tới hết thì bỏ qua. */
  waiting?: boolean;
  /** Cặp chuyển từ store này sang theo bảng phân ngách (niche-moves.ts): vào đợt kế, AI xét lại từ đầu. */
  movedFrom?: string;
}
export interface ScanReport {
  items: ScanItem[];
  /** Mỗi phôi: số ngách rơi ở từng bước. */
  steps: Array<{ phoi: string; seen: number; done: number; crowded: number; noSearch: number; poorKind: number; kept: number }>;
  kinds: Array<{ phoi: string; kind: string } & TrackRecord>;
  /** Phôi có win mà chưa khai báo trong PHOI_MARKET: chưa quét được, phải báo ra. */
  unmapped: string[];
  /** Tên hãng và tên store đã bỏ: in ra để thấy ngay nếu bỏ nhầm. */
  makers: string[];
}

/** "step dad" = "stepdad", "funny dad" = "dad", "christmas dog" = "dog". */
const plainName = (niche: string) => niche.toLowerCase().replace(/\b(step|god|grand) (?=(mom|mother|dad|father|son|daughter)\b)/g, "$1").replace(/\bgrandmother\b/g, "grandma").replace(/\bgrandfather\b/g, "grandpa").replace(/\b(funny|cute|best|christmas|lovers?|gifts?|first time|appreciation)\b/g, " ").trim() || niche;
export const nicheKey = (niche: string) => keywordKey(plainName(niche)) || tokens(niche).sort().join(" ");
/** "20th anniversary", "50th anniversary" là một ngách làm nhiều năm. */
export const yearless = (niche: string) => nicheKey(niche).split(" ").filter((w) => !/^\d+(st|nd|rd|th)?$/.test(w)).join(" ") || niche;
export const isWin = (p: PairResult) => p.verdict === "win" || p.verdict === "win_weak";
const inverted = <T>(rows: T[], words: (row: T) => Iterable<string>) => {
  const by = new Map<string, T[]>();
  for (const r of rows) for (const w of new Set(words(r))) { const l = by.get(w); if (l) l.push(r); else by.set(w, [r]); }
  return by;
};

/** Mọi mẫu thuộc một loại hàng, tra được theo chữ. */
export interface Pool { words: Map<MarketAsin, Set<string>>; by: Map<string, MarketAsin[]> }
export function poolOf(market: MarketAsin[], pt: string[]): Pool {
  const want = new Set(pt);
  const words = new Map<MarketAsin, Set<string>>();
  for (const a of market) if (want.has(a.pt)) words.set(a, new Set(tokens(`${a.title} ${a.niche}`)));
  return { words, by: inverted(Array.from(words.keys()), (a) => words.get(a)!) };
}
/** Mẫu trong nhóm có đủ các chữ của ngách. */
export function inPool(pool: Pool, words: string[]): MarketAsin[] {
  const rare = words.map((w) => pool.by.get(w) ?? []).sort((a, b) => a.length - b.length)[0] ?? [];
  return rare.filter((a) => words.every((w) => pool.words.get(a)!.has(w)));
}
/** Store đã làm ngách này chưa. "mom" đã làm không có nghĩa "step mom" đã làm; với ngách khác thì "dachshund mom" vẫn là dachshund. */
export function alreadyDone(done: Array<{ key: string; words: string[] }>, n: { key: string; words: string[]; kind: string }): boolean {
  const exact = n.kind === "người trong nhà" || n.kind === "đám cưới";
  return done.some((d) => d.key === n.key || (!exact && (d.words.every((w) => n.words.includes(w)) || n.words.every((w) => d.words.includes(w)))));
}

export const total = (l: Array<[string, number]>) => l.reduce((s, [, v]) => s + v, 0);
/** Từ khoá nói đúng ngách này: item = có gọi tên món, gift = tìm quà cho họ. */
export function searchFinder(keywords: readonly KeywordRow[]) {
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
      else if (asksForGift(k) && !NOT_A_GIFT.test(k)) found.gift.push([k, v]);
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
    const key = yearless(p.niche);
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
  /** Đơn quảng cáo của store cho ngách trên phôi, và những chữ khách gõ rồi mua mà chưa phải ngách nào. */
  paid?: (niche: string, phoi: string) => number; leads?: PaidLead[]; minPaid?: number;
  /** Tên store: khách gõ tên store thì không phải một ngách. */
  store?: string;
  /** Nhãn Bảng mã rộng hơn chữ khách gõ: "traveling" → "italy|jamaica". Ngách nằm trong đó là store đã làm. */
  nicheText?: Record<string, string>;
}): ScanReport {
  const { pairs, market, rule, nicheKinds = {}, nicheText = {}, minListings = 5, paid = () => 0, leads = [], minPaid = PAID_ENOUGH } = input;
  const makers = new Set<string>();
  const isMaker = (name: string) => {
    const hit = Boolean(makerOf(name)) || (input.store != null && nicheKey(name) === nicheKey(input.store));
    if (hit) makers.add(name);
    return hit;
  };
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
    .filter((n) => n.words.length > 0 && n.items.length >= minListings && !isVague(n.words) && !ipRiskOf(n.name) && !isMaker(n.name))
    .map((n) => { const own = oneProductEach(n.items); return { ...n, kind: kindOf(n.name, nicheKinds), listings: own.length, strong: own.filter((a) => a.sales >= STRONG_SALES).length }; })
    .filter((n) => n.listings >= minListings);
  const searched = searchFinder(input.keywords);
  const named = new Set(real.map((n) => n.key));
  const leadsOn = (phoi: string) => leads.filter((l) => l.phoi === phoi && l.orders >= minPaid && !ipRiskOf(l.word) && !isMaker(l.word))
    .map((l) => ({ key: nicheKey(l.word), name: l.word, words: Array.from(new Set(tokens(l.word))), kind: kindOf(l.word, nicheKinds), strong: null, orders: l.orders }))
    .filter((l) => l.words.length > 0 && !named.has(l.key) && !isVague(l.words));

  const items: ScanItem[] = [];
  const steps: ScanReport["steps"] = [];
  const kinds: ScanReport["kinds"] = [];
  const unmapped: string[] = [];
  // Nhiều phôi cùng loại hàng (glass / acrylic / ceramic ornament) dùng chung một bảng tra
  const pools = new Map<string, Pool & { crowd: Map<string, number> }>();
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
    const inside = new Set(mine.flatMap((p) => (nicheText[p.niche] ?? "").split("|").filter((t) => t.trim()).map(nicheKey)));
    const poolKey = m.pt.join("|");
    const pool = pools.get(poolKey) ?? { ...poolOf(market, m.pt), crowd: new Map<string, number>() };
    pools.set(poolKey, pool);
    const say = m.say.map((s) => tokens(s));
    const step = { phoi, seen: 0, done: 0, crowded: 0, noSearch: 0, poorKind: 0, kept: 0 };
    for (const n of [...real.map((r) => ({ ...r, orders: null })), ...leadsOn(phoi)]) {
      if (n.orders == null && wrongReceiver(m, n.name)) continue;
      step.seen += 1;
      if (inside.has(n.key) || alreadyDone(done, n)) { step.done += 1; continue; }
      const orders = n.orders ?? paid(n.name, phoi);
      // Người đã trả tiền là bằng chứng mạnh hơn mọi số bên dưới: đông, ít người tìm hay kiểu hay thua thì vẫn đưa cho người xét
      const buys = orders >= minPaid;
      const like = record.get(n.kind) ?? { win: 0, tested: 0 };
      const rate = (like.win + base * ENOUGH_TESTED) / (like.tested + ENOUGH_TESTED);
      const known = like.tested >= ENOUGH_TESTED && n.kind !== UNKNOWN_KIND;
      if (known && like.win * 2 < like.tested && !buys) { step.poorKind += 1; continue; }
      let crowd = pool.crowd.get(n.key);
      if (crowd == null) {
        crowd = oneProductEach(inPool(pool, n.words)).length;
        pool.crowd.set(n.key, crowd);
      }
      const sure = known && like.win * 4 >= like.tested * 3;
      // Đã đông chỉ giữ khi kiểu này store win từ 3/4: thử một mẫu
      if (crowd >= CROWD_LIMIT && !sure && !buys) { step.crowded += 1; continue; }
      const found = searched(n.words, say);
      const item = total(found.item);
      const gift = total(found.gift);
      // Lượt tìm "quà cho mẹ" chỉ nói có người mua quà, không nói họ muốn món này: chỉ tính khi store đã chứng minh kiểu này hợp phôi này
      const enough = item >= rule.item || (sure && gift >= rule.gift);
      const reach = Math.max(item / rule.item, sure ? gift / rule.gift : 0);
      // Chưa đủ mức vẫn giữ nếu được 1/5: mức là sàn nhu cầu, và kho từ khoá còn thiếu
      if (reach < 0.2 && !sure && !buys) { step.noSearch += 1; continue; }
      step.kept += 1;
      const best = (!sure || item / rule.item >= gift / rule.gift ? found.item : found.gift).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
      items.push({
        phoi, niche: n.name, kind: n.kind, direction: "ngach_moi", like, rate, crowd, item, gift, keywords: best, strong: n.strong, paid: orders, lane: buys ? "mua" : known ? "win" : "thu", enough,
        mixed: !enough && item >= rule.item * 0.2 && item / rule.item + gift / rule.gift >= 1,
        // Tỷ lệ win của store là chính; nhu cầu và độ thưa chỉ phân thứ tự trong cùng mức
        score: rate * (0.6 + 0.4 * Math.min(1, reach)) * (crowd < CROWD_LIMIT ? 1 : 0.7) * (n.kind === UNKNOWN_KIND ? 0.7 : 1),
      });
    }
    steps.push(step);
  }
  items.sort((a, b) => b.score - a.score || b.item + b.gift - a.item - a.gift);
  // Nhóm yếu này: nhiều phôi cùng loại hàng (thẻ gỗ, thẻ 3D, thẻ quilling) thì mỗi ngách chỉ đưa một, phôi điểm cao nhất
  const once = new Set<string>();
  for (const i of items) {
    if (!i.mixed) continue;
    const id = `${phoiMarket(i.phoi)?.pt.join("|") ?? i.phoi}#${nicheKey(i.niche)}`;
    if (once.has(id)) i.mixed = false;
    once.add(id);
  }
  return { items, steps, kinds, unmapped, makers: Array.from(makers).sort() };
}

const LOOSE = stems("glass ceramic acrylic wooden wood metal steel stainless personalized custom funny cute for the a of women men her him christmas gift gifts gift ideas");
/** "mahjong water bottle" → "mahjong": chữ gọi ngách trong câu mở trang 1, để đếm ô đúng ngách giống cách `save` đếm. Câu chỉ có tên món thì giữ nguyên. */
export function nicheWords(query: string): string {
  const words = tokens(query);
  const goods = PHOI_MARKET.flatMap((p) => p.say).map((s) => tokens(s)).sort((a, b) => b.length - a.length)
    .find((s) => words.some((_, at) => s.every((w, k) => words[at + k] === w)));
  const at = goods ? words.findIndex((_, x) => goods.every((w, k) => words[x + k] === w)) : -1;
  const left = words.filter((w, x) => !(goods && x >= at && x < at + goods.length) && !LOOSE.has(w));
  return left.join(" ") || query;
}
