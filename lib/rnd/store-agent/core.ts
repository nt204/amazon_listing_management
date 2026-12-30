// Agent R&D theo TỪNG STORE — phần tính toán thuần (không DB, không AI): sản phẩm → phôi × ngách → cái nào win,
// thống kê thị trường, mùa vụ, chấm ý tưởng. Tool dòng lệnh: scripts/rnd-store-agent.ts; cách suy luận: .claude/skills/rnd-store.
// Nguyên tắc: số của store chỉ lấy từ chính store đó; thị trường (crawl, H10) dùng chung. AI không viết số, code tính.
import { SKU_WIN_CRITERIA } from "../../accounting/sku-win-criteria";

export interface MonthCell { month: number; q: number; revenue: number; profit: number; basecost: number; /** Tháng chưa chốt sổ: lãi tạm tính. */ open?: boolean }

export interface ProductRow {
  sku: string;
  asin: string | null;
  channel: "FBA" | "FBM";
  niche: string;
  phoi: string;
  /** Trạng thái Bảng mã (Phát triển / Hủy / Test…) — chỉ để tham khảo. */
  status: string | null;
  /** YYYY-MM */
  listing: string | null;
  image: string | null;
  months: MonthCell[];
  /** Số bán năm trước (từ đơn hàng, không có lãi theo SKU). */
  lastYearQ?: number;
  /** false = từ lúc lên kệ tới nay kho Amazon chưa hề có hàng; thiếu = không có dữ liệu tồn để biết. */
  stocked?: boolean;
}

/**
 * win = đạt tiêu chí WIN của team và 3 tháng gần nhất vẫn lãi; win_weak = từng đạt nhưng 3 tháng gần nhất không lãi
 * (đang yếu hoặc hết mùa); profit = có lãi, chưa đạt WIN; new = lên kệ < 4 tháng, chưa kết luận; lose = lỗ;
 * no_sale = đã đủ thời gian test mà không bán; past = năm trước bán được, năm nay tụt quá nửa và không lãi. Đó là mẫu đã cũ
 * hoặc hết hàng, không phải ngách không có khách, nên không đếm là thua.
 */
export type Verdict = "win" | "win_weak" | "profit" | "new" | "lose" | "no_sale" | "past";
/** Đã đủ căn cứ để tính vào tỷ lệ win. */
export const settled = (v: Verdict) => v !== "new" && v !== "past";
export const VERDICT_VI: Record<Verdict, string> = {
  win: "WIN", win_weak: "Win nhưng đang yếu", profit: "Có lãi, chưa win", new: "Mới, chưa kết luận", lose: "Lỗ", no_sale: "Không bán", past: "Năm trước bán được, nay yếu",
};

export interface Totals {
  q: number; revenue: number; profit: number; basecost: number;
  roi: number | null; perItem: number | null; price: number | null;
  /** 3 tháng gần nhất có số. */
  recentQ: number; recentProfit: number;
}

export function totalsOf(months: MonthCell[], lastMonth: number): Totals {
  const t = { q: 0, revenue: 0, profit: 0, basecost: 0, recentQ: 0, recentProfit: 0 };
  for (const m of months) {
    t.q += m.q; t.revenue += m.revenue; t.profit += m.profit; t.basecost += Math.abs(m.basecost);
    if (m.month > lastMonth - 3) { t.recentQ += m.q; t.recentProfit += m.profit; }
  }
  return {
    ...t,
    roi: t.basecost > 0 ? t.profit / t.basecost : null,
    perItem: t.q > 0 ? t.profit / t.q : null,
    price: t.q > 0 ? t.revenue / t.q : null,
  };
}

/** Số tháng đã lên kệ tính tới tháng cuối có số (không tính tháng listing). */
export function monthsListed(listing: string | null, year: number, lastMonth: number): number | null {
  const m = /^(\d{4})-(\d{2})/.exec(listing ?? "");
  return m ? (year - Number(m[1])) * 12 + lastMonth - Number(m[2]) : null;
}

export function verdictOf(t: Totals, age: number | null, lastYearQ = 0, stocked?: boolean): Verdict {
  const win = t.q > SKU_WIN_CRITERIA.minSales && t.profit > SKU_WIN_CRITERIA.minProfit && (t.roi ?? 0) > SKU_WIN_CRITERIA.minRoi;
  if (win) return t.recentProfit > 0 ? "win" : "win_weak";
  if (age != null && age < 3) return "new";
  if (lastYearQ > SKU_WIN_CRITERIA.minSales && t.q * 2 < lastYearQ && t.profit <= 0) return "past";
  // Hàng chưa tới kho thì chưa ai mua được: chưa thử, không phải thua
  if (t.q <= 0) return stocked === false ? "new" : "no_sale";
  return t.profit > 0 ? "profit" : "lose";
}

export interface ProductResult extends ProductRow { totals: Totals; age: number | null; verdict: Verdict }

export function analyzeProducts(rows: ProductRow[], year: number, lastMonth: number): ProductResult[] {
  return rows
    .map((r) => {
      const totals = totalsOf(r.months, lastMonth);
      const age = monthsListed(r.listing, year, lastMonth);
      return { ...r, totals, age, verdict: verdictOf(totals, age, r.lastYearQ, r.stocked) };
    })
    .sort((a, b) => b.totals.profit - a.totals.profit);
}

export interface PairResult {
  niche: string; phoi: string; channels: string[]; skus: string[];
  totals: Totals; verdict: Verdict; lastYearQ?: number;
  /** Số SKU đã đủ thời gian để kết luận, và trong đó bao nhiêu SKU win. */
  tested: number; winSkus: number;
}

