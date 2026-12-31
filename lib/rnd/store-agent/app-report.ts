// Bản báo cáo R&D theo store dùng trong app (màn AI R&D): cùng số với report.html, gọn lại để lưu DB. Không đụng DB, dùng được ở client.
import { STRONG_SALES, usualBasis, usualVolume, type Demand, type IdeaDecision, type LikeRecord, type MarketAsin, type PageOne, type PageSeen, type PairResult, type ProductResult, type Season, type TargetStat, type TrackRecord, type Verdict } from "./core";
import { decisionLabel, ownPrice, type Edge, type IdeaDirection, type LaterPair, type PhoiPortrait, type ReportData, type ScoredIdea } from "./report";
import type { PhoiCost } from "./phoi-cost";
import type { IdeaPrice } from "./phoi-price";
import type { StockAlert } from "./stock";
import { samePair, type IdeaChoice } from "./choice";

export interface AppSample extends Pick<MarketAsin, "asin" | "title" | "sales" | "basis" | "group" | "price" | "reviews" | "age"> {
  image: string | null;
  /** Nhãn "300+ bought in past month" trên trang 1 Amazon; thiếu = chưa thấy nhãn. */
  bought?: number;
  /** Lần quét gần nhất có mẫu này. */
  scannedAt?: string | null;
  /** Chỉ ghi ở mẫu tham khảo, vì ở đó mỗi mẫu một phôi, một chất liệu. */
  pt?: string; material?: string;
}
/** Phôi của một ý dễ hay khó có, tính ở phoi-source.ts. */
export interface PhoiSource {
  /** 1 = store này đã có phôi, 2 = store khác trong công ty đang làm, 3 = công ty chưa làm, phải tìm xưởng. */
  level: 1 | 2 | 3;
  /** Mức 2: các store đang làm. */
  stores?: string[];
}
export const sourceText = (s: PhoiSource): string =>
  s.level === 1 ? "Store đã có phôi này" : s.level === 2 ? `Store khác đang làm phôi này: ${(s.stores ?? []).join(", ")}` : "Công ty chưa làm phôi này, cần tìm xưởng";
