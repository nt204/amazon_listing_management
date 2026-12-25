// Bản báo cáo R&D theo store dùng trong app (màn AI R&D): cùng số với report.html, gọn lại để lưu DB. Không đụng DB, dùng được ở client.
import { STRONG_SALES, usualVolume, type Gate, type IdeaDecision, type MarketAsin, type PairResult, type ProductResult, type Season, type TrackRecord, type Verdict } from "./core";
import { decisionLabel, type IdeaDirection, type PhoiPortrait, type ReportData, type ScoredIdea } from "./report";

export interface AppSample extends Pick<MarketAsin, "asin" | "title" | "sales" | "basis" | "price" | "reviews" | "age"> { image: string | null }
export interface AppPair {
  niche: string; phoi: string; verdict: Verdict; skus: number; tested: number; winSkus: number;
  q: number; profit: number; perItem: number | null; roi: number | null; price: number | null; recentQ: number; recentProfit: number;
}
export interface AppIdea {
  direction: IdeaDirection; niche: string; phoi: string; decision: IdeaDecision; label: string;
  reason: string; plan: string[]; risk: string;
  gates: { own: Gate; market: Gate; search: Gate };
  base: AppPair[];
  /** Thành tích của phôi / ngách này trong store. */
  record: { phoi: TrackRecord; niche: TrackRecord };
  /** Tên phôi (hoặc ngách) gốc để gom nhóm. */
  group: string;
  keywords: Array<{ keyword: string; volume: number | null; usual: number; competing: number | null; fetchedAt: string | null }>;
  season: Season | null; seasonKeyword: string | null; launch: { by: string; late: boolean } | null;
  listings: number; excluded: number; strong: number; marketPrice: number | null; ownPrice: number | null;
  /** Mọi mẫu bán từ STRONG_SALES cái/tháng đã đếm (ít nhất 10 mẫu đầu). */
  samples: AppSample[];
}
export interface AppReport {
  store: string; year: number; lastMonth: number; generatedAt: string; marketDate: string | null; notes: string;
  products: { total: number } & Record<Verdict, number>;
  phoi: PhoiPortrait[]; ideas: AppIdea[]; wins: AppPair[];
  rejected: Array<{ niche: string; phoi: string; reason: string }>;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'" };
const plain = (s: string) => s.replace(/&(?:amp|quot|#39);/g, (e) => ENTITIES[e]);

const pairOf = (p: PairResult): AppPair => ({
  niche: p.niche, phoi: p.phoi, verdict: p.verdict, skus: p.skus.length, tested: p.tested, winSkus: p.winSkus,
  q: p.totals.q, profit: p.totals.profit, perItem: p.totals.perItem, roi: p.totals.roi, price: p.totals.price,
  recentQ: p.totals.recentQ, recentProfit: p.totals.recentProfit,
});

function ideaOf(i: ScoredIdea, images: Map<string, string>): AppIdea {
  return {
    direction: i.direction, niche: i.niche, phoi: i.phoi, decision: i.decision, label: decisionLabel(i),
    reason: i.reason, plan: i.plan, risk: i.risk, gates: i.gates, base: i.base.map(pairOf), record: i.record,
    group: (i.direction === "phoi_moi" ? i.basedOn[0]?.niche ?? i.niche : i.phoi).trim().toLowerCase(),
    keywords: i.keywordInfo.map((k) => ({ keyword: k.keyword, volume: k.volume, usual: usualVolume(k), competing: k.competing, fetchedAt: k.fetchedAt })),
    season: i.season, seasonKeyword: i.seasonKeyword, launch: i.launch, listings: i.stat.listings, excluded: i.market.exclude?.length ?? 0, strong: i.stat.strong, marketPrice: i.stat.medianStrongPrice,
    ownPrice: i.base.find((p) => p.phoi === i.phoi.trim().toLowerCase())?.totals.price ?? null,
    samples: i.stat.top.filter((a, n) => n < 10 || a.sales >= STRONG_SALES).map((a) => ({
      asin: a.asin, title: plain(a.title), sales: a.sales, basis: a.basis, price: a.price != null && a.price > 0 ? a.price : null,
      reviews: a.reviews, age: a.age, image: images.get(a.asin) || null,
    })),
  };
}

export function appReport(d: ReportData, products: ProductResult[], pairs: PairResult[], images: Map<string, string>, marketDate: string | null): AppReport {
  const count = (v: Verdict) => products.filter((p) => p.verdict === v).length;
  return {
    store: d.store, year: d.year, lastMonth: d.lastMonth, generatedAt: d.generatedAt, marketDate, notes: d.notes,
    products: {
      total: products.length, win: count("win"), win_weak: count("win_weak"), profit: count("profit"), new: count("new"), lose: count("lose"),
      no_sale: count("no_sale"),
    },
    phoi: d.phoi, ideas: d.ideas.map((i) => ideaOf(i, images)), wins: pairs.filter((p) => p.verdict === "win").map(pairOf), rejected: d.rejected,
  };
}

/** Ba phần của báo cáo, đúng thứ tự người đọc cần: cái đang có → ngách mới cho phôi → phôi mới cho ngách. */
export function ideaSections(ideas: AppIdea[]): Array<{ title: string; ideas: AppIdea[] }> {
  const pick = (...directions: IdeaDirection[]) => ideas.filter((i) => directions.includes(i.direction));
  return [
    { title: "Cái đang có", ideas: pick("hien_co", "them_mau").sort((a, b) => (b.base[0]?.profit ?? 0) - (a.base[0]?.profit ?? 0)) },
    { title: "Ngách mới cho phôi của store", ideas: pick("ngach_moi", "ghep_win") },
    { title: "Phôi mới cho ngách của store", ideas: pick("phoi_moi") },
  ].filter((s) => s.ideas.length);
}
