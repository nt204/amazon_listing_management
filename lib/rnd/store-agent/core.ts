// Agent R&D theo TỪNG STORE — phần tính toán thuần (không DB, không AI): sản phẩm → phôi × ngách → cái nào win,
// thống kê thị trường, mùa vụ, chấm ý tưởng. Tool dòng lệnh: scripts/rnd-store-agent.ts; cách suy luận: .claude/skills/rnd-store.
// Nguyên tắc: số của store chỉ lấy từ chính store đó; thị trường (crawl, H10) dùng chung. AI không viết số, code tính.
import { SKU_WIN_CRITERIA } from "../../accounting/sku-win-criteria";

export interface MonthCell { month: number; q: number; revenue: number; profit: number; basecost: number }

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
}

/**
 * win = đạt tiêu chí WIN của team và 3 tháng gần nhất vẫn lãi; win_weak = từng đạt nhưng 3 tháng gần nhất không lãi
 * (đang yếu hoặc hết mùa); profit = có lãi, chưa đạt WIN; new = lên kệ < 4 tháng, chưa kết luận; lose = lỗ;
 * no_sale = đã đủ thời gian test mà không bán.
 */
export type Verdict = "win" | "win_weak" | "profit" | "new" | "lose" | "no_sale";
export const VERDICT_VI: Record<Verdict, string> = {
  win: "WIN", win_weak: "Win nhưng đang yếu", profit: "Có lãi, chưa win", new: "Mới, chưa kết luận", lose: "Lỗ", no_sale: "Không bán",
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

export function verdictOf(t: Totals, age: number | null): Verdict {
  const win = t.q > SKU_WIN_CRITERIA.minSales && t.profit > SKU_WIN_CRITERIA.minProfit && (t.roi ?? 0) > SKU_WIN_CRITERIA.minRoi;
  if (win) return t.recentProfit > 0 ? "win" : "win_weak";
  if (age != null && age < 3) return "new";
  if (t.q <= 0) return "no_sale";
  return t.profit > 0 ? "profit" : "lose";
}

export interface ProductResult extends ProductRow { totals: Totals; age: number | null; verdict: Verdict }

export function analyzeProducts(rows: ProductRow[], year: number, lastMonth: number): ProductResult[] {
  return rows
    .map((r) => {
      const totals = totalsOf(r.months, lastMonth);
      const age = monthsListed(r.listing, year, lastMonth);
      return { ...r, totals, age, verdict: verdictOf(totals, age) };
    })
    .sort((a, b) => b.totals.profit - a.totals.profit);
}

export interface PairResult {
  niche: string; phoi: string; channels: string[]; skus: string[];
  totals: Totals; verdict: Verdict;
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
    const tested = items.filter((i) => i.verdict !== "new");
    return {
      niche: items[0].niche, phoi: items[0].phoi,
      channels: Array.from(new Set(items.map((i) => i.channel))).sort(),
      skus: items.map((i) => i.sku), totals,
      verdict: verdictOf(totals, ages.length ? Math.max(...ages) : null),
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
}

/** Số riêng ASIN từ một dòng market_asin_snapshots (cùng quy tắc scoutSales ở gap-scout.ts). */
export function snapshotSales(r: { source: string; sales: number | null; salesSource: string | null; variations: number | null }) {
  if (r.sales == null || r.sales <= 0) return null;
  if (r.source === "xray" || r.salesSource === "asin_child" || r.salesSource === "helium10_xray") return { sales: r.sales, basis: "xray" as const };
  if (r.salesSource === "amazon_badge") return { sales: r.sales, basis: "floor" as const };
  // helium10 cũ = số cả nhóm, không rõ số biến thể → ước thô
  if ((r.variations ?? 1) <= 1 && r.salesSource !== "helium10") return { sales: r.sales, basis: "asin" as const };
  return { sales: Math.round(r.sales / Math.max(1, r.variations ?? 1)), basis: "rough" as const };
}

export const stem = (word: string) => {
  const w = word.toLowerCase().replace(/['’]s?$/g, "").replace(/['’]/g, "");
  return w.length > 3 && /[^s]s$/.test(w) && !/(us|is)$/.test(w) ? w.slice(0, -1) : w;
};
export const tokens = (text: string) => (text.toLowerCase().match(/[a-z0-9'’]+/g) ?? []).map(stem);

/** "a b|c" → khớp khi chứa đủ (a và b) hoặc c, không phân biệt số nhiều. */
export function matcher(expr: string) {
  const groups = expr.split("|").map((g) => tokens(g)).filter((g) => g.length);
  return (text: string) => {
    const set = new Set(tokens(text));
    return groups.some((g) => g.every((t) => set.has(t)));
  };
}

/** Nhiều biến thể của cùng một listing chỉ tính một lần (giữ con bán nhiều nhất). */
export function oneProductEach(items: MarketAsin[]): MarketAsin[] {
  const best = new Map<string, MarketAsin>();
  for (const a of items) {
    const key = a.parent ?? ((a.reviews ?? 0) >= 20 ? `${a.reviews}|${a.pt}|${a.title.slice(0, 20).toLowerCase()}` : a.asin);
    const prev = best.get(key);
    if (!prev || a.sales > prev.sales) best.set(key, a);
  }
  return Array.from(best.values()).sort((a, b) => b.sales - a.sales);
}

const median = (v: number[]) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Một mẫu "bán tốt" trên thị trường: từ chừng này đơn/tháng. */
export const STRONG_SALES = 50;

export interface MarketStat {
  listings: number; strong: number; strongFresh: number; medianSales: number | null; medianStrongPrice: number | null;
  /** Phần số bán của listing đứng đầu — cao = ngách do một listing giữ. */
  topShare: number | null; top: MarketAsin[];
}

export function marketStat(items: MarketAsin[], top = 5): MarketStat {
  const list = oneProductEach(items);
  const strong = list.filter((a) => a.sales >= STRONG_SALES);
  const total = list.reduce((s, a) => s + a.sales, 0);
  return {
    listings: list.length, strong: strong.length,
    strongFresh: strong.filter((a) => a.age != null && a.age <= 365).length,
    medianSales: median(list.map((a) => a.sales)),
    medianStrongPrice: median(strong.map((a) => a.price).filter((p): p is number => p != null)),
    topShare: total > 0 ? list[0].sales / total : null,
    top: list.slice(0, top),
  };
}

/** exclude: ASIN đọc tiêu đề thấy không đúng ngách / phôi (ví dụ "Marine" là tên màu) — không được đếm. */
export interface MarketFilter { pt?: string; material?: string; niche?: string; text?: string; exclude?: string[] }

/** pt / material: đúng tên crawl, nhiều giá trị cách nhau "|"; niche: khớp tên ngách; text: khớp tiêu đề hoặc ngách. */
export function filterMarket(all: MarketAsin[], f: MarketFilter): MarketAsin[] {
  const pts = f.pt ? new Set(f.pt.split("|").map((s) => s.trim().toLowerCase())) : null;
  const mats = f.material ? new Set(f.material.split("|").map((s) => s.trim().toLowerCase())) : null;
  const niche = f.niche ? matcher(f.niche) : null;
  const text = f.text ? matcher(f.text) : null;
  const out = new Set(f.exclude ?? []);
  return all.filter((a) =>
    !out.has(a.asin) && !(a.parent && out.has(a.parent)) &&
    (!pts || pts.has(a.pt)) && (!mats || mats.has(a.material)) && (!niche || niche(a.niche)) &&
    (!text || text(`${a.title} ${a.niche}`)));
}

// ---------- Search volume + mùa vụ ----------

export interface KeywordInfo {
  keyword: string;
  /** Helium 10, lượt tìm/tháng lúc tra. null = H10 chưa có số. */
  volume: number | null;
  trend: number | null; competing: number | null; fetchedAt: string | null;
  /** SellerSprite 12 tháng gần nhất (thang ước tính khác H10 — chỉ dùng xem mùa). */
  months: Array<{ month: string; volume: number }>;
}

export interface Season {
  /** Tháng thường (trung vị 12 tháng) và đỉnh, theo SellerSprite. */
  usual: number; peak: number; peakMonth: number; seasonal: boolean;
}

/** Cần ≥ 10 tháng có dòng số; đỉnh ≥ 2,5 lần tháng thường = theo mùa. */
export function seasonOf(months: Array<{ month: string; volume: number }>): Season | null {
  const last = [...months].sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
  if (last.length < 10) return null;
  const peak = last.reduce((a, b) => (b.volume > a.volume ? b : a));
  if (peak.volume <= 0) return null;
  const usual = median(last.map((m) => m.volume)) ?? 0;
  return { usual, peak: peak.volume, peakMonth: Number(peak.month.slice(5, 7)), seasonal: peak.volume >= 2.5 * Math.max(usual, 1) };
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
  const done = pairs.filter((p) => p[key] === name.trim().toLowerCase() && p.verdict !== "new");
  return { win: done.filter((p) => p.verdict === "win" || p.verdict === "win_weak").length, tested: done.length };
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
/** samePhoi = false: bộ lọc đếm mọi phôi, mới chứng minh ngách có người mua chứ chưa chứng minh phôi này. */
export function marketGate(m: MarketStat, samePhoi = true): Gate {
  if (!samePhoi && m.strong >= 2) return { state: "weak", note: `${m.strong} mẫu bán ≥ ${STRONG_SALES}/tháng nhưng tính cả phôi khác, chưa có bằng chứng riêng cho phôi này` };
  if (m.strong >= 5 && m.strongFresh >= 1) return { state: "pass", note: `${m.strong} mẫu bán từ ${STRONG_SALES} cái/tháng, trong đó ${m.strongFresh} mẫu lên kệ chưa tới 1 năm` };
  if (m.strong >= 2) return { state: "weak", note: `${m.strong} mẫu bán từ ${STRONG_SALES} cái/tháng, ${m.strongFresh ? `trong đó ${m.strongFresh} mẫu lên kệ chưa tới 1 năm` : "không có mẫu nào dưới 1 năm"}` };
  return { state: "fail", note: `Dữ liệu crawl mới có ${m.strong} mẫu bán ≥ ${STRONG_SALES}/tháng` };
}
/**
 * Lượt tìm tháng thường, để số lấy đúng dịp lễ không làm ý tưởng đậu oan: trung vị 12 tháng (SellerSprite);
 * chưa có thì bỏ phần tăng 30 ngày qua của H10. Không lấy quá số H10 đang có.
 */
export function usualVolume(k: KeywordInfo): number {
  if (!k.volume) return 0;
  const season = seasonOf(k.months);
  if (season) return Math.min(k.volume, Math.round(season.usual));
  return k.trend && k.trend > 0 ? Math.round(k.volume / (1 + k.trend / 100)) : k.volume;
}
export function searchGate(keywords: KeywordInfo[]): Gate {
  const n = (v: number) => v.toLocaleString("en-US");
  const now = Math.max(0, ...keywords.map((k) => k.volume ?? 0));
  const usual = Math.max(0, ...keywords.map(usualVolume));
  if (usual >= 1000) return { state: "pass", note: `Keyword lớn nhất ${n(usual)} lượt vào tháng thường` };
  if (now >= 1000) return { state: "weak", note: `Chủ yếu tìm theo mùa: lúc tra ${n(now)}, tháng thường ${n(usual)}` };
  // Tra ngoài mùa thì số H10 thấp: xem đỉnh 12 tháng để không bỏ sót hàng mùa (Mother's Day tra vào tháng 12)
  const top = keywords.filter((k) => k.volume).map((k) => seasonOf(k.months)).filter((x) => x != null).sort((x, y) => y.peak - x.peak)[0];
  if (top && top.seasonal && top.peak >= 1000) return { state: "weak", note: `Chỉ tìm theo mùa: đỉnh tháng ${top.peakMonth} khoảng ${n(top.peak)}, tháng thường ${n(usual)}` };
  if (now >= 300) return { state: "weak", note: `Keyword lớn nhất chỉ ${n(now)} lượt/tháng` };
  return { state: "fail", note: now ? `Keyword lớn nhất ${n(now)} lượt/tháng` : "H10 chưa có lượt tìm" };
}
/** Cổng nào fail → chưa đủ; cả ba pass → nên làm; còn lại → test nhỏ. */
export function decide(gates: Gate[]): IdeaDecision {
  if (gates.some((g) => g.state === "fail")) return "Chưa đủ căn cứ";
  return gates.every((g) => g.state === "pass") ? "Nên làm" : "Test nhỏ";
}