export interface AppPair {
  niche: string; phoi: string; verdict: Verdict; skus: number; tested: number; winSkus: number;
  q: number; profit: number; perItem: number | null; roi: number | null; price: number | null; recentQ: number; recentProfit: number;
}
export interface AppIdea {
  direction: IdeaDirection; niche: string; phoi: string; decision: IdeaDecision; label: string;
  reason: string; plan: string[]; risk: string;
  gates: ScoredIdea["gates"];
  base: AppPair[];
  /** Thành tích của phôi / ngách này trong store. */
  record: { phoi: TrackRecord; niche: TrackRecord };
  /** Tên phôi (hoặc ngách) gốc để gom nhóm. */
  group: string;
  keywords: Array<{ keyword: string; volume: number | null; usual: number; competing: number | null; fetchedAt: string | null; close?: boolean; basis?: "nam" | "uoc" | null; /** Điểm IQ của Helium 10, từ 28/12/2026. */ iq?: number | null }>;
  season: Season | null; seasonKeyword: string | null; /** Tháng đầu và tháng cuối của 12 tháng dùng để xem mùa, từ bản 4. */ seasonSpan?: [string, string] | null; launch: { by: string; late: boolean } | null;
  listings: number; excluded: number; strong: number; marketPrice: number | null; /** Giá giữa của mọi mẫu tìm thấy, dùng khi chưa có mẫu nào đo được bán tốt. */ anyPrice?: number | null; ownPrice: number | null;
  /** Mọi mẫu bán từ STRONG_SALES cái/tháng đã đếm (ít nhất 10 mẫu đầu). */
  samples: AppSample[];
  /** Từ bản 2: kết quả của store ở những thứ cùng kiểu, và từng mẫu đề xuất. */
  like?: LikeRecord | null; targets?: TargetStat[];
  /** Từ bản 3: mọi mẫu cùng loại hàng cho ngách, trang 1 Amazon, và mẫu của store khác gì. */
  crowd?: number; pageOne?: PageOne | null; edge?: Edge;
  /** Từ bản 4: mẫu bán chạy khác chất liệu (same) và khác phôi (other) để tham khảo redesign, không tính điểm. */
  refs?: { same: AppSample[]; other: AppSample[] } | null;
  /** Từ bản 4: cộng cả nhóm từ khoá theo mức R&D của store. */
  demand?: Demand | null;
  /** Sup, giá vốn, MOQ. Thiếu = bản lập trước khi có file sup. */
  cost?: PhoiCost | null;
  /** Giá các mẫu đúng phôi đang bán tốt: đúng ngách, hoặc mọi ngách khi ngách chưa đủ mẫu. Thiếu = bản lập trước 28/12/2026, marketPrice khi đó có lẫn phôi khác. */
  phoiPrice?: IdeaPrice | null;
  /** Mục FBM: mẫu, giá, lời khách chỉ lấy từ hàng FBM có personalized hoặc custom. Thiếu = xem mọi mẫu. */
  fbmOnly?: true;
  /** Ý do lượt AI làm thêm đưa vào để tham khảo, chưa ai chọn. Màn hình ghi nhỏ "Gợi ý" tới khi team quyết định. */
  tip?: boolean;
  /** Số bán và thị trường của ý này tính tới ngày nào. Thiếu = bản lập trước 30/12/2026. */
  asOf?: { sales: string | null; market: string | null };
  /** Ngày đưa gợi ý vào. */
  tipAt?: string;
  /** Phôi dễ hay khó có. Thiếu = bản lập trước 30/12/2026. */
  source?: PhoiSource;
}
export interface AppReport {
  store: string; year: number; lastMonth: number; generatedAt: string; marketDate: string | null; notes: string;
  /** Tháng cuối chưa chốt sổ: số bán thật tới ngày này, lãi tạm tính. */
  openTo?: string | null;
  products: { total: number } & Record<Verdict, number>;
  phoi: PhoiPortrait[]; ideas: AppIdea[]; wins: AppPair[];
  rejected: Array<{ niche: string; phoi: string; reason: string }>;
  /** Cặp có căn cứ nhưng còn thiếu một điều. Thiếu trường này = bản lập trước khi có mục "Để sau". */
  later?: LaterPair[];
  stopRule?: string;
  /** Số liệu lấy từ đâu, đọc thế nào. Thiếu ở bản lập trước 28/12/2026, khi đó nằm chung trong notes. */
  about?: string;
  /** Mẫu ra tiền mà đã hết hoặc sắp hết hàng. null hoặc thiếu = store chưa có dữ liệu tồn, hay bản lập trước 28/12/2026. */
  stock?: StockAlert[] | null;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'" };
const plain = (s: string) => s.replace(/&(?:amp|quot|#39);/g, (e) => ENTITIES[e]);

const pairOf = (p: PairResult): AppPair => ({
  niche: p.niche, phoi: p.phoi, verdict: p.verdict, skus: p.skus.length, tested: p.tested, winSkus: p.winSkus,
  q: p.totals.q, profit: p.totals.profit, perItem: p.totals.perItem, roi: p.totals.roi, price: p.totals.price,
  recentQ: p.totals.recentQ, recentProfit: p.totals.recentProfit,
});

/** 12 tháng gần nhất của từ khoá dùng để xem mùa, đúng các tháng seasonOf đã tính. */
function seasonSpan(i: ScoredIdea): [string, string] | null {
  const months = (i.season && i.keywordInfo.find((k) => k.keyword === i.seasonKeyword)?.months.map((m) => m.month).sort().slice(-12)) || [];
  return months.length ? [months[0], months.at(-1)!] : null;
}

function ideaOf(i: ScoredIdea, images: Map<string, string>, seen: Map<string, PageSeen>): AppIdea {
  const sample = (a: MarketAsin): AppSample => {
    const page = seen.get(a.asin);
    const price = page?.price ?? a.price;
    return {
      asin: a.asin, title: plain(a.title), sales: a.sales, basis: a.basis, group: a.group, price: price != null && price > 0 ? price : null,
      reviews: a.reviews, age: a.age, image: images.get(a.asin) || null, ...(page?.bought ? { bought: page.bought } : {}),
    };
  };
  const ref = (a: MarketAsin): AppSample => ({ ...sample(a), pt: a.pt, material: a.material });
  return {
    direction: i.direction, niche: i.niche, phoi: i.phoi, decision: i.decision, label: decisionLabel(i),
    reason: i.reason, plan: i.plan, risk: i.risk, gates: i.gates, base: i.base.map(pairOf), record: i.record,
    group: (i.direction === "phoi_moi" || i.direction === "ghep_win" ? i.basedOn[0]?.niche ?? i.niche : i.phoi).trim().toLowerCase(),
    keywords: i.keywordInfo.map((k) => ({ keyword: k.keyword, volume: k.volume, usual: usualVolume(k), competing: k.competing, fetchedAt: k.fetchedAt, close: i.closeKeywords?.includes(k.keyword), basis: usualBasis(k), iq: k.iq ?? null })),
    season: i.season, seasonKeyword: i.seasonKeyword, seasonSpan: seasonSpan(i), launch: i.launch, listings: i.stat.listings, excluded: i.market.exclude?.length ?? 0, strong: i.stat.strong, marketPrice: i.stat.medianStrongPrice, anyPrice: i.stat.medianPrice,
    ownPrice: ownPrice(i),
    samples: i.stat.top.filter((a, n) => n < 10 || a.sales >= STRONG_SALES).map(sample),
    refs: i.refs && { same: i.refs.same.map(ref), other: i.refs.other.map(ref) },
    like: i.like ?? null, targets: i.targetStats, crowd: i.crowd, pageOne: i.pageOne, ...(i.demand ? { demand: i.demand } : {}), ...(i.cost ? { cost: i.cost } : {}), ...(i.phoiPrice ? { phoiPrice: i.phoiPrice } : {}), ...(i.fbmOnly ? { fbmOnly: true as const } : {}),
    edge: i.edge && { ...i.edge, quotes: i.edge.quotes?.map((q) => ({ ...q, title: q.title && plain(q.title) })) },
  };
}

export function appReport(d: ReportData, products: ProductResult[], pairs: PairResult[], images: Map<string, string>, marketDate: string | null, seen: Map<string, PageSeen> = new Map()): AppReport {
  const count = (v: Verdict) => products.filter((p) => p.verdict === v).length;
  return {
    store: d.store, year: d.year, lastMonth: d.lastMonth, generatedAt: d.generatedAt, marketDate, notes: d.notes, openTo: d.openTo ?? null,
    products: {
      total: products.length, win: count("win"), win_weak: count("win_weak"), profit: count("profit"), new: count("new"), lose: count("lose"),
      no_sale: count("no_sale"), past: count("past"),
    },
    phoi: d.phoi, ideas: d.ideas.map((i) => ({ ...ideaOf(i, images, seen), asOf: { sales: d.openTo ?? null, market: marketDate } })), wins: pairs.filter((p) => p.verdict === "win").map(pairOf), about: d.about, rejected: d.rejected, later: d.later ?? [], stopRule: d.stopRule, stock: d.stock ?? null,
  };
}

/** Bảng nhóm từ khoá dài thì chỉ hiện 10 từ đầu, phần còn lại nằm sau nút "Xem đủ". */
export const firstWords = <T>(list: T[]): T[] => (list.length <= 11 ? list : list.slice(0, 10));

/** Mọi từ khoá trong các bảng lượt tìm của báo cáo. */
export function reportKeywords(report: Pick<AppReport, "ideas">): string[] {
  return Array.from(new Set(report.ideas.flatMap((i) => [
    ...i.keywords,
    ...(i.demand ? [...i.demand.item.list, ...i.demand.gift.list, ...i.demand.other] : []),
  ].map((k) => k.keyword))));
}

const CHART_WORDS = 3, CHART_MIN = 500;
/** Từ khoá đáng chụp biểu đồ: mỗi ý tối đa 3 từ chính nhiều người tìm nhất, chỉ lấy từ 500 lượt/tháng trở lên. Dưới mức đó đường biểu đồ gần như chỉ là nhiễu nên không chụp. */
export function chartKeywords(report: Pick<AppReport, "ideas">): string[] {
  return Array.from(new Set(report.ideas.flatMap((i) => i.keywords
    .filter((k) => (k.volume ?? 0) >= CHART_MIN)
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    .slice(0, CHART_WORDS)
    .map((k) => k.keyword))));
}

const NEW_DAYS = 7;
/** Ý của đợt mới nhất: cùng ngày với lần đưa vào gần nhất, và chưa quá một tuần. Có đợt sau thì ý đợt trước hết mới. */
export function freshTips(ideas: AppIdea[], now: number): Set<AppIdea> {
  const at = (i: AppIdea) => (i.tip && i.tipAt ? Date.parse(i.tipAt) : NaN);
  const last = Math.max(...ideas.map(at).filter((t) => !Number.isNaN(t)));
  return new Set(ideas.filter((i) => last - at(i) < 864e5 && now - at(i) < NEW_DAYS * 864e5));
}

export const OLD_DAYS = 28;
/** Danh sách chính chỉ giữ việc cần quyết: ý đã bấm Làm / Bỏ và ý mới để quá 4 tuần chưa ai bấm thì gom riêng.
 * Hàng đang bán luôn ở lại; ý thêm mẫu chỉ rời đi khi đã bấm. */
export function splitIdeas(report: Pick<AppReport, "ideas" | "generatedAt">, choices: IdeaChoice[], now: number): { main: AppIdea[]; decided: AppIdea[]; old: AppIdea[] } {
  const out = { main: [] as AppIdea[], decided: [] as AppIdea[], old: [] as AppIdea[] };
  for (const i of report.ideas) {
    const stale = i.direction !== "them_mau" && now - Date.parse(i.tipAt ?? report.generatedAt) > OLD_DAYS * 864e5;
    out[i.direction === "hien_co" ? "main" : choices.some((c) => samePair(c, i)) ? "decided" : stale ? "old" : "main"].push(i);
  }
  return out;
}

/** Bốn phần của báo cáo, đúng thứ tự người đọc cần: cái đang có → ngách mới cho phôi → phôi mới cho ngách → cứu idea & khám phá mới. */
export function ideaSections(ideas: AppIdea[]): Array<{ key: "store" | "niche" | "phoi" | "cuu"; title: string; ideas: AppIdea[] }> {
  const pick = (...directions: IdeaDirection[]) => ideas.filter((i) => directions.includes(i.direction));
  return [
    { key: "store" as const, title: "Store đang bán", ideas: pick("hien_co", "them_mau").sort((a, b) => (b.base[0]?.profit ?? 0) - (a.base[0]?.profit ?? 0)) },
    { key: "niche" as const, title: "Ngách mới cho phôi của store", ideas: pick("ngach_moi") },
    { key: "phoi" as const, title: "Thêm phôi cho ngách đang win", ideas: pick("phoi_moi", "ghep_win") },
    { key: "cuu" as const, title: "Cứu idea & Phôi mới ngách mới", ideas: pick("cuu_idea", "kham_pha") },
  ].filter((s) => s.ideas.length);
}
