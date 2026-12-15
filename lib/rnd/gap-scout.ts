// Tìm "cặp trống" phôi × design từ dữ liệu thị trường (nghiên cứu ngách + New Release) — cách team vẫn làm tay:
// lấy phôi bán tốt + design (ngách) bán tốt → ghép thành sản phẩm mới. Phần này là hàm thuần (không DB / mạng):
//   Tầng 1 findGaps: ngách bán tốt × phôi bán tốt mà trên thị trường mới ≤ N ASIN.
//   Tầng 3 scoreCandidate: chấm điểm + gắn nhãn từ số H10 (search volume, Xray) + mùa vụ.
// Tầng 2 (tra H10) và tầng 4 (AI viết gợi ý) ở gap-scout-run.ts. Chạy: scripts/rnd-gap-scout.ts.
import { salesBasis } from "../niche-research/sales-basis";
import { normalizeNiche, parseBoughtPastMonth, type NicheResearchRow } from "../niche-research/types";

export interface ScoutAsin {
  asin: string;
  parentAsin: string | null;
  title: string;
  image: string;
  /** Khoá ngách đã chuẩn hoá (nicheKey) — dùng để gộp. */
  niche: string;
  /** Tên ngách như AI phân loại (để hiển thị). */
  nicheLabel: string;
  productType: string;
  material: string;
  form: string;
  designType: string;
  /** Sales/tháng. childLevel = số riêng ASIN (không phải số cả nhóm biến thể). */
  sales: number;
  childLevel: boolean;
  /** Nguồn số bán (scoutSales): xray / asin (SellerSprite 1 biến thể) / floor (nhãn "bought", tối thiểu) / rough (số nhóm ÷ biến thể). */
  salesBasis?: "xray" | "asin" | "floor" | "rough";
  reviews: number | null;
  price: number | null;
  ageDays: number | null;
}

/**
 * Số bán/tháng của RIÊNG một ASIN, cùng quy tắc với bảng ASIN của Nghiên cứu ngách (lib/niche-research/sales-basis.ts):
 * 1. Xray số con (bảng niche_asin_child_sales hoặc đã ghi vào lượt quét) — chính xác nhất.
 * 2. SellerSprite khi ASIN chỉ 1 biến thể (số nhóm = số ASIN).
 * 3. Nhãn Amazon "X+ bought in past month" — số tối thiểu (làm tròn xuống).
 * 4. Chỉ có số cả nhóm biến thể → ước thô = số nhóm ÷ số biến thể (SellerSprite gộp nhóm, có ngách bị thổi ~14 lần).
 */
export function scoutSales(input: {
  monthlySales: number | null;
  salesSource: string | null;
  salesLevel: string | null;
  variations: number | null;
  boughtText: string | null;
  /** Số con Xray mới nhất từ hàng chờ tra số con (nếu có). */
  childSales: number | null;
}): { sales: number; basis: NonNullable<ScoutAsin["salesBasis"]> } | null {
  if (input.childSales != null) return { sales: input.childSales, basis: "xray" };
  const metrics = {
    monthlySales: input.monthlySales,
    salesSource: input.salesSource ?? undefined,
    salesLevel: input.salesLevel ?? undefined,
    variations: input.variations,
  } as NicheResearchRow["metrics"];
  const basis = salesBasis({ metrics });
  if (basis === "asin") {
    return { sales: input.monthlySales ?? 0, basis: input.salesSource === "asin_child" || input.salesSource === "helium10" ? "xray" : "asin" };
  }
  if (basis === "floor") return { sales: input.monthlySales ?? 0, basis: "floor" };
  const bought = parseBoughtPastMonth(input.boughtText ?? "");
  if (bought != null) return { sales: bought, basis: "floor" };
  if (input.monthlySales != null && input.monthlySales > 0) {
    return { sales: Math.round(input.monthlySales / Math.max(1, input.variations ?? 1)), basis: "rough" };
  }
  return null;
}