export function pairsOf(products: ProductResult[], lastMonth: number): PairResult[] {
  const groups = new Map<string, ProductResult[]>();
  for (const p of products) {
    const key = `${p.niche}|${p.phoi}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return Array.from(groups.values(), (items) => {
    const totals = totalsOf(items.flatMap((i) => i.months), lastMonth);
    const ages = items.map((i) => i.age).filter((a): a is number => a != null);
    const tested = items.filter((i) => settled(i.verdict));
    const lastYearQ = items.reduce((s, i) => s + (i.lastYearQ ?? 0), 0);
    return {
      niche: items[0].niche, phoi: items[0].phoi,
      channels: Array.from(new Set(items.map((i) => i.channel))).sort(),
      skus: items.map((i) => i.sku), totals, lastYearQ,
      verdict: verdictOf(totals, ages.length ? Math.max(...ages) : null, lastYearQ),
      tested: tested.length,
      winSkus: tested.filter((i) => i.verdict === "win" || i.verdict === "win_weak").length,
    };
  }).sort((a, b) => b.totals.profit - a.totals.profit);
}

// ---------- Thị trường (crawl) ----------

export interface MarketAsin {
  asin: string; niche: string; pt: string; material: string; form: string; title: string;
  /** Số bán/tháng của riêng ASIN; rough = số nhóm ÷ số biến thể. */
  sales: number; basis: "xray" | "asin" | "floor" | "rough";
  price: number | null; reviews: number | null; age: number | null; parent: string | null;
  /** Chỉ có khi basis = rough: số thật nguồn đưa ra là số bán của cả nhóm biến thể. In số này, không in số chia đều. */
  group?: { sales: number; variations: number | null };
}
/** Số bán đo cho riêng mẫu này. Số chia đều từ cả nhóm (rough) chỉ để xếp thứ tự, không được in ra hay đếm làm bằng chứng. */
export const measured = (a: Pick<MarketAsin, "basis">): boolean => a.basis !== "rough";
/** Số bán để in ra: chỉ in số nguồn thật sự đưa. Dấu ~ chỉ còn ở báo cáo lập trước khi giữ số cả nhóm. */
export const soldText = (a: Pick<MarketAsin, "sales" | "basis" | "group">): string => {
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  if (a.group) return `Cả nhóm ${n(a.group.sales)} cái/tháng${(a.group.variations ?? 1) > 1 ? ` (${a.group.variations} biến thể)` : ""}`;
  return `${a.basis === "rough" ? "~" : a.basis === "floor" ? "≥ " : ""}${n(a.sales)} cái/tháng`;
};

/** Số riêng ASIN từ một dòng market_asin_snapshots (cùng quy tắc scoutSales ở gap-scout.ts). */
export function snapshotSales(r: { source: string; sales: number | null; salesSource: string | null; variations: number | null }) {
  if (r.sales == null || r.sales <= 0) return null;
  if (r.source === "xray" || r.salesSource === "asin_child" || r.salesSource === "helium10_xray") return { sales: r.sales, basis: "xray" as const };
  if (r.salesSource === "amazon_badge") return { sales: r.sales, basis: "floor" as const };
  // helium10 cũ = số cả nhóm, không rõ số biến thể → ước thô
  if ((r.variations ?? 1) <= 1 && r.salesSource !== "helium10") return { sales: r.sales, basis: "asin" as const };
  return { sales: Math.round(r.sales / Math.max(1, r.variations ?? 1)), basis: "rough" as const, group: { sales: r.sales, variations: r.variations } };
}

export const stem = (word: string) => {
  const w = word.toLowerCase().replace(/['’]s?$/g, "").replace(/['’]/g, "");
  return w.length > 3 && /[^s]s$/.test(w) && !/(us|is)$/.test(w) ? w.slice(0, -1) : w;
};
export const tokens = (text: string) => (text.toLowerCase().match(/[a-z0-9'’]+/g) ?? []).map(stem);

/**
 * "a b|c" → khớp khi chứa đủ (a và b) hoặc c, không phân biệt số nhiều.
 * Cụm trong ngoặc kép phải đứng liền, đúng thứ tự, đúng từng chữ: `"great grandma"` bỏ "great gifts for grandma", `"cowboys"` (đội bóng) bỏ "cowboy".
 */
export function matcher(expr: string) {
  const [quoted, loose] = [true, false].map((want) => expr.split("|").filter((g) => QUOTED.test(g) === want));
  const match = setMatcher(loose.join("|"));
  const phrases = quoted.map(plainText);
  return (text: string) => match(new Set(tokens(text))) || (phrases.length > 0 && phrases.some((p) => plainText(text).includes(p)));
}
const QUOTED = /^\s*".+"\s*$/;
const plainText = (text: string) => ` ${text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
function setMatcher(expr: string) {
  const groups = expr.split("|").map((g) => tokens(g)).filter((g) => g.length);
  return (set: Set<string>) => groups.some((g) => g.every((t) => set.has(t)));
}
/** Một lượt save lọc cùng danh sách thị trường hàng trăm lần: tách chữ mỗi mẫu một lần rồi nhớ lại. */
const wordCache = new WeakMap<object, Record<string, Set<string>>>();
function wordsOf(a: MarketAsin, field: "title" | "niche" | "both"): Set<string> {
  let seen = wordCache.get(a);
  if (!seen) wordCache.set(a, (seen = {}));
  return (seen[field] ??= new Set(tokens(field === "both" ? `${a.title} ${a.niche}` : a[field])));
}

// ---------- Người nhận khác ----------

/** Cùng chữ "grandma" nhưng là người khác: bà cố, mẹ kế, mẹ đỡ đầu, mẹ chồng. step và bonus là một ("bonus daughter" = con riêng). */
const KIN: Array<{ name: string; vi: string; test: RegExp }> = [
  { name: "great", vi: "bà cố, ông cố", test: /\bgreat[- ]*(?:grand\w*|aunt\w*|uncles?|nana|niece|nephew)/gi },
  { name: "step", vi: "con riêng, cha mẹ kế", test: /\b(?:step|bonus)[- ]?(?:mom|mum|mother|dad|father|parent|son|daughter|sister|brother|kid|child)\w*/gi },
  { name: "god", vi: "cha mẹ, con đỡ đầu", test: /\bgod[- ]?(?:mother|mom|father|dad|parent|son|daughter|child)\w*/gi },
  { name: "law", vi: "bên vợ, bên chồng", test: /\b(?:grand)?(?:mother|mom|father|dad|parent|son|daughter|sister|brother)s?[- ]+(?:in[- ]+)?laws?\b/gi },
];
const kinIn = (text: string) => KIN.filter((k) => text.search(k.test) >= 0);
/** Chữ lọc có nhắc người nhận mà tên ngách không nhắc: "great grandma" trong bộ lọc của ngách "grandparents". */
export const strayKin = (expr: string, niche: string): string[] => {
  const own = new Set(kinIn(niche).map((k) => k.name));
  return kinIn(expr).filter((k) => !own.has(k.name)).map((k) => k.vi);
};
/** Bỏ các cụm chỉ người nhận khác mà bộ lọc không nhắc tới. "Great Grandma Gifts" → "Gifts"; "Gifts for Grandma, Great Grandma" vẫn còn Grandma. */
export function withoutStrayKin(text: string, expr: string): string {
  const own = new Set(kinIn(expr).map((k) => k.name));
  return KIN.reduce((t, k) => (own.has(k.name) ? t : t.replace(k.test, " ")), text);
}

/** Tiêu đề giống nhau khi bỏ số: "50th Anniversary Ornament" và "60th Anniversary Ornament" là biến thể của một listing. */
const titleWords = (title: string) => new Set(tokens(title).filter((w) => !/^\d/.test(w)));
function sameTitle(a: Set<string>, b: Set<string>): boolean {
  let both = 0;
  for (const w of a) if (b.has(w)) both += 1;
  return both > 0 && both / (a.size + b.size - both) >= 0.5;
}

/** Nhiều biến thể của cùng một listing chỉ tính một lần (giữ con bán nhiều nhất): cùng parent, cùng nguyên tiêu đề dài + cùng phôi, hoặc cùng số review + cùng phôi + tiêu đề giống nhau. */
export function oneProductEach(items: MarketAsin[]): MarketAsin[] {
  const out: MarketAsin[] = [];
  const parents = new Set<string>();
  const titles = new Set<string>();
  const byReviews = new Map<string, Array<{ start: string; words: Set<string> }>>();
  for (const a of [...items].sort((x, y) => y.sales - x.sales)) {
    const key = (a.reviews ?? 0) >= 20 ? `${a.reviews}|${a.pt}` : null;
    const twins = key ? byReviews.get(key) ?? [] : [];
    const me = { start: a.title.slice(0, 20).toLowerCase(), words: titleWords(a.title) };
    const words = tokens(a.title);
    const full = words.length >= 6 ? `${words.join(" ")}|${a.pt}` : null;
    const seen = (a.parent != null && parents.has(a.parent)) || (full != null && titles.has(full)) || twins.some((t) => t.start === me.start || sameTitle(t.words, me.words));
    if (a.parent) parents.add(a.parent);
    if (full) titles.add(full);
    if (key) byReviews.set(key, [...twins, me]);
    if (!seen) out.push(a);
  }
  return out;
}

export const median = (v: number[]) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Một mẫu "bán tốt" trên thị trường: từ chừng này đơn/tháng. */
export const STRONG_SALES = 50;

export interface MarketStat {
  listings: number; strong: number; strongFresh: number; medianSales: number | null; medianStrongPrice: number | null; medianPrice: number | null;
  /** Phần số bán của listing đứng đầu — cao = ngách do một listing giữ. */
  topShare: number | null; top: MarketAsin[];
}

export function marketStat(items: MarketAsin[], top = 5): MarketStat {
  const list = oneProductEach(items);
  const strong = list.filter((a) => measured(a) && a.sales >= STRONG_SALES);
  const prices = (l: MarketAsin[]) => median(l.map((a) => a.price).filter((p): p is number => p != null && p > 0));
  const total = list.reduce((s, a) => s + a.sales, 0);
  return {
    listings: list.length, strong: strong.length,
    strongFresh: strong.filter((a) => a.age != null && a.age <= 365).length,
    medianSales: median(list.map((a) => a.sales)),
    medianStrongPrice: prices(strong), medianPrice: prices(list),
    topShare: total > 0 ? list[0].sales / total : null,
    top: list.slice(0, top),
  };
}

/** exclude: ASIN đọc tiêu đề thấy không đúng ngách / phôi (ví dụ "Marine" là tên màu) — không được đếm. */
/** not: tiêu đề có chữ này thì không phải ngách ("terrier" với boston). */
export interface MarketFilter { pt?: string; material?: string; niche?: string; text?: string; not?: string; exclude?: string[] }

/** pt / material: đúng tên crawl, nhiều giá trị cách nhau "|"; niche: khớp tên ngách; text: khớp tiêu đề hoặc ngách. */
export function filterMarket(all: MarketAsin[], f: MarketFilter): MarketAsin[] {
  const pts = f.pt ? new Set(f.pt.split("|").map((s) => s.trim().toLowerCase())) : null;
  const mats = f.material ? new Set(f.material.split("|").map((s) => s.trim().toLowerCase())) : null;
  const niche = f.niche ? setMatcher(f.niche) : null;
  const text = f.text ? setMatcher(f.text) : null;
  const not = f.not ? setMatcher(f.not) : null;
  const out = new Set(f.exclude ?? []);
  return all.filter((a) =>
    !out.has(a.asin) && !(a.parent && out.has(a.parent)) &&
    (!pts || pts.has(a.pt)) && (!mats || mats.has(a.material)) && (!niche || niche(wordsOf(a, "niche"))) &&
    (!text || (text(wordsOf(a, "both")) && sameReceiver(a.title, f.text!, text))) && !not?.(wordsOf(a, "title")));
}
/** Tiêu đề có nhắc người nhận khác thì phần còn lại vẫn phải đúng ngách. */
function sameReceiver(title: string, expr: string, match: (set: Set<string>) => boolean): boolean {
  const rest = withoutStrayKin(title, expr);
  return rest === title || match(new Set(tokens(rest)));
}

/** Mẫu rẻ hơn nửa giá store là hàng khác hạng (que cắm bánh mỏng so với khối trái tim): có người mua ở giá đó không chứng minh họ mua ở giá store. */
export const CHEAP_RATIO = 0.5;
export function samePriceClass(items: MarketAsin[], ownPrice: number | null): MarketAsin[] {
  return ownPrice == null ? items : items.filter((a) => a.price == null || a.price <= 0 || a.price >= ownPrice * CHEAP_RATIO);
}
/** Giá store đang bán phôi này, tính theo số cái đã bán. null = chưa bán phôi này. */
export function phoiPrice(pairs: PairResult[], phoi: string): number | null {
  const sold = pairs.filter((p) => p.phoi === phoi.trim().toLowerCase() && p.totals.price != null && p.totals.q > 0);
  const q = sold.reduce((s, p) => s + p.totals.q, 0);
  return q ? sold.reduce((s, p) => s + p.totals.price! * p.totals.q, 0) / q : null;
}

// ---------- Search volume + mùa vụ ----------

export interface KeywordInfo {
  keyword: string;
  /** Helium 10, lượt tìm/tháng lúc tra. null = H10 chưa có số. */
  volume: number | null;
  trend: number | null; competing: number | null; fetchedAt: string | null;
  /** Điểm IQ của Helium 10: số đã lưu, chưa lưu thì iqOf. */
  iq?: number | null;
  /** SellerSprite 12 tháng gần nhất (thang ước tính khác H10 — chỉ dùng xem mùa). */
  months: Array<{ month: string; volume: number }>;
  /** Lịch sử của chính Helium 10 theo tháng (lệnh lich-su). Chưa dùng để chấm. */
  history?: Array<{ month: string; volume: number }>;
}

export interface Season {
  /** Tháng thường (trung vị 12 tháng) và đỉnh, theo SellerSprite. */
  usual: number; peak: number; peakMonth: number; seasonal: boolean;
}

/**
 * IQ của Helium 10 = lượt tìm / số sản phẩm cạnh tranh × 1.000, làm tròn; một trong hai bằng 0 thì IQ là 0.
 * Đối chiếu ngày 28/12/2026 với 1.000 từ khoá Magnet trả về: khớp hết. Nhờ vậy từ đã tra trước đó có IQ mà không tốn thêm lượt.
 */
export const iqOf = (volume: number | null, competing: number | null): number | null =>
  volume == null || competing == null ? null : competing > 0 ? Math.round((volume / competing) * 1000) : 0;

/** 12 tháng gần nhất, cũ trước mới sau. */
export const lastYear = (months: KeywordInfo["months"]) => [...months].sort((a, b) => a.month.localeCompare(b.month)).slice(-12);

/** Cần ≥ 10 tháng có dòng số; đỉnh ≥ 2,5 lần tháng thường = theo mùa. */
export function seasonOf(months: Array<{ month: string; volume: number }>): Season | null {
  const last = lastYear(months);
  if (last.length < 10) return null;
  const peak = last.reduce((a, b) => (b.volume > a.volume ? b : a));
  if (peak.volume <= 0) return null;
  const usual = median(last.map((m) => m.volume)) ?? 0;
  return { usual, peak: peak.volume, peakMonth: Number(peak.month.slice(5, 7)), seasonal: peak.volume >= 2.5 * Math.max(usual, 1) };
}

/**
 * Mùa của ý lấy theo từ khoá gọi đúng món, từ khoá quà chung chỉ dùng khi không có. "retirement gifts" đỉnh tháng 5 nhưng
 * "retirement ornament" chỉ có người tìm tháng 11 và 12: lấy nhầm là lên kệ sai mùa.
 */
export function seasonKeywordOf(first: KeywordInfo[], rest: KeywordInfo[]): KeywordInfo | undefined {
  const most = (list: KeywordInfo[]) => list.filter((k) => seasonOf(k.months)).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))[0];
  return most(first) ?? most(rest);
}

/** Theo mùa → lên kệ trước tháng đỉnh `lead` tháng để kịp có review. */
export function launchBy(season: Season | null, now: Date, lead = 3): { by: string; late: boolean } | null {
  if (!season?.seasonal) return null;
  let year = now.getFullYear();
  if (season.peakMonth <= now.getMonth() + 1) year += 1;
  const target = new Date(Date.UTC(year, season.peakMonth - 1 - lead, 1));
  return { by: `${target.getUTCMonth() + 1}/${target.getUTCFullYear()}`, late: target.getTime() < now.getTime() };
}

// ---------- Chấm ý tưởng ----------

export type GateState = "pass" | "weak" | "fail";
export interface Gate { state: GateState; note: string }
export type IdeaDecision = "Nên làm" | "Test nhỏ" | "Chưa đủ căn cứ";

/** Thành tích của phôi (hoặc ngách) trong chính store: số cặp đã win / số cặp đã có kết luận. */
export interface TrackRecord { win: number; tested: number }
export function trackRecord(pairs: PairResult[], key: "phoi" | "niche", name: string): TrackRecord {
  const done = pairs.filter((p) => p[key] === name.trim().toLowerCase() && settled(p.verdict));
  return { win: done.filter((p) => p.verdict === "win" || p.verdict === "win_weak").length, tested: done.length };
}
/** Từ chừng này ngách (hoặc mẫu) đã có kết quả thì tỷ lệ win mới đáng tin. */
export const ENOUGH_TESTED = 4;
/** Kết quả của store ở những thứ cùng kiểu với ý này, đếm cả mẫu thua. */
export interface LikeRecord extends TrackRecord {
  /** "địa danh", "người trong nhà", "mẫu năm lẻ"… */
  name: string;
  medianProfit: number | null;
  members: Array<{ name: string; verdict: Verdict; q: number; profit: number }>;
}
const likeRecord = (name: string, rows: LikeRecord["members"]): LikeRecord => {
  const members = rows.filter((r) => settled(r.verdict)).sort((a, b) => b.profit - a.profit);
  return { name, members, tested: members.length, win: members.filter((r) => r.verdict === "win" || r.verdict === "win_weak").length, medianProfit: median(members.map((r) => r.profit)) };
};
/** Mọi ngách cùng kiểu đã làm trên đúng phôi này. kinds: kiểu ngách → danh sách ngách của store. Không tính chính ngách đang xét. */
export function sameKind(pairs: PairResult[], kind: string, niches: string[], niche: string, phoi: string): LikeRecord {
  const names = new Set(niches.map((n) => n.trim().toLowerCase()));
  return likeRecord(kind, pairs
    .filter((p) => p.phoi === phoi.trim().toLowerCase() && names.has(p.niche) && p.niche !== niche.trim().toLowerCase())
    .map((p) => ({ name: p.niche, verdict: p.verdict, q: p.totals.q, profit: p.totals.profit })));
}
/** Các mẫu cùng kiểu trong một cặp đang bán (ví dụ mẫu năm lẻ của ornament kỷ niệm cưới). */
export function sameDesigns(products: ProductResult[], name: string, skus: string[]): LikeRecord {
  const want = new Set(skus);
  return likeRecord(name, products.filter((p) => want.has(p.sku)).map((p) => ({ name: p.sku, verdict: p.verdict, q: p.totals.q, profit: p.totals.profit })));
}
/**
 * Đủ nhiều thứ cùng kiểu đã thử và ít nhất 3/4 win. Mức một nửa quá lỏng: thử lại trên các đợt cũ của MALFIRST, nhóm mới có
 * 4–5 ngách và win quá nửa một chút thì đợt sau chỉ win 4/23.
 */
export const proven = (r: LikeRecord | null | undefined): boolean => r != null && r.tested >= ENOUGH_TESTED && r.win * 4 >= r.tested * 3;
/**
 * Bằng chứng như vậy thì mẫu kế tiếp win mấy phần. Đo 28/12/2026 trên 7 store, chỉ nhìn các mẫu lên kệ trước mẫu đang xét.
 * Nhãn "Nên làm" ở ngách mới là đáng một mẫu thử, không phải gần như chắc thắng; in ra để người đọc đặt tiền cho đúng mức.
 */
const ODDS = { newNiche: "65/105", moreProven: "25/28", moreFew: "35/75" };
export function likeGate(r: LikeRecord, unit: "ngách" | "mẫu"): Gate {
  const where = unit === "ngách" ? " trên phôi này" : "";
  if (!r.tested) return { state: "weak", note: `Store chưa có ${unit} ${r.name} nào${where}` };
  if (r.tested < ENOUGH_TESTED) return { state: "weak", note: `Mới có ${r.tested} ${unit} ${r.name}${where}, ${r.win} win: chưa đủ để chắc${unit === "mẫu" && r.win === r.tested ? ` (đo trên 7 store: thêm mẫu vào cặp như vậy win ${ODDS.moreFew})` : ""}` };
  return proven(r)
    ? { state: "pass", note: `${r.win}/${r.tested} ${unit} ${r.name}${where} đã win (đo trên 7 store: ${unit === "ngách" ? `mẫu đầu tiên ở ngách mới như vậy win ${ODDS.newNiche}, làm một mẫu trước` : `thêm mẫu vào cặp như vậy win ${ODDS.moreProven}`})` }
    : { state: "weak", note: `Chỉ ${r.win}/${r.tested} ${unit} ${r.name}${where} win` };
}

/** Kinh doanh của chính store: cặp gốc còn win không, và mở rộng theo hướng này trước đây có ăn không. */
export function ownGate(base: PairResult[], record?: TrackRecord, phoi?: TrackRecord): Gate {
  if (base.some((p) => p.verdict === "win")) {
    if (phoi && !phoi.win) {
      return { state: "weak", note: phoi.tested ? `Ngách đang WIN nhưng phôi này store đã thử ${phoi.tested} cặp, chưa cặp nào win` : "Ngách đang WIN nhưng store chưa có kết quả nào với phôi này" };
    }
    if (record && record.tested >= 4 && record.win / record.tested < 0.25) {
      return { state: "weak", note: `Cặp gốc đang WIN nhưng mở rộng ít ăn: ${record.win}/${record.tested} cặp win` };
    }
    return { state: "pass", note: "Cặp gốc của store đang WIN" };
  }
  if (base.some((p) => p.verdict === "win_weak" || p.verdict === "profit")) return { state: "weak", note: "Cặp gốc có lãi nhưng chưa WIN hoặc đang yếu" };
  return { state: "fail", note: "Store chưa có cặp gốc nào có lãi" };
}
/** Tên phôi có ghi chất liệu ("glass ornament") → chất liệu đó, để bộ lọc thị trường không đếm lẫn đồ gỗ, nhựa. */
export function materialOf(phoi: string): string | null {
  return ["glass", "ceramic", "wooden", "acrylic", "metal"].find((w) => tokens(phoi).includes(w)) ?? null;
}
/**
 * samePhoi = false: bộ lọc đếm mọi phôi, mới chứng minh ngách có người mua chứ chưa chứng minh phôi này.
 * otherMaterials: số mẫu bán tốt cùng loại sản phẩm nhưng khác chất liệu. Cho biết ngách có người mua, không tính là bằng chứng cho phôi.
 * material: bộ lọc chỉ đếm chất liệu này, nên câu in ra phải ghi rõ ("chưa có mẫu kính nào"), không để hiểu thành cả Amazon.
 */
export function marketGate(m: MarketStat, samePhoi = true, otherMaterials = 0, material: string | null = null): Gate {
  const kind = material ? `mẫu ${MATERIAL_VI[material] ?? material}` : "mẫu";
  if (samePhoi && otherMaterials > 0) {
    const own = marketGate(m, true, 0, material);
    if (own.state === "fail" && otherMaterials >= 5) {
      return { state: "weak", note: `${m.strong ? `Mới có ${m.strong} ${kind}` : `Chưa có ${kind} nào`} bán từ ${STRONG_SALES} cái/tháng. ${otherMaterials} mẫu chất liệu khác bán được, chỉ để tham khảo` };
    }
    return own;
  }
  if (!samePhoi && m.strong >= 2) return { state: "weak", note: `${m.strong} mẫu bán ≥ ${STRONG_SALES}/tháng nhưng tính cả phôi khác, chưa có bằng chứng riêng cho phôi này` };
  if (m.strong >= 5 && m.strongFresh >= 1) return { state: "pass", note: `${m.strong} ${kind} bán từ ${STRONG_SALES} cái/tháng, trong đó ${m.strongFresh} mẫu lên kệ chưa tới 1 năm` };
  if (m.strong >= 2) return { state: "weak", note: `${m.strong} ${kind} bán từ ${STRONG_SALES} cái/tháng, ${m.strongFresh ? `trong đó ${m.strongFresh} mẫu lên kệ chưa tới 1 năm` : "không có mẫu nào dưới 1 năm"}` };
  return { state: "fail", note: `${m.strong ? `Mới có ${m.strong} ${kind}` : `Chưa có ${kind} nào`} đo được bán từ ${STRONG_SALES} cái/tháng` };
}
/**
 * Lượt tìm tháng thường, để số lấy đúng dịp lễ không làm ý tưởng đậu oan: trung vị 12 tháng (SellerSprite), không quá số H10 đang có.
 * Chưa đủ lịch sử 12 tháng thì là 0 = chưa biết (xem usualBasis). Không ước: người dùng yêu cầu mọi số đưa lên phải có căn cứ thật.
 */
export function usualVolume(k: KeywordInfo): number {
  if (!k.volume) return 0;
  const season = seasonOf(k.months);
  return season ? Math.min(k.volume, Math.round(season.usual)) : 0;
}
/**
 * Số "tháng thường" dựa vào đâu: "nam" = lịch sử 12 tháng; "uoc" = chỉ trừ được phần tăng 30 ngày qua, tra giữa mùa lễ thì vẫn còn cao;
 * null = chưa biết, số đang có là số lúc tra. Tháng 12 mà lấy số này làm tháng thường thì hàng Giáng sinh đậu oan.
 */
export function usualBasis(k: KeywordInfo): "nam" | null {
  return seasonOf(k.months) ? "nam" : null;
}
const NO_YEAR = "chưa đủ 12 tháng để biết tháng thường";
export function searchGate(keywords: KeywordInfo[]): Gate {
  const n = (v: number) => v.toLocaleString("en-US");
  const now = Math.max(0, ...keywords.map((k) => k.volume ?? 0));
  const usual = Math.max(0, ...keywords.map(usualVolume));
  if (usual >= 1000) return { state: "pass", note: `Keyword lớn nhất ${n(usual)} lượt vào tháng thường` };
  if (now >= 300 && !keywords.some((k) => k.volume && usualBasis(k))) return { state: "weak", note: `Lúc tra ${n(now)} lượt, ${NO_YEAR}` };
  if (now >= 1000) return { state: "weak", note: `Chủ yếu tìm theo mùa: lúc tra ${n(now)}, tháng thường ${n(usual)}` };
  // Tra ngoài mùa thì số H10 thấp: xem đỉnh 12 tháng để không bỏ sót hàng mùa (Mother's Day tra vào tháng 12)
  const top = keywords.filter((k) => k.volume).map((k) => seasonOf(k.months)).filter((x) => x != null).sort((x, y) => y.peak - x.peak)[0];
  if (top && top.seasonal && top.peak >= 1000) return { state: "weak", note: `Chỉ tìm theo mùa: đỉnh tháng ${top.peakMonth} khoảng ${n(top.peak)}, tháng thường ${n(usual)}` };
  if (now >= 300) return { state: "weak", note: `Keyword lớn nhất chỉ ${n(now)} lượt/tháng` };
  return { state: "fail", note: now ? `Keyword lớn nhất ${n(now)} lượt/tháng` : "H10 chưa có lượt tìm" };
}
// ---------- Từ khoá sát ----------

const SAME_ITEM: Record<string, string[]> = { mug: ["cup"], tumbler: ["cup"], dish: ["tray", "holder"], tray: ["dish", "holder"], handkerchief: ["hanky", "hankie"], blanket: ["throw"] };
/** Chữ gọi tên phôi, lấy từ loại sản phẩm của bộ lọc thị trường: "jewelry dish|trinket tray" → dish, tray, holder. */
export function itemWords(pt: string | undefined): string[] {
  const words = (pt ?? "").split("|").map((p) => tokens(p).at(-1)).filter((w): w is string => Boolean(w));
  return Array.from(new Set(words.flatMap((w) => [w, ...(SAME_ITEM[w] ?? [])])));
}
/** Từ khoá sát = nói đúng ngách VÀ gọi tên phôi. "sister gifts" là rộng, "sister jewelry dish" là sát. */
export function isClose(keyword: string, filter: MarketFilter): boolean {
  const niche = filter.text ?? filter.niche;
  const words = new Set(tokens(keyword));
  return Boolean(niche) && matcher(niche!)(keyword) && itemWords(filter.pt).some((w) => words.has(w));
}
const FILLER = new Set(["a", "an", "the", "of", "for", "to", "from", "in", "on", "as", "and", "or", "with", "my", "your", "our", "christmas", "xmas", "tree", "coffee"].map(stem));
const SAME_WORD: Record<string, string> = {
  mom: "mother", dad: "father", auntie: "aunt", retired: "retirement", woman: "women", man: "men", italian: "italy", hawaiian: "hawaii", rican: "rico",
};
/**
 * Hai từ khoá cùng khoá này là một ý tìm kiếm, chỉ đếm một lần: "mother of the bride gift" = "mother of bride gifts",
 * "5th anniversary card" = "5 year anniversary card", "italy ornament" = "italian christmas ornaments 2026".
 */
export function keywordKey(keyword: string): string {
  const text = keyword.toLowerCase().replace(/\b20\d\d\b/g, " ").replace(/\b(\d{1,3})(st|nd|rd|th)?( years?)?\b/g, "$1").replace(/\bwedding anniversary\b/g, "anniversary");
  const words = tokens(text).filter((w) => !FILLER.has(w)).map((w) => SAME_WORD[w] ?? w);
  return Array.from(new Set(words)).sort().join(" ");
}
/** Các cặp trùng nghĩa trong một danh sách từ khoá: [bị trùng, giống với]. */
export function sameKeywords(keywords: string[]): Array<[string, string]> {
  const seen = new Map<string, string>();
  const out: Array<[string, string]> = [];
  for (const k of keywords) {
    const first = seen.get(keywordKey(k));
    if (first) out.push([k, first]); else seen.set(keywordKey(k), k);
  }
  return out;
}
/** Từ khoá rộng thêm vào cho đủ bức tranh, nhưng không quá chừng này để không lấn từ khoá sát. */
export const MAX_BROAD = 2;
/** Từ khoá sát đủ lớn: từ chừng này lượt vào tháng thường. */
export const CLOSE_VOLUME = 500;
/** Từ khoá lớn nhất vào tháng thường, chỉ chọn trong những từ khoá đủ lịch sử 12 tháng. */
export function topKeyword(list: KeywordInfo[]): KeywordInfo | undefined {
  return list.filter((k) => k.volume && usualBasis(k)).sort((a, b) => usualVolume(b) - usualVolume(a))[0];
}
/** Chấm bằng từ khoá sát; từ khoá rộng chỉ cho biết có người mua quà cho ngách này. */
export function closeSearchGate(close: KeywordInfo[], broad: KeywordInfo[]): Gate {
  const n = (v: number) => v.toLocaleString("en-US");
  const best = topKeyword(close);
  const usual = best ? usualVolume(best) : 0;
  const more = close.filter((k) => k !== best && k.volume).length;
  if (best && usual >= CLOSE_VOLUME) return { state: "pass", note: `Từ khoá “${best.keyword}” ${n(usual)} lượt vào tháng thường${more ? `, thêm ${more} cách gọi khác cũng có người tìm` : ""}` };
  const n0 = (k: KeywordInfo) => k.volume ?? 0;
  const hot = [...close].sort((a, b) => n0(b) - n0(a))[0];
  if (hot && usualBasis(hot) && n0(hot) >= CLOSE_VOLUME && n0(hot) >= 2.5 * usualVolume(hot)) return { state: "weak", note: `Từ khoá “${hot.keyword}” chỉ tìm theo mùa: lúc tra ${n(n0(hot))} lượt, tháng thường ${n(usualVolume(hot))}` };
  // Từ khoá lớn nhất chưa đủ 12 tháng: nói đúng số lúc tra của nó, không ghép với tháng thường của từ khoá khác
  const unsure = hot?.volume != null && !usualBasis(hot) && usual === 0;
  const wide = topKeyword(broad);
  const wideGate = searchGate([...close, ...broad]);
  if (wide && usualVolume(wide) >= 1000) {
    const small = best && !unsure ? `Từ khoá “${best.keyword}” còn nhỏ, ${n(usual)} lượt vào tháng thường`
      : hot?.volume ? `Từ khoá “${hot.keyword}” lúc tra có ${n(hot.volume)} lượt, ${NO_YEAR}` : "Chưa có số cho từ khoá gọi đúng tên món";
    return { state: "weak", note: `${small}. Có người tìm quà cho ngách: “${wide.keyword}” ${n(usualVolume(wide))} lượt vào tháng thường` };
  }
  if (unsure && n0(hot) >= 300) return { state: "weak", note: `Từ khoá “${hot.keyword}” lúc tra có ${n(n0(hot))} lượt, ${NO_YEAR}` };
  return wideGate.state === "pass" ? { ...wideGate, state: "weak" } : wideGate;
}

// ---------- Mức lượt tìm riêng của store: cộng cả nhóm từ khoá ----------

/** Mức R&D đặt cho store: cộng mọi từ khoá "ngách + món" (item) và mọi từ khoá "ngách + quà" (gift). Đạt một trong hai là đủ. */
export interface DemandRule { item: number; gift: number }
/** Một từ khoá đã tra: lượt tìm Helium 10, ngày tra, số sản phẩm cạnh tranh. */
/** iq, months: từ 28/12/2026. months là 12 tháng SellerSprite, chỉ để vẽ đường lên xuống. */
export interface DemandWord { keyword: string; volume: number; date: string | null; products: number | null; iq?: number | null }
export interface DemandGroup {
  min: number;
  /** Số từ khoá trong nhóm, và tổng lượt tìm Helium 10 lúc tra. */
  words: number; total: number;
  /** Mọi từ khoá đã cộng, nhiều lượt tìm trước: người đọc phải cộng lại được. */
  list: DemandWord[];
  /** Cách gọi ngách thật sự có từ khoá trong nhóm này; chưa có từ khoá nào thì ghi mọi cách đã thử. */
  called: string[];
  /** unknown: kho chưa có từ khoá nào của nhóm này. */
  state: "pass" | "fail" | "unknown";
}
/** from, to: ngày tra sớm nhất và muộn nhất. Tra vào mùa lễ thì số cao hơn ngày thường nên phải ghi ngày. */
export interface Demand {
  item: DemandGroup; gift: DemandGroup; from: string | null; to: string | null;
  /** Đã tìm chữ gì trong kho từ khoá: tên ngách, chữ gọi món, chữ tìm quà, và chữ bị bỏ. */
  terms: { niche: string[]; item: string[]; gift: string[]; not: string[] };
  /** Từ khoá của ý đã tra nhưng không cộng, vì thiếu tên ngách hoặc thiếu chữ món, chữ quà. */
  other: DemandWord[];
}
const GIFT_WORDS = ["gift", "present", "keepsake", "souvenir", "decor"];
const GIFT_ASK = /\b(gift|present|keepsake|souvenir)s?\b/i;
/** "golf cart decor", "birthday decor": trang trí chiếc xe, bữa tiệc. "fox decor" thì là tìm đồ bày trong nhà. */
const DECORATING = /\b(party|birthday|shower|graduation|wedding|cake|table|car|cart|truck|bike|yard|classroom|door|kit|parade|banner|balloon)s?\b/i;
/**
 * Câu gõ của người đi tìm quà hoặc tìm đồ bày. "decorations" không tính: phần lớn là đồ trang trí tiệc, cây thông, xe
 * ("golf cart christmas decorations" 56 nghìn lượt, trong khi "golf cart gifts" chỉ vài trăm).
 */
export const asksForGift = (keyword: string): boolean => GIFT_ASK.test(keyword) || (/\bdecor\b/i.test(keyword) && !DECORATING.test(keyword));
/** "texas roadhouse gift cards", "art institute gift shop": không phải người đi tìm quà. */
const NOT_A_GIFT = /\bgift (cards?|shops?|bags?|wrap|wrapping|baskets?|certificates?)\b/i;
/** Chia từ khoá của ngách ra hai nhóm. "goddaughter gifts from godmother" là quà cho con đỡ đầu nên không tính cho godmother. */
export function demandWords(keywords: string[], f: MarketFilter): { item: string[]; gift: string[] } {
  const niche = matcher(f.text ?? f.niche ?? "");
  const not = f.not ? matcher(f.not) : null;
  const items = itemWords(f.pt);
  const out = { item: [] as string[], gift: [] as string[] };
  for (const k of keywords) {
    if (!niche(k) || not?.(k) || !niche(withoutStrayKin(receiver(k), f.text ?? f.niche ?? ""))) continue;
    const words = new Set(tokens(k));
    if (items.some((w) => words.has(w))) out.item.push(k);
    else if (asksForGift(k) && !NOT_A_GIFT.test(k)) out.gift.push(k);
  }
  return out;
}
export function demandTerms(f: MarketFilter): Demand["terms"] {
  const split = (text?: string) => (text ?? "").split("|").map((t) => t.replace(/"/g, "").trim()).filter(Boolean);
  return { niche: split(f.text ?? f.niche), item: itemWords(f.pt), gift: GIFT_WORDS, not: split(f.not) };
}
export function demandGroup(words: DemandWord[], min: number, names: string[] = []): DemandGroup {
  const list = [...words].sort((a, b) => b.volume - a.volume || a.keyword.localeCompare(b.keyword));
  const total = list.reduce((s, w) => s + w.volume, 0);
  const hit = names.filter((name) => { const m = matcher(name); return list.some((w) => m(w.keyword)); });
  return { min, words: list.length, total, list, called: hit.length ? hit : names, state: total >= min ? "pass" : list.length ? "fail" : "unknown" };
}
/** Chưa tới mức thì chỉ ghi "yếu": mức này là sàn nhu cầu, không đoán được mẫu nào win. */
export function demandGate(d: Demand, base: Gate): Gate {
  const n = (v: number) => v.toLocaleString("en-US");
  const best = d.item.state === "pass" ? { name: "gọi đúng món", g: d.item } : d.gift.state === "pass" ? { name: "tìm quà", g: d.gift } : null;
  if (best) return { state: "pass", note: `Cộng ${best.g.words} từ khoá ${best.name} cho ngách này được ${n(best.g.total)} lượt/tháng lúc tra (store cần từ ${n(best.g.min)})` };
  const part = (name: string, g: DemandGroup) => (g.words ? `${name}: ${g.words} từ khoá, ${n(g.total)} lượt/tháng lúc tra (cần ${n(g.min)})` : `${name}: kho chưa có từ khoá nào (cần ${n(g.min)})`);
  return { state: base.state === "fail" ? "fail" : "weak", note: `Chưa tới mức store cần. ${part("Gọi đúng món", d.item)}. ${part("Tìm quà", d.gift)}` };
}

/** Một mẫu cụ thể được đề xuất (ví dụ năm 5): từ khoá đúng mẫu đó và số mẫu đang bán trên Amazon. */
/** close: từ khoá đó có gọi tên phôi không ("5 year anniversary ornament" có, "5th anniversary gifts" không). */
export interface TargetStat { name: string; keyword: string | null; usual: number; strong: number; listings: number; close?: boolean; basis?: "nam" | "uoc" | null; /** Mọi mẫu cùng loại hàng cho đúng mẫu này, mọi chất liệu. */ crowd?: number }
export function targetGate(targets: TargetStat[]): Gate {
  const ok = targets.filter((t) => t.usual >= CLOSE_VOLUME).length;
  const close = targets.filter((t) => t.usual >= CLOSE_VOLUME && t.close).length;
  const note = close === targets.length ? `${close}/${targets.length} mẫu đề xuất có từ khoá gọi đúng món từ ${CLOSE_VOLUME} lượt vào tháng thường`
    : `${ok}/${targets.length} mẫu đề xuất có người tìm quà đúng mẫu từ ${CLOSE_VOLUME} lượt vào tháng thường, nhưng từ khoá gọi thẳng tên phôi ${close ? `chỉ đủ lớn ở ${close} mẫu` : "chưa đủ lớn ở mẫu nào"}`;
  return { state: close === targets.length ? "pass" : ok ? "weak" : "fail", note };
}

// ---------- Ít người bán hay đã đông ----------

/**
 * Dưới chừng này mẫu cùng loại hàng cho ngách thì coi là ít người bán. Đo trên 241 cặp ngách × phôi các store lên kệ T6/2025–T5/2026:
 * dưới 30 mẫu win 58%, 30–99 mẫu win 40%, từ 100 mẫu win 37%. Số mẫu bán chạy thì ngược lại: càng nhiều mẫu bán chạy càng khó win.
 */
export const CROWD_LIMIT = 30;
/** Trang 1 Amazon kín từ chừng này là đông, dù dữ liệu quét đếm được ít (cốc hay bị đếm thiếu). */
export const PAGE_FULL = 0.75;
/** Kết quả trang 1 Amazon khi khách gõ keyword: bao nhiêu ô (không tính quảng cáo) đúng ngách và đúng món. */
export interface PageOne { keyword: string; onNiche: number; total: number; date: string }
export interface PageHit {
  asin: string; title: string; priceText: string; image: string; sponsored: boolean; position: number;
  /** Nhãn "300+ bought in past month" Amazon in trên ô (số tối thiểu). null = ô không có nhãn; thiếu = trang mở trước khi tool biết đọc nhãn. */
  bought?: number | null;
}
/** Tên món viết khác trên tiêu đề: "Sun Catcher" vẫn là suncatcher. */
const TITLE_ALSO: Record<string, string[]> = { suncatcher: ["catcher"], keychain: ["keyring", "chain"] };
/**
 * Ô này có phải đúng món không. Gõ "sheriff plaque" thì phần lớn ô là áo, cốc cho sheriff: đúng ngách nhưng không tranh chỗ với bảng để bàn.
 * Tiêu đề không gọi tên món nào ("Nurse Gifts for Women") thì vẫn tính là đúng món, để không đếm thiếu người bán.
 */
function sameItem(title: string, pt: string | undefined): boolean {
  const names = itemWords(pt);
  if (!names.length) return true;
  const words = new Set(tokens(title));
  return [...names, ...names.flatMap((n) => TITLE_ALSO[n] ?? [])].some((n) => words.has(n)) || printableOf(title) == null;
}
export function pageOneOf(keyword: string, date: string, hits: PageHit[], f: MarketFilter): PageOne {
  const { free, onNiche } = pageHits(keyword, hits, f);
  return { keyword, date, total: free.length, onNiche: onNiche.length };
}
/** Số ô trang 1 đúng ngách, đúng món mà Amazon ghi đã bán từ 50 cái trong tháng qua. */
export const pageBuyers = (keyword: string, hits: PageHit[], f: MarketFilter): number => pageHits(keyword, hits, f).onNiche.filter((h) => (h.bought ?? 0) >= STRONG_SALES).length;
function pageHits(keyword: string, hits: PageHit[], f: MarketFilter): { free: PageHit[]; onNiche: PageHit[] } {
  const about = f.text ?? f.niche ?? keyword;
  const match = matcher(about);
  const text = (title: string) => match(withoutStrayKin(title, about));
  const not = f.not ? matcher(f.not) : null;
  const out = new Set(f.exclude ?? []);
  const seen = new Set<string>();
  const free = hits.filter((h) => !h.sponsored && !seen.has(h.asin) && seen.add(h.asin));
  return { free, onNiche: free.filter((h) => !out.has(h.asin) && text(h.title) && !not?.(h.title) && sameItem(h.title, f.pt)) };
}
/**
 * Đếm đông hay ít: mọi mẫu cùng loại hàng cho ngách này, không phân biệt chất liệu và giá, vì khách thấy tất cả trên cùng một trang.
 * Đây là số trong dữ liệu quét, không phải số thật trên Amazon (quét được 3 mẫu mà trang 1 đã có 24 ô). Ngưỡng CROWD_LIMIT đo bằng chính số quét này,
 * nên không cộng thêm ô của trang 1 vào; trang 1 là phép kiểm riêng (PAGE_FULL).
 */
export const crowdCount = (all: MarketAsin[], f: MarketFilter): number => oneProductEach(filterMarket(all, { ...f, material: undefined })).length;
/** Giá in trên ô kết quả ("$14.95") → số. */
export const priceOf = (text: string): number | null => { const v = Number(text.replace(/[^\d.]/g, "")); return v > 0 ? v : null; };
export interface PageSeen { bought: number | null; price: number | null }
/** ASIN → nhãn "300+ bought in past month" và giá đang in trên trang 1 (nhãn lấy số lớn nhất nếu ASIN hiện ở nhiều trang). */
export function seenOnPages(hits: PageHit[]): Map<string, PageSeen> {
  const out = new Map<string, PageSeen>();
  for (const h of hits) {
    const prev = out.get(h.asin);
    out.set(h.asin, { bought: Math.max(h.bought ?? 0, prev?.bought ?? 0) || null, price: prev?.price ?? priceOf(h.priceText) });
  }
  return out;
}
/** Nhãn của Amazon cao hơn số quét (hoặc số quét mới là số cả nhóm) thì lấy nhãn: nó là số tối thiểu của đúng mẫu đó. */
export const withBought = (all: MarketAsin[], seen: Map<string, PageSeen>): MarketAsin[] => all.map((a) => {
  const b = seen.get(a.asin)?.bought;
  return b == null || (measured(a) && a.sales >= b) ? a : { ...a, sales: b, basis: "floor" as const, group: undefined };
});

/** Tên gọi chất liệu khi in ra cho người đọc. */
export const MATERIAL_VI: Record<string, string> = { glass: "kính", ceramic: "sứ", wooden: "gỗ", acrylic: "mica", metal: "kim loại", fabric: "vải", paper: "giấy", leather: "da", resin: "nhựa resin", plastic: "nhựa", stone: "đá" };

/**
 * Lọc mẫu để tham khảo redesign: không khoá chất liệu hay phôi. Mỗi mẫu chỉ được khác MỘT thứ so với ý đang xét: khác phôi thì phải đúng ngách (text),
 * khác ngách (near: ngách sát bên, cùng người nhận) thì phải cùng loại món. Khác cả hai thì lạc: bút của người làm vật lý trị liệu không giúp vẽ ornament cho người mổ gối.
 */
export interface RefFilter { text?: string; near?: string; not?: string; exclude?: string[]; /** Câu khách gõ, đã mở bằng lệnh trang1. */ pages?: string[] }
/** Phân loại đã có trong DB của một ASIN. pod = false: hàng nhập sẵn, không in theo mẫu được. */
export interface AsinKind { pt: string | null; material: string | null; pod: boolean }
export interface RefPicks { same: MarketAsin[]; other: MarketAsin[] }
/** Tối đa chừng này mẫu cùng loại món, và chừng này mẫu cho MỖI phôi khác (để thấy nhiều loại món thay vì mười cái cốc). */
export const REF_SAME = 15;
export const REF_OTHER = 10;
export const REF_PER_PT = 2;
/** Món in theo mẫu được, đọc từ tiêu đề khi ASIN chưa có phân loại. Tên cụ thể đứng trước ("jewelry tray with keychain" là khay). */
const PRINTABLE = ["jewelry dish", "ring dish", "trinket dish", "jewelry tray", "trinket tray", "kitchen towel", "cutting board", "makeup bag", "wine bag", "tote bag", "night light", "mason jar", "picture frame", "wine glass", "keepsake box",
  "compact mirror", "cake topper", "handkerchief", "suncatcher", "ornament", "tumbler", "mug", "candle", "keychain", "plaque", "blanket", "pillow", "coaster", "magnet", "sweatshirt", "shirt", "necklace", "doormat", "sign", "card"];
const printableOf = (title: string) => PRINTABLE.find((name) => matcher(name)(title)) ?? null;
/** Hãng thuỷ tinh thổi, hàng sưu tầm, đồ móc len: không vẽ lại thành mẫu in được. */
const NOT_PRINT = /old world christmas|kurt adler|hallmark|\bblown\b|crochet|\bplush/i;
/** Bộ quà nhiều món, bút: không có một hình để vẽ lại. */
const NO_ARTWORK = new Set(["gift basket", "gift set", "gift box", "pen"]);
/** "Aunt Gifts from Niece" là quà cho dì: bỏ phần "from …" rồi mới xem tiêu đề có gọi đúng người nhận không. */
const receiver = (title: string) => title.replace(/\bfrom\b[^,|.–-]*/gi, " ");
/**
 * Mẫu bán từ STRONG_SALES cái/tháng để người làm mẫu xem có vẽ lại lên phôi của mình được không: same = cùng loại món (mọi chất liệu, cả ngách sát bên), other = phôi khác nhưng đúng ngách.
 * Không đưa vào điểm nào: khác phôi thì giá vốn và lãi khác. Nguồn: dữ liệu quét + trang 1 Amazon (chỉ ô có nhãn "bought").
 * all phải qua withBought trước. core: chữ của đúng ngách, xếp lên trước ngách sát bên. skip: ASIN đã hiện ở khối cạnh tranh.
 */
export function refPicks(all: MarketAsin[], hits: PageHit[], kinds: Map<string, AsinKind>, f: RefFilter & { text: string; core?: string }, pt: string | undefined, skip: Set<string>): RefPicks {
  const scope = [f.text, f.near].filter(Boolean).join("|");
  const match = matcher(scope);
  const exact = matcher(f.text);
  const text = (title: string) => match(receiver(title)) && !NOT_PRINT.test(title);
  const core = f.core ? matcher(f.core) : () => true;
  const not = f.not ? matcher(f.not) : null;
  const out = new Set(f.exclude ?? []);
  const known = new Set(all.map((a) => a.asin));
  const onPage = new Map<string, MarketAsin>();
  for (const h of hits) {
    const kind = kinds.get(h.asin);
    const item = kind?.pt || printableOf(h.title);
    if (!h.bought || !item || known.has(h.asin) || onPage.has(h.asin) || kind?.pod === false || !text(h.title) || not?.(h.title)) continue;
    onPage.set(h.asin, {
      asin: h.asin, niche: "", pt: item, material: kind?.material ?? materialOf(h.title) ?? "", form: "", title: h.title,
      sales: h.bought, basis: "floor", price: priceOf(h.priceText), reviews: null, age: null, parent: null,
    });
  }
  // Nhãn ngách do AI gắn hay rộng quá (túi đựng đồ nam gắn "wedding anniversary") nên ở đây chỉ tin chữ trong tiêu đề
  const sold = [...filterMarket(all, { text: scope, not: f.not }).filter((a) => text(a.title)), ...onPage.values()].filter((a) => measured(a) && a.sales >= STRONG_SALES && !out.has(a.asin) && !skip.has(a.asin));
  const every = oneProductEach(sold);
  const list = [...every.filter((a) => core(a.title)), ...every.filter((a) => !core(a.title))];
  const pts = new Set((pt ?? "").split("|").map((x) => x.trim().toLowerCase()).filter(Boolean));
  const perPt = new Map<string, number>();
  return {
    same: list.filter((a) => pts.has(a.pt)).slice(0, REF_SAME),
    other: list.filter((a) => {
      if (pts.has(a.pt) || NO_ARTWORK.has(a.pt) || !exact(receiver(a.title))) return false;
      const n = (perPt.get(a.pt) ?? 0) + 1;
      perPt.set(a.pt, n);
      return n <= REF_PER_PT;
    }).slice(0, REF_OTHER),
  };
}
/** Chữ không gọi tên ngách nào: chất liệu, màu, cỡ, "gift", "personalized"… */
const NOT_NICHE = new Set(["gift", "for", "a", "an", "the", "of", "and", "in", "to", "with", "my", "our", "your", "is", "on", "that", "from", "christmas", "xmas", "tree", "hanging", "holiday", "decoration", "decor", "glass", "crystal", "ceramic", "acrylic", "wooden", "wood", "metal",
  "women", "men", "woman", "man", "her", "him", "unique", "funny", "cute", "best", "set", "large", "small", "mini", "new", "idea", "stuff", "present", "keepsake", "year", "11oz", "20oz", "oz", "pack", "color", "colored", "black", "white", "red", "blue", "green", "pink", "gold", "silver", "window", "outdoor", "indoor"].map(stem));
/** Đồ thủ công, đồ trang trí theo bộ, hàng in tên riêng: không phải ngách quà in sẵn. */
const NOT_GIFT = /personali|custom|\bdiy\b|craft|hook|storage|\bbox|bulk|clear|fillable|shatterproof|\bballs?\b|blown|topper|\bkit|hanger|\bstand|\bled\b|light|picture|photo|hallmark|disney|\bnfl\b|\bmlb\b|\bnba\b|university/;
export interface Slot { keyword: string; volume: number; listings: number; strong: number }
/**
 * Tìm khe: câu khách gõ có gọi tên phôi (pt), từ `min` lượt, mà dữ liệu quét có dưới CROWD_LIMIT mẫu cho ngách đó. Các câu cùng nghĩa gộp làm một.
 * Mới là gợi ý để nghĩ: vẫn phải mở trang 1 Amazon, tra tháng thường và xem store có làm được kiểu này không.
 */
export function thinSlots(all: MarketAsin[], keywords: Array<readonly [string, number, ...unknown[]]>, pt: string, min: number): Slot[] {
  const items = new Set(itemWords(pt));
  // Phôi có tên hai chữ ("jewelry dish") thì câu khách gõ phải đủ hai chữ, không thì "dish towels" cũng lọt
  const names = pt.split("|").map((p) => tokens(p)).filter((w) => w.length > 0);
  const full = names.some((w) => w.length > 1) ? names.filter((w) => w.length > 1) : names;
  const pool = filterMarket(all, { pt }).map((a) => ({ a, words: new Set(tokens(`${a.title} ${a.niche}`)) }));
  const best = new Map<string, { keyword: string; volume: number; need: string[] }>();
  for (const [keyword, volume] of keywords) {
    if (volume < min || NOT_GIFT.test(keyword)) continue;
    const words = tokens(keyword);
    if (!full.some((name) => name.every((w) => words.includes(w)))) continue;
    const need = Array.from(new Set(words)).filter((w) => !items.has(w) && !NOT_NICHE.has(w) && !/^\d+$/.test(w) && !["jewelry", "trinket", "ring", "coffee"].includes(w)).sort();
    if (!need.length || need.length > 4) continue;
    const old = best.get(need.join(" "));
    if (!old || old.volume < volume) best.set(need.join(" "), { keyword, volume, need });
  }
  return Array.from(best.values(), ({ keyword, volume, need }) => {
    const found = oneProductEach(pool.filter((x) => need.every((w) => x.words.has(w))).map((x) => x.a));
    return { keyword, volume, listings: found.length, strong: found.filter((a) => a.sales >= STRONG_SALES).length };
  }).filter((s) => s.listings < CROWD_LIMIT).sort((a, b) => b.volume - a.volume);
}
const pageText = (p: PageOne) => `trang 1 Amazon khi gõ “${p.keyword}” có ${p.onNiche}/${p.total} ô đúng ngách và đúng món`;
/**
 * Thấy người khác bán được thì chưa nhảy vào. Còn ít người bán: đậu. Đã đông mà chính store từng thắng ở các ngách cùng kiểu cũng đông như vậy
 * (crowdedLike): yếu, chỉ thử một mẫu. Ngách và phôi đều đang win ở store (bothWin) cũng vậy. Đã đông mà store chưa từng thắng ở chỗ như vậy: rớt.
 */
export function crowdGate(listings: number, page: PageOne | null, crowdedLike: LikeRecord | null, bothWin = false): Gate {
  const full = page != null && page.total > 0 && page.onNiche / page.total >= PAGE_FULL;
  const seen = page ? `, ${pageText(page)}` : "";
  if (listings < CROWD_LIMIT && !full) {
    return page ? { state: "pass", note: `Còn ít người bán: dữ liệu quét có ${listings} mẫu${seen}` } : { state: "weak", note: `Dữ liệu quét có ${listings} mẫu, chưa mở trang 1 Amazon để kiểm lại` };
  }
  const how = listings < CROWD_LIMIT ? `Đã đông: dữ liệu quét chỉ có ${listings} mẫu nhưng ${pageText(page!)}` : `Đã đông: dữ liệu quét có ${listings} mẫu${seen}`;
  const record = crowdedLike?.tested ? `${crowdedLike.win}/${crowdedLike.tested} ngách ${crowdedLike.name} cũng đông như vậy` : "";
  if (proven(crowdedLike)) return { state: "weak", note: `${how}. Store từng win ${record}, nên đáng thử một mẫu` };
  if (bothWin) return { state: "weak", note: `${how}. Ngách và phôi đều đang win ở store nên chỉ thử một mẫu` };
  return { state: "fail", note: `${how}. ${record ? `Store mới win ${record}` : "Store chưa thử ngách cùng kiểu nào đông như vậy"}` };
}
/** Thêm mẫu cho cặp đang win: đếm riêng từng mẫu đề xuất. */
export function targetCrowdGate(targets: TargetStat[], similar: LikeRecord | null): Gate {
  const thin = targets.filter((t) => (t.crowd ?? 0) < CROWD_LIMIT);
  const busy = targets.filter((t) => !thin.includes(t));
  const say = (l: TargetStat[]) => l.map((t) => `${t.name.toLowerCase()} (${t.crowd})`).join(", ");
  if (!busy.length) return { state: "pass", note: `Cả ${targets.length} mẫu đề xuất đều còn ít người bán trong dữ liệu quét: ${say(thin)}` };
  const note = `${thin.length ? `Còn ít người bán trong dữ liệu quét: ${say(thin)}. ` : ""}Đã đông: ${say(busy)}`;
  return { state: thin.length * 2 >= targets.length || proven(similar) ? "pass" : "weak", note };
}

/** Nói rõ phần nào nhìn thấy, phần nào là đề xuất. */
export const EDGE_SOURCE = "Hai ý đầu: AI xem ảnh các mẫu trên Amazon và đọc lời khách. Hai ý sau: AI đề xuất, chưa bán thử.";

/** Câu nói quá về mẫu của người khác: agent chỉ xem được một phần Amazon nên không được nói "không ai", "mẫu nào cũng". Trả về chữ phạm lỗi. */
export function overclaim(text: string): string | null {
  return /không ai|chưa ai|không (?:có )?mẫu nào|(?:mẫu|câu|khay) nào cũng|duy nhất|(?:^|[.:;]\s*)toàn(?=\s)/i.exec(text)?.[0].replace(/^[.:;]\s*/, "") ?? null;
}

/** Quy tắc dừng chung, đo trên các mẫu store đã lên kệ: đa số mẫu win phải 2–3 tháng mới có đơn đầu. */
export const STOP_RULE = "Đếm từ đơn đầu tiên, không đếm từ ngày lên kệ. Sau 4 tháng chưa có đơn, hoặc dưới 10 cái trong 3 tháng từ đơn đầu: dừng. Từ 10 tới 29 cái: theo dõi tiếp. Từ 30 cái: làm thêm mẫu. Hàng theo mùa thì chờ hết tháng cao điểm mới xét dừng.";

/**
 * Kết luận của một ý. Ý mới xét ba câu: store có làm được kiểu này không, còn ít người bán không, khách có tìm không. Có người khác bán chạy
 * chỉ là thông tin tham khảo, vì thử lại trên các đợt cũ thì càng nhiều mẫu bán chạy càng khó win.
 * Store đã chứng minh (≥ 4 thứ cùng kiểu, ít nhất 3/4 win) thì từ khoá sát nhỏ không đánh rớt ý: 14/15 cặp khay đang win của MALFIRST có
 * từ khoá sát dưới 500. Cặp đang bán không có cổng đông/ít: chấm bằng việc thị trường còn mua không.
 * Đo lại 26/12/2026 trên 873 cặp đã có kết quả của 7 store: ít người bán + kiểu store hay win thì win 59/66; trong đó cặp vừa thiếu lượt tìm
 * vừa chưa ai bán mạnh vẫn win 22/26. Vì vậy không hạ nhãn vì hai lý do này.
 */
/** Bằng chứng có người mua của một ý mới. */
export interface BuyerProof {
  /** Mẫu trong dữ liệu quét bán từ 50 cái/tháng, và ô trang 1 Amazon ghi đã bán từ 50 cái. */
  strong: number; page: number;
  /** Đơn quảng cáo của store trên phôi này từ câu có nhắc ngách. */
  paid: number; paidEnough: number;
  /** Kiểu ngách này trên phôi này store win từ 3/4. */
  proven: boolean;
  /** Món này đang bán được ở các ngách cùng kiểu nào. */
  soldAt: readonly string[];
}
/** Người tìm nhiều chưa đủ: không ai mua thì không gợi ý. Cần một bằng chứng bất kỳ. */
export const hasBuyers = (b: BuyerProof): boolean => b.strong > 0 || b.page > 0 || b.proven || b.paid >= b.paidEnough || b.soldAt.length > 0;

export function decideIdea(g: { own: Gate; market: Gate; search: Gate; crowd?: Gate }, isProven: boolean): IdeaDecision {
  const room = g.crowd ?? g.market;
  const all = [g.own, room, g.search];
  if (all.some((x) => x.state === "fail")) return "Chưa đủ căn cứ";
  const must = isProven ? [g.own, room] : all;
  return must.every((x) => x.state === "pass") ? "Nên làm" : "Test nhỏ";
}