/** Ngách cùng nghĩa khác tên (AI phân loại ghi không thống nhất). */
const NICHE_ALIASES: Record<string, string> = {
  "usa 250th anniversary": "america 250th anniversary",
  "america 250": "america 250th anniversary",
  "usa 250": "america 250th anniversary",
};
const SKIP_NICHES = new Set(["generic", "unknown", "other", "none", "christmas"]);
/** Ngách là bộ kit tự làm (khách tự tô/vẽ/ráp) — không phải design để in. */
const KIT_NICHE = /\b(diy|craft|crafting|painting kit|paint kit|kit|coloring)\b/;

/** Chuẩn hoá ngách để gộp: normalizeNiche + bỏ số nhiều ở từ cuối + alias. */
export function nicheKey(raw: string): string {
  let key = normalizeNiche(raw || "");
  key = key.replace(/(\w{3,}?)s$/, (word, stem: string) => (/(ss|us|is|mas|ics)$/.test(word) ? word : stem));
  return NICHE_ALIASES[key] ?? key;
}

const MATERIAL_VI: Record<string, string> = {
  acrylic: "acrylic", wooden: "gỗ", ceramic: "ceramic", porcelain: "sứ", glass: "kính", metal: "kim loại",
  resin: "resin", fabric: "vải",
};
const FORM_VI: Record<string, string> = { flat_2d: "phẳng", layered_2d: "nhiều lớp", "3d": "3D" };

export const phoiKey = (a: Pick<ScoutAsin, "productType" | "material" | "form">) => `${a.productType}|${a.material}|${a.form}`;

export function phoiLabel(key: string): string {
  const [productType, material, form] = key.split("|");
  return [productType, MATERIAL_VI[material] ?? material, FORM_VI[form] ?? ""].filter(Boolean).join(" ");
}

/** Phôi xác định được: biết loại sản phẩm + chất liệu. */
export const hasPhoi = (a: ScoutAsin) =>
  Boolean(a.productType) && Boolean(MATERIAL_VI[a.material]) && !SKIP_NICHES.has(a.niche) && a.niche.length > 1 &&
  !KIT_NICHE.test(a.niche) && !/\bkit\b/.test(a.productType);

export interface PhoiStat { key: string; label: string; sales: number; asins: number }

export interface GapCandidate {
  niche: string;
  nicheLabel: string;
  phoi: string;
  phoiLabel: string;
  productType: string;
  material: string;
  /** Tổng sales/tháng của ngách trên mọi phôi (listing ≤ 1 năm); nicheFreshSales giữ để tương thích lượt cũ. */
  nicheSales: number;
  nicheFreshSales: number;
  nicheAsins: number;
  /** Phôi ngách đã bán tốt (≥ provenPhoiMinSales), nhiều nhất trước. */
  provenPhoi: PhoiStat[];
  /** Tỷ lệ kiểu design của ngách theo sales (art / quote / text). */
  designMix: Record<string, number>;
  /** Trên phôi đích: số ASIN của ngách này (mọi tuổi listing) và sales của chúng. */
  cellAsins: number;
  cellSales: number;
  /** Sales kỳ vọng nếu ngách bán trên phôi đích như mức chung của phôi đó. */
  expectedSales: number;
  /** Trung vị sales/tháng của một mẫu ngách (listing ≤ 1 năm) — mức một mẫu mới thường đạt. */
  nicheMedianSales?: number;
  /** Phôi đích trên cả thị trường (mọi ngách): số ASIN + tổng sales/tháng. Lượt cũ không có. */
  phoiAsins?: number;
  phoiSales?: number;
  /** ASIN bán chạy nhất của ngách (ảnh mẫu design) và của phôi đích (ảnh mẫu phôi). */
  nicheTop: ScoutAsin[];
  phoiTop: ScoutAsin[];
}

export interface GapOptions {
  /** Phôi phải có ít nhất chừng này ASIN trên thị trường mới tính là "phôi bán tốt". */
  minPhoiAsins: number;
  minNicheSales: number;
  /** Ngách phải có ít nhất chừng này mẫu (sau bỏ trùng biến thể) — để "mẫu mới thường bán" (trung vị) đáng tin. */
  minNicheAsins: number;
  /** Ngách phải bán tốt trên ít nhất chừng này phôi (tránh ngách chỉ hợp một chất liệu, vd đồ kính). */
  minProvenPhoi: number;
  provenPhoiMinSales: number;
  /** Phôi đích có ≤ chừng này ASIN của ngách thì coi là còn trống. */
  maxCellAsins: number;
  maxPerNiche: number;
  limit: number;
  /** Chỉ xét listing lên kệ ≤ chừng này ngày (design / phôi / trung vị đều tính trên listing mới). */
  maxAgeDays: number;
}

/**
 * Ngưỡng (chỉnh 15/12/2026 trên 24k ASIN; server ~83k). Mọi số tính trên listing ≤ 1 năm (maxAgeDays):
 * - Ngách ≥ 2.000 đơn/tháng (số riêng ASIN, scoutSales) và ≥ 5 mẫu: 5.000 chỉ giữ ~7% ngách, bỏ sót ngách vừa.
 * - Phôi ≥ 50 mẫu: để phôi ngoài ornament (sign, suncatcher, mug…) đủ điều kiện khi quét thêm.
 * - "Đã bán tốt trên một phôi" = ≥ 300 đơn/tháng trên phôi đó, cần ≥ 2 phôi (design chuyển được chất liệu).
 */
export const DEFAULT_GAP_OPTIONS: GapOptions = {
  minPhoiAsins: 50,
  minNicheSales: 2000,
  minNicheAsins: 5,
  minProvenPhoi: 2,
  provenPhoiMinSales: 300,
  maxCellAsins: 2,
  maxPerNiche: 2,
  limit: 400,
  maxAgeDays: 365,
};

/** Tiềm năng một mẫu mới (để chọn cặp đi kiểm chứng, cùng thước đo với xếp hạng cuối): trung vị ÷ (1 + số mẫu đã có). */
const perListingPotential = (g: GapCandidate) => (g.nicheMedianSales ?? 0) / (1 + g.cellAsins);

/**
 * Bỏ trùng biến thể: số SellerSprite là số CẢ NHÓM biến thể → các ASIN con cùng cha chỉ giữ một (số lớn nhất).
 * ASIN đã có số riêng (childLevel) giữ nguyên.
 */
export function dedupeVariations(asins: ScoutAsin[]): ScoutAsin[] {
  const byKey = new Map<string, ScoutAsin>();
  for (const a of asins) {
    const key = a.childLevel ? a.asin : `p:${a.parentAsin || a.asin}`;
    const prev = byKey.get(key);
    if (!prev || a.sales > prev.sales) byKey.set(key, a);
  }
  return Array.from(byKey.values());
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Tầng 1: ngách bán tốt × phôi bán tốt, giữ cặp thị trường còn trống. */
export function findGaps(input: ScoutAsin[], options: Partial<GapOptions> = {}): GapCandidate[] {
  const opt = { ...DEFAULT_GAP_OPTIONS, ...options };
  const everything = dedupeVariations(input.filter(hasPhoi));
  // Chỉ listing ≤ 1 năm làm căn cứ (design / phôi đang bán chạy bây giờ). "Còn trống" thì tính cả listing cũ:
  // mẫu cũ đã bán đúng cặp này thì cặp không còn trống.
  const asins = everything.filter((a) => a.ageDays != null && a.ageDays <= opt.maxAgeDays);
  const occupied = new Map<string, { asins: number; sales: number }>();
  for (const a of everything) {
    const key = `${a.niche}|${phoiKey(a)}`;
    const o = occupied.get(key) ?? { asins: 0, sales: 0 };
    o.asins += 1;
    o.sales += a.sales;
    occupied.set(key, o);
  }

  const phoi = new Map<string, PhoiStat & { top: ScoutAsin[] }>();
  type NicheAgg = { label: string; sales: number; fresh: number; asins: ScoutAsin[]; byPhoi: Map<string, PhoiStat>; design: Record<string, number> };
  const niches = new Map<string, NicheAgg>();
  for (const a of asins) {
    const pk = phoiKey(a);
    const p = phoi.get(pk) ?? { key: pk, label: phoiLabel(pk), sales: 0, asins: 0, top: [] };
    p.sales += a.sales;
    p.asins += 1;
    p.top.push(a);
    phoi.set(pk, p);

    const n: NicheAgg = niches.get(a.niche) ?? { label: a.nicheLabel, sales: 0, fresh: 0, asins: [], byPhoi: new Map(), design: {} };
    n.sales += a.sales;
    n.fresh += a.sales;
    n.asins.push(a);
    const cell = n.byPhoi.get(pk) ?? { key: pk, label: p.label, sales: 0, asins: 0 };
    cell.sales += a.sales;
    cell.asins += 1;
    n.byPhoi.set(pk, cell);
    const dt = ["art", "quote", "text"].includes(a.designType) ? a.designType : "khác";
    n.design[dt] = (n.design[dt] ?? 0) + a.sales;
    niches.set(a.niche, n);
  }

  const strongPhoi = Array.from(phoi.values()).filter((p) => p.asins >= opt.minPhoiAsins);
  const strongTotal = strongPhoi.reduce((s, p) => s + p.sales, 0);
  if (!strongTotal) return [];
  for (const p of strongPhoi) p.top.sort((x, y) => y.sales - x.sales);

  const out: GapCandidate[] = [];
  for (const [niche, n] of niches) {
    if (n.sales < opt.minNicheSales || n.asins.length < opt.minNicheAsins) continue;
    const proven = Array.from(n.byPhoi.values())
      .filter((c) => c.sales >= opt.provenPhoiMinSales)
      .sort((x, y) => y.sales - x.sales);
    if (proven.length < opt.minProvenPhoi) continue;
    const designTotal = Object.values(n.design).reduce((s, v) => s + v, 0) || 1;
    const designMix = Object.fromEntries(Object.entries(n.design).map(([k, v]) => [k, Math.round((v / designTotal) * 100) / 100]));
    const nicheTop = [...n.asins].sort((x, y) => y.sales - x.sales).slice(0, 5);
    const nicheMedianSales = median(n.asins.map((a) => a.sales));
    const gaps: GapCandidate[] = [];
    for (const p of strongPhoi) {
      const cell = occupied.get(`${niche}|${p.key}`);
      const cellAsins = cell?.asins ?? 0;
      // Phôi ngách đã bán tốt (dù ít ASIN, kể cả listing cũ) không phải ý tưởng mới
      if (cellAsins > opt.maxCellAsins || proven.some((c) => c.key === p.key) || (cell?.sales ?? 0) >= opt.provenPhoiMinSales) continue;
      const [productType, material] = p.key.split("|");
      gaps.push({
        niche,
        nicheLabel: n.label,
        phoi: p.key,
        phoiLabel: p.label,
        productType,
        material,
        nicheSales: Math.round(n.sales),
        nicheFreshSales: Math.round(n.fresh),
        nicheAsins: n.asins.length,
        provenPhoi: proven.slice(0, 4),
        designMix,
        cellAsins,
        cellSales: Math.round(cell?.sales ?? 0),
        expectedSales: Math.round((n.sales * p.sales) / strongTotal),
        nicheMedianSales: Math.round(nicheMedianSales),
        phoiAsins: p.asins,
        phoiSales: Math.round(p.sales),
        nicheTop,
        phoiTop: p.top.slice(0, 2),
      });
    }
    gaps.sort((x, y) => y.expectedSales - x.expectedSales);
    out.push(...gaps.slice(0, opt.maxPerNiche));
  }
  return out
    .sort((x, y) => perListingPotential(y) - perListingPotential(x) || y.expectedSales - x.expectedSales)
    .slice(0, opt.limit);
}

// ---------- Tầng 2–3: số H10 → điểm + nhãn ----------

export interface KeywordEvidence {
  keyword: string;
  searchVolume: number | null;
  competingProducts: number | null;
  source: string;
}

export interface Seasonality {
  /** Tháng đỉnh 1–12 và tỷ lệ đỉnh / trung bình 12 tháng gần nhất. */
  peakMonth: number;
  peakToMean: number;
  seasonal: boolean;
  months: number;
  /** "niche" = từ keyword của ngách; "baseline" = ngách thiếu số → dùng mùa chung của loại sản phẩm. */
  basis?: "niche" | "baseline";
}

export interface XrayEvidence {
  checked: number;
  /** Tổng sales Xray của top ASIN ngách / tổng số dùng lúc ghép (scoutSales) của chúng. Lượt trước 15/12: / SellerSprite. */
  verifyRatio: number | null;
  xraySales: number | null;
  /** % đổi số bán 14 ngày gần nhất so với 14 ngày trước (gộp top ASIN). */
  momentum: number | null;
}

export interface Evidence {
  nicheKeyword: KeywordEvidence | null;
  comboKeyword: KeywordEvidence | null;
  season: Seasonality | null;
  xray: XrayEvidence | null;
}

/**
 * Làm ngay = bán quanh năm; Chuẩn bị mùa = đỉnh mùa trong ~4 tháng tới; Để dành mùa sau = theo mùa nhưng mùa còn xa
 * (hoặc vừa qua); Theo dõi = ít người tìm / đang giảm.
 */
export type GapLabel = "Làm ngay" | "Chuẩn bị mùa" | "Để dành mùa sau" | "Theo dõi";

export interface ScoredGap extends GapCandidate {
  evidence: Evidence;
  score: number;
  label: GapLabel;
  /** Ước tính thô số đơn/tháng của MỘT mẫu mới: trung vị mẫu ngách (listing ≤ 1 năm) × hệ số Xray. */
  estimate?: number;
  /** Sức chứa của phôi đích cho design này: sales kỳ vọng × hệ số Xray (cả thị trường, không phải của một mẫu). */
  capacity?: number;
  /** Lý do nhãn + hạn, 1 câu. */
  timing: string;
  /** Câu "Vì sao" dựng từ số thật (không để AI viết số). */
  why: string;
}

/** Mùa vụ từ chuỗi search volume theo tháng (12 tháng gần nhất). */
export function seasonalityOf(series: Array<{ month: string; volume: number }>, threshold = 2.5): Seasonality | null {
  const last = [...series].sort((a, b) => (a.month < b.month ? -1 : 1)).slice(-12);
  if (last.length < 6) return null;
  const mean = last.reduce((s, m) => s + m.volume, 0) / last.length;
  if (mean <= 0) return null;
  const peak = last.reduce((best, m) => (m.volume > best.volume ? m : best), last[0]);
  const peakToMean = Math.round((peak.volume / mean) * 10) / 10;
  return { peakMonth: Number(peak.month.slice(5, 7)), peakToMean, seasonal: peakToMean >= threshold, months: last.length };
}

/** % đổi tổng số bán 14 ngày gần nhất so với 14 ngày trước, từ các chuỗi ngày {"YYYY-MM-DD": số}. */
export function momentumOf(histories: Array<Record<string, number> | null | undefined>): number | null {
  const daily = new Map<string, number>();
  for (const h of histories) {
    if (!h || typeof h !== "object") continue;
    for (const [day, v] of Object.entries(h)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && typeof v === "number" && Number.isFinite(v)) daily.set(day, (daily.get(day) ?? 0) + v);
    }
  }
  const days = Array.from(daily.keys()).sort();
  if (days.length < 21) return null;
  const recent = days.slice(-14).reduce((s, d) => s + daily.get(d)!, 0);
  const before = days.slice(-28, -14).reduce((s, d) => s + daily.get(d)!, 0);
  if (before <= 0) return null;
  return Math.round(((recent - before) / before) * 100);
}

const pad = (n: number) => String(n).padStart(2, "0");
const fmtDate = (d: Date) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
const fmtNum = (n: number) => Math.round(n).toLocaleString("en-US");

/** Ngày đầu tháng đỉnh kế tiếp (tháng đỉnh đang diễn ra → năm sau). */
export function nextPeakStart(peakMonth: number, now: Date): Date {
  const y = now.getUTCFullYear();
  const thisYear = new Date(Date.UTC(y, peakMonth - 1, 1));
  const currentMonth = now.getUTCMonth() + 1;
  return peakMonth > currentMonth ? thisYear : new Date(Date.UTC(y + 1, peakMonth - 1, 1));
}

export interface ScoreOptions {
  now: Date;
  /** Lên mẫu trước đỉnh mùa chừng này ngày (FBA 35, FBM 14 — engine.ts). */
  leadDays: number;
  /** Đỉnh mùa còn xa hơn chừng này ngày thì "Theo dõi" thay vì "Chuẩn bị". */
  prepareWindowDays: number;
  /** Search volume keyword ngách dưới mức này → ít người tìm. */
  minSearchVolume: number;
}

export const DEFAULT_SCORE_OPTIONS: Omit<ScoreOptions, "now"> = { leadDays: 35, prepareWindowDays: 120, minSearchVolume: 300 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Tầng 3: điểm = số đơn một mẫu mới (trung vị mẫu ngách × hệ số Xray) × đà × cầu tìm kiếm ÷ (1 + số ASIN đã có trên phôi đích).
 * - Xác minh: số Xray / số lúc ghép của top ASIN ngách (≈ 1 khi đã có số riêng; chỉnh các mẫu còn dùng nhãn bought / ước thô).
 * - Đà 14 ngày chỉ tính cho ngách quanh năm: ngách theo mùa đang lên/xuống theo mùa, không phải theo trend.
 * - Keyword ngách gần như không ai tìm → điểm × 0,3.
 */
export function scoreCandidate(gap: GapCandidate, evidence: Evidence, options: Partial<ScoreOptions> = {}): ScoredGap {
  const opt = { ...DEFAULT_SCORE_OPTIONS, now: new Date(), ...options };
  const verify = evidence.xray?.verifyRatio != null ? clamp(evidence.xray.verifyRatio, 0.1, 1.5) : 1;
  const momentum = evidence.xray?.momentum ?? null;
  const momentumFactor = momentum != null && !evidence.season?.seasonal ? 1 + clamp(momentum / 100, -0.5, 0.5) : 1;
  const svKnown = evidence.nicheKeyword?.searchVolume;
  const demandFactor = svKnown != null && svKnown < opt.minSearchVolume ? 0.3 : 1;
  const estimate = gap.nicheMedianSales != null ? Math.round(gap.nicheMedianSales * verify) : undefined;
  const capacity = Math.round(gap.expectedSales * verify);
  // Xếp theo số đơn MỘT mẫu mới có thể bán (số hiển thị trên thẻ); lượt cũ thiếu trung vị → sức chứa / 20.
  const perListing = estimate ?? capacity / 20;
  const score = Math.round((perListing * momentumFactor * demandFactor) / (1 + gap.cellAsins));

  let label: GapLabel = "Làm ngay";
  let timing = evidence.season ? "Bán quanh năm — làm được ngay" : "Chưa có số mùa vụ — coi như quanh năm, kiểm tra lại";
  const sv = evidence.nicheKeyword?.searchVolume;
  const season = evidence.season;
  if (season?.seasonal) {
    const basisNote = season.basis === "baseline" ? ` (mùa chung của ${gap.productType})` : "";
    const peak = nextPeakStart(season.peakMonth, opt.now);
    const deadline = new Date(peak.getTime() - opt.leadDays * 86_400_000);
    const daysLeft = Math.round((deadline.getTime() - opt.now.getTime()) / 86_400_000);
    if (daysLeft < 0) {
      label = "Để dành mùa sau";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} đã sát — không kịp lên mẫu năm nay`;
    } else if (daysLeft <= opt.prepareWindowDays) {
      label = "Chuẩn bị mùa";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} — lên mẫu trước ${fmtDate(deadline)}`;
    } else {
      label = "Để dành mùa sau";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} — bắt đầu chuẩn bị từ ${fmtDate(new Date(deadline.getTime() - opt.prepareWindowDays * 86_400_000))}, lên mẫu trước ${fmtDate(deadline)}`;
    }
  } else if (momentum != null && momentum <= -30) {
    label = "Theo dõi";
    timing = `Top ASIN ngách đang giảm ${momentum}% trong 14 ngày`;
  }
  if (sv != null && sv < opt.minSearchVolume) {
    label = "Theo dõi";
    timing = `Ít người tìm ("${evidence.nicheKeyword!.keyword}" ${fmtNum(sv)} lượt/tháng)`;
  }

  const parts = [
    `Ngách bán ${fmtNum(gap.nicheSales)}/tháng trên ${gap.provenPhoi.length} phôi (mạnh nhất: ${gap.provenPhoi[0]?.label ?? "?"})`,
    `trên ${gap.phoiLabel} mới ${gap.cellAsins} ASIN`,
  ];
  if (evidence.nicheKeyword?.searchVolume != null) {
    const comp = evidence.nicheKeyword.competingProducts;
    parts.push(`"${evidence.nicheKeyword.keyword}" ${fmtNum(evidence.nicheKeyword.searchVolume)} lượt tìm/tháng${comp != null ? `, ${fmtNum(comp)} SP cạnh tranh` : ""}`);
  }
  if (evidence.comboKeyword?.searchVolume != null) {
    parts.push(`"${evidence.comboKeyword.keyword}" ${fmtNum(evidence.comboKeyword.searchVolume)} lượt tìm`);
  }
  if (evidence.xray?.xraySales != null) {
    const momentumNote = momentum != null ? ` (${momentum >= 0 ? "+" : ""}${momentum}% 14 ngày${season?.seasonal ? ", theo mùa" : ""})` : "";
    parts.push(`Xray top ${evidence.xray.checked} ASIN: ${fmtNum(evidence.xray.xraySales)} bán/tháng${momentumNote}`);
  }
  return { ...gap, evidence, score, estimate, capacity, label, timing, why: parts.join("; ") };
}

export interface ArgumentStep {
  title: string;
  text: string;
  /** ok = có số ủng hộ; warn = có số nhưng yếu; missing = chưa có số. */
  status: "ok" | "warn" | "missing";
}

/**
 * Chuỗi lập luận của một gợi ý (hiển thị trên thẻ / trang chi tiết), dựng từ số thật:
 * ① design bán chạy → ② phôi bán chạy → ③ nhưng chưa ai ghép → ④ có người tìm.
 */
export function argumentSteps(g: ScoredGap, minSearchVolume = DEFAULT_SCORE_OPTIONS.minSearchVolume): ArgumentStep[] {
  const x = g.evidence.xray;
  const others = g.provenPhoi.map((p) => p.label).join(", ");
  const design: ArgumentStep = x?.xraySales != null
    ? { title: "Design bán chạy", text: `Top ${x.checked} mẫu "${g.nicheLabel}" ra trong 1 năm bán ${fmtNum(x.xraySales)} đơn/tháng (Helium 10 Xray). Đã bán tốt trên ${g.provenPhoi.length} phôi: ${others}`, status: "ok" }
    : { title: "Design bán chạy", text: `${fmtNum(g.nicheAsins)} mẫu "${g.nicheLabel}" ra trong 1 năm bán ${fmtNum(g.nicheSales)} đơn/tháng (chưa kiểm Xray). Đã bán tốt trên: ${others}`, status: "warn" };
  const phoi: ArgumentStep = g.phoiAsins != null && g.phoiSales != null
    ? { title: "Phôi bán chạy", text: `${g.phoiLabel}: ${fmtNum(g.phoiAsins)} mẫu ra trong 1 năm, tổng ${fmtNum(g.phoiSales)} đơn/tháng (mọi chủ đề)`, status: "ok" }
    : { title: "Phôi bán chạy", text: `${g.phoiLabel} là một trong các phôi bán nhiều nhất`, status: "ok" };

  // "Còn trống" chỉ chắc trong dữ liệu đã quét (mẫu bán chạy). Số sản phẩm thật trên Amazon lấy từ keyword cặp ghép.
  const inScan = g.cellAsins === 0
    ? `Trong dữ liệu đã quét chưa có mẫu "${g.nicheLabel}" nào là ${g.phoiLabel} (kể cả listing cũ)`
    : `Trong dữ liệu đã quét chỉ ${g.cellAsins} mẫu "${g.nicheLabel}" là ${g.phoiLabel}, bán ${fmtNum(g.cellSales)} đơn/tháng`;
  const combo = g.evidence.comboKeyword;
  const comp = combo?.competingProducts ?? null;
  const gap: ArgumentStep = comp == null
    ? { title: "Còn trống", text: combo ? `${inScan}. Helium 10 chưa có số sản phẩm cho "${combo.keyword}".` : `${inScan}. Chưa kiểm được số sản phẩm trên Amazon.`, status: "ok" }
    : comp >= CROWDED_COMBO
      ? { title: "Còn trống?", text: `${inScan}, nhưng Amazon đã có ${fmtNum(comp)} sản phẩm cho "${combo!.keyword}" — nhiều người làm mà chưa ai bán chạy, cần design khác biệt.`, status: "warn" }
      : { title: "Còn trống", text: `${inScan}. Amazon mới có ${fmtNum(comp)} sản phẩm cho "${combo!.keyword}".`, status: "ok" };

  // Nhu cầu = khách tìm theo CHỦ ĐỀ ("gingerbread man ornament"); mẫu mọi chất liệu cùng hiện trong kết quả đó.
  // Keyword có chất liệu hầu như không ai gõ → không có số không có nghĩa là không có cầu; có số thì là điểm cộng.
  const kw = g.evidence.nicheKeyword;
  const material = MATERIAL_VI[g.material] ?? g.material;
  const comboNote = combo?.searchVolume ? ` Riêng "${combo.keyword}" có ${fmtNum(combo.searchVolume)} lượt.` : "";
  const search: ArgumentStep = kw?.searchVolume != null
    ? {
        title: "Có người tìm",
        text: kw.searchVolume >= minSearchVolume
          ? `Khách tìm "${kw.keyword}" ${fmtNum(kw.searchVolume)} lượt/tháng — mẫu ${material} sẽ hiện trong kết quả tìm này.${comboNote}`
          : `"${kw.keyword}" chỉ ${fmtNum(kw.searchVolume)} lượt tìm/tháng — ít khách tìm chủ đề này.${comboNote}`,
        status: kw.searchVolume >= minSearchVolume ? "ok" : "warn",
      }
    : combo?.searchVolume
      ? { title: "Có người tìm", text: `"${combo.keyword}" ${fmtNum(combo.searchVolume)} lượt tìm/tháng`, status: combo.searchVolume >= minSearchVolume ? "ok" : "warn" }
      : { title: "Có người tìm", text: "Chưa có số lượt tìm từ Helium 10", status: "missing" };
  return [design, phoi, gap, search];
}

/** Keyword cặp ghép có từ chừng này sản phẩm trên Amazon trở lên → không còn trống thật. */
export const CROWDED_COMBO = 1000;

const MATERIAL_WORDS: Record<string, string[]> = {
  wooden: ["wood", "wooden"], acrylic: ["acrylic"], glass: ["glass"], ceramic: ["ceramic", "porcelain"],
  porcelain: ["porcelain", "ceramic"], metal: ["metal"], resin: ["resin"], fabric: ["fabric"],
};
const singular = (w: string) => (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);

/**
 * Keyword của cặp ghép trong danh sách H10 (Magnet): có đủ từ của ngách + loại sản phẩm + một từ chất liệu
 * (vd "custom photo wooden ornament", "wood custom photo ornaments"). Nhiều keyword khớp → lấy lượt tìm cao nhất.
 */
export function pickComboKeyword(
  found: KeywordEvidence[],
  gap: Pick<GapCandidate, "nicheLabel" | "productType" | "material">,
): KeywordEvidence | null {
  const need = normalizeNiche(gap.nicheLabel).split(/\s+/).filter(Boolean).map(singular);
  const product = singular(gap.productType.toLowerCase());
  const materials = MATERIAL_WORDS[gap.material] ?? [gap.material];
  let best: KeywordEvidence | null = null;
  for (const k of found) {
    const words = new Set(k.keyword.toLowerCase().split(/\s+/).map(singular));
    if (!words.has(product) || !need.every((w) => words.has(w)) || !materials.some((m) => words.has(m))) continue;
    if (!best || (k.searchVolume ?? 0) > (best.searchVolume ?? 0)) best = k;
  }
  return best;
}

/** Keyword để tra H10: "<ngách> <loại sản phẩm>" và "<ngách> <chất liệu> <loại sản phẩm>". */
export function gapKeywords(gap: Pick<GapCandidate, "nicheLabel" | "productType" | "material">): { niche: string; combo: string } {
  const niche = normalizeNiche(gap.nicheLabel).replace(/\s+/g, " ").trim();
  const materialWord = gap.material === "wooden" ? "wood" : gap.material;
  return { niche: `${niche} ${gap.productType}`, combo: `${niche} ${materialWord} ${gap.productType}` };
}
