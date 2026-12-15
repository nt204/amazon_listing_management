// Tìm ý tưởng phôi × design từ dữ liệu thị trường (nghiên cứu ngách + New Release) — cách team vẫn làm tay:
// lấy phôi bán tốt + design (ngách) bán tốt → ghép thành sản phẩm mới. Phần này là hàm thuần (không DB / mạng):
//   Tầng 1 findIdeas: 3 hướng từ bảng chủ đề × phôi — Chuyển phôi (findGaps, ô còn trống), Đào sâu (findDeepen,
//   ô đang thắng → art mới), Mới nổi (findEmerging, ô có mẫu mới bán nhanh).
//   Tầng 3 scoreCandidate: chấm điểm + gắn nhãn từ số H10 (search volume, Xray) + mùa vụ.
// Tầng 2 (tra H10) và tầng 4 (AI viết gợi ý) ở gap-scout-run.ts. Chạy: scripts/rnd-gap-scout.ts.
import { salesBasis } from "../niche-research/sales-basis";
import { normalizeNiche, parseBoughtPastMonth, type NicheResearchRow } from "../niche-research/types";
import {
  resolveScoutConfig,
  type DeepenConfig,
  type DeepPartial,
  type EmergingConfig,
  type ScoutConfig,
  type TransferConfig,
} from "./gap-config";
import { ipRiskOf } from "./ip-risk";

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
  /** Nhãn "X+ bought in past month" lúc quét (số tối thiểu), kể cả khi số bán lấy từ nguồn khác. */
  boughtFloor?: number | null;
  /** Lúc quét ASIN này (ms) — để biết nhãn bought còn mới không. */
  seenAt?: number | null;
  /** Lúc có số Xray của ASIN (salesBasis = xray), ms. */
  xrayAt?: number | null;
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

/**
 * 3 hướng ý tưởng, cùng từ bảng "chủ đề × phôi":
 * - transfer (Chuyển phôi): chủ đề bán chạy, ô phôi đích còn trống → đưa chủ đề sang phôi này.
 * - deepen (Đào sâu): ô chủ đề × phôi đã có nhiều mẫu bán tốt → làm thêm art khác trên đúng cặp đó.
 * - emerging (Mới nổi): ô có mẫu ra ≤ 90 ngày đã bán nhanh, phần lớn số bán của ô đến từ mẫu mới.
 */
export type GapKind = "transfer" | "deepen" | "emerging";
export const GAP_KIND_VI: Record<GapKind, string> = { transfer: "Chuyển phôi", deepen: "Đào sâu", emerging: "Mới nổi" };
/** proven = có căn cứ (đã bán trên cặp này, hoặc chủ đề bán tốt trên phôi gốc thường bán tốt trên phôi đích); test = thử nghiệm. */
export type GapConfidence = "proven" | "test";

/** Tỷ lệ chuyển phôi: trong các chủ đề bán tốt trên phôi gốc, bao nhiêu chủ đề cũng bán tốt trên phôi đích. */
export interface TransferEvidence { from: string; fromLabel: string; both: number; base: number; rate: number }

export interface GapCandidate {
  /** Lượt trước 16/12/2026 không có → coi là transfer. */
  kind?: GapKind;
  confidence?: GapConfidence;
  transfer?: TransferEvidence | null;
  /** Số đơn/tháng một mẫu mới trên cặp này thường bán (transfer: trung vị mẫu chủ đề; deepen / emerging: trung vị mẫu trên ô). */
  newListingSales?: number;
  /** emerging: số mẫu ≤ 90 ngày bán nhanh trên ô. */
  emergingHits?: number;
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
  /** Mẫu đem tra Xray: các mẫu quanh mức giữa (cùng tập tính số dự kiến), không phải mẫu bán nhiều nhất. */
  xraySample?: ScoutAsin[];
  /** Có lý do thì không đem kiểm chứng / AI: phôi không tương thích, dính bản quyền. */
  blocked?: string;
  /** Các mẫu làm căn cứ số dự kiến (trung vị) — để đối chiếu Xray theo nguồn số bán. Không lưu vào lượt. */
  baseSales?: BaseSale[];
}

export interface BaseSale { asin: string; sales: number; basis?: ScoutAsin["salesBasis"] }
const toBase = (items: ScoutAsin[]): BaseSale[] => items.map((a) => ({ asin: a.asin, sales: a.sales, basis: a.salesBasis }));

/** Bộ ngưỡng mặc định (Cân bằng) — mọi ngưỡng ở lib/rnd/gap-config.ts. */
const DEF = resolveScoutConfig("balanced");

/** Tiềm năng một mẫu mới (để chọn cặp đi kiểm chứng, cùng thước đo với xếp hạng cuối): trung vị ÷ (1 + số mẫu đã có). */
export const perListingPotential = (g: GapCandidate) =>
  g.kind && g.kind !== "transfer" ? (g.newListingSales ?? 0) : (g.nicheMedianSales ?? 0) / (1 + g.cellAsins);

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

/** Đuôi chỉ biến thể của cùng một chủ đề ("gingerbread man", "gingerbread family" → "gingerbread"). */
const VARIANT_SUFFIX = new Set(["man", "woman", "family", "couple", "cookie", "character", "boy", "girl", "kid"]);

/**
 * Gộp tên biến thể vào chủ đề gốc khi chủ đề gốc cũng có trong dữ liệu (AI phân loại ghi lúc "gingerbread",
 * lúc "gingerbread man"). Chỉ gộp đuôi trong VARIANT_SUFFIX để không nhập "dog mom" vào "dog".
 */
export function mergeNicheVariants(asins: ScoutAsin[]): ScoutAsin[] {
  const keys = new Set(asins.map((a) => a.niche));
  const labelOf = new Map<string, string>();
  for (const a of asins) if (!labelOf.has(a.niche)) labelOf.set(a.niche, a.nicheLabel);
  return asins.map((a) => {
    const words = a.niche.split(" ");
    if (words.length < 2 || !VARIANT_SUFFIX.has(words[words.length - 1])) return a;
    const base = words.slice(0, -1).join(" ");
    return keys.has(base) && !SKIP_NICHES.has(base) ? { ...a, niche: base, nicheLabel: labelOf.get(base) ?? base } : a;
  });
}

/** Tối đa n mẫu quanh mức giữa (theo số bán) — mẫu đem tra Xray, cùng tập với số dự kiến (trung vị). */
export function middleSample(items: ScoutAsin[], n = 5): ScoutAsin[] {
  const sorted = [...items].sort((a, b) => a.sales - b.sales);
  const start = Math.max(0, Math.min(sorted.length - n, Math.floor(sorted.length / 2) - Math.floor(n / 2)));
  return sorted.slice(start, start + n);
}

const wordsOf = (niche: string) => niche.split(" ").filter(Boolean);

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

type NicheAgg = {
  label: string;
  sales: number;
  asins: ScoutAsin[];
  byPhoi: Map<string, PhoiStat & { items: ScoutAsin[] }>;
  design: Record<string, number>;
};

/** Gom số liệu dùng chung cho cả 3 hướng: theo phôi, theo chủ đề, theo ô chủ đề × phôi. */
type AggOptions = { maxAgeDays: number | null; provenMinSales: number; minPhoiAsins: number };

function aggregate(input: ScoutAsin[], opt: AggOptions) {
  const everything = dedupeVariations(mergeNicheVariants(input.filter(hasPhoi)));
  // Chỉ listing ≤ 1 năm làm căn cứ (design / phôi đang bán chạy bây giờ). "Còn trống" thì tính cả listing cũ:
  // mẫu cũ đã bán đúng cặp này thì cặp không còn trống.
  const maxAge = opt.maxAgeDays;
  const asins = maxAge == null ? everything : everything.filter((a) => a.ageDays != null && a.ageDays <= maxAge);
  const occupiedBy = new Map<string, Map<string, { asins: number; sales: number }>>();
  for (const a of everything) {
    const cells = occupiedBy.get(a.niche) ?? new Map<string, { asins: number; sales: number }>();
    const o = cells.get(phoiKey(a)) ?? { asins: 0, sales: 0 };
    o.asins += 1;
    o.sales += a.sales;
    cells.set(phoiKey(a), o);
    occupiedBy.set(a.niche, cells);
  }
  const nicheWords = new Map(Array.from(occupiedBy.keys()).map((k) => [k, new Set(wordsOf(k))]));
  /**
   * Ô chủ đề × phôi đã có bao nhiêu mẫu, tính cả chủ đề chứa đủ từ của chủ đề này ("gingerbread house",
   * "steampunk gingerbread man" chiếm chỗ của "gingerbread") — tránh khoảng trống giả do AI đặt tên khác.
   */
  const related = new Map<string, Array<Map<string, { asins: number; sales: number }>>>();
  const occupied = (niche: string, phoi: string) => {
    let family = related.get(niche);
    if (!family) {
      const need = wordsOf(niche);
      family = Array.from(occupiedBy)
        .filter(([k]) => k === niche || need.every((x) => nicheWords.get(k)!.has(x)))
        .map(([, cells]) => cells);
      related.set(niche, family);
    }
    const out = { asins: 0, sales: 0 };
    for (const cells of family) {
      const o = cells.get(phoi);
      if (o) {
        out.asins += o.asins;
        out.sales += o.sales;
      }
    }
    return out;
  };

  const phoi = new Map<string, PhoiStat & { top: ScoutAsin[] }>();
  const niches = new Map<string, NicheAgg>();
  for (const a of asins) {
    const pk = phoiKey(a);
    const p = phoi.get(pk) ?? { key: pk, label: phoiLabel(pk), sales: 0, asins: 0, top: [] };
    p.sales += a.sales;
    p.asins += 1;
    p.top.push(a);
    phoi.set(pk, p);

    const n: NicheAgg = niches.get(a.niche) ?? { label: a.nicheLabel, sales: 0, asins: [], byPhoi: new Map(), design: {} };
    n.sales += a.sales;
    n.asins.push(a);
    const cell = n.byPhoi.get(pk) ?? { key: pk, label: p.label, sales: 0, asins: 0, items: [] };
    cell.sales += a.sales;
    cell.asins += 1;
    cell.items.push(a);
    n.byPhoi.set(pk, cell);
    const dt = ["art", "quote", "text"].includes(a.designType) ? a.designType : "khác";
    n.design[dt] = (n.design[dt] ?? 0) + a.sales;
    niches.set(a.niche, n);
  }
  for (const p of phoi.values()) p.top.sort((x, y) => y.sales - x.sales);
  const strongPhoi = Array.from(phoi.values()).filter((p) => p.asins >= opt.minPhoiAsins);
  const strongTotal = strongPhoi.reduce((s, p) => s + p.sales, 0);
  const provenOf = (n: NicheAgg) =>
    Array.from(n.byPhoi.values())
      .filter((c) => c.sales >= opt.provenMinSales)
      .sort((x, y) => y.sales - x.sales)
      .map(({ key, label, sales, asins }) => ({ key, label, sales, asins }));
  return { asins, occupied, phoi, niches, strongPhoi, strongTotal, provenOf };
}

type Agg = ReturnType<typeof aggregate>;

const isStrongNiche = (n: NicheAgg, opt: { minNicheSales: number; minNicheAsins: number }) =>
  n.sales >= opt.minNicheSales && n.asins.length >= opt.minNicheAsins;

const transferAgg = (input: ScoutAsin[], opt: TransferConfig) =>
  aggregate(input, { maxAgeDays: opt.maxAgeDays, provenMinSales: opt.provenPhoiMinSales, minPhoiAsins: opt.minPhoiAsins });

/** Cận trên khoảng tin cậy 95% (Wilson) của tỷ lệ k/n — nhỏ thì chắc chắn tỷ lệ thật thấp. */
export function wilsonUpper(k: number, n: number, z = 1.96): number {
  if (n <= 0) return 1;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return Math.min(1, (c + r) / d);
}

function designMixOf(n: NicheAgg) {
  const total = Object.values(n.design).reduce((s, v) => s + v, 0) || 1;
  return Object.fromEntries(Object.entries(n.design).map(([k, v]) => [k, Math.round((v / total) * 100) / 100]));
}

/** Phần chung của một ý tưởng (chủ đề + phôi). */
function baseCandidate(agg: Agg, niche: string, n: NicheAgg, phoiKeyValue: string): Omit<GapCandidate, "cellAsins" | "cellSales" | "expectedSales" | "nicheTop"> {
  const p = agg.phoi.get(phoiKeyValue);
  const [productType, material] = phoiKeyValue.split("|");
  return {
    niche,
    nicheLabel: n.label,
    phoi: phoiKeyValue,
    phoiLabel: phoiLabel(phoiKeyValue),
    productType,
    material,
    nicheSales: Math.round(n.sales),
    nicheFreshSales: Math.round(n.sales),
    nicheAsins: n.asins.length,
    provenPhoi: agg.provenOf(n).slice(0, 4),
    designMix: designMixOf(n),
    nicheMedianSales: Math.round(median(n.asins.map((a) => a.sales))),
    phoiAsins: p?.asins,
    phoiSales: p ? Math.round(p.sales) : undefined,
    // Ảnh mẫu phôi: mẫu bán chạy nhất của phôi thuộc chủ đề KHÁC
    phoiTop: (p?.top ?? []).filter((a) => a.niche !== niche).slice(0, 2),
  };
}

/**
 * Ma trận chuyển phôi học từ dữ liệu: với mỗi phôi gốc A, đếm số chủ đề bán tốt trên A (base) và số chủ đề bán tốt
 * trên cả A lẫn B (both). Design hợp chất liệu nào thì thường bán tốt trên những phôi đó cùng nhau.
 */
export function transferMatrix(input: ScoutAsin[], options: Partial<TransferConfig> = {}) {
  return transferMatrixOf(transferAgg(input, { ...DEF.transfer, ...options }));
}

function transferMatrixOf(agg: Agg) {
  const base = new Map<string, number>();
  const both = new Map<string, number>();
  for (const n of agg.niches.values()) {
    const proven = agg.provenOf(n).map((c) => c.key);
    for (const a of proven) {
      base.set(a, (base.get(a) ?? 0) + 1);
      for (const b of proven) if (a !== b) both.set(`${a}>${b}`, (both.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  /** Phôi gốc (trong các phôi chủ đề đã bán tốt) có tỷ lệ chuyển sang phôi đích cao nhất. */
  return (fromKeys: string[], to: string): TransferEvidence | null => {
    let best: TransferEvidence | null = null;
    for (const from of fromKeys) {
      const b = base.get(from) ?? 0;
      if (!b) continue;
      // Không tính chính chủ đề đang xét (đã bán tốt trên phôi gốc, chưa có trên phôi đích)
      const denom = b - 1;
      const hit = both.get(`${from}>${to}`) ?? 0;
      if (denom <= 0) continue;
      const rate = Math.round((hit / denom) * 100) / 100;
      if (!best || rate > best.rate || (rate === best.rate && hit > best.both)) {
        best = { from, fromLabel: phoiLabel(from), both: hit, base: denom, rate };
      }
    }
    return best;
  };
}

/** Chuyển phôi: chủ đề bán tốt × phôi bán tốt, giữ cặp thị trường còn trống. */
export function findGaps(input: ScoutAsin[], options: Partial<TransferConfig> = {}, limit = DEF.limit): GapCandidate[] {
  const opt = { ...DEF.transfer, ...options };
  const agg = transferAgg(input, opt);
  if (!agg.strongTotal) return [];
  const transferOf = transferMatrixOf(agg);

  const out: GapCandidate[] = [];
  for (const [niche, n] of agg.niches) {
    if (!isStrongNiche(n, opt)) continue;
    const proven = agg.provenOf(n);
    if (proven.length < opt.minProvenPhoi) continue;
    const nicheTop = [...n.asins].sort((x, y) => y.sales - x.sales).slice(0, 5);
    const gaps: GapCandidate[] = [];
    for (const p of agg.strongPhoi) {
      const cell = agg.occupied(niche, p.key);
      const cellAsins = cell.asins;
      // Phôi ngách đã bán tốt (dù ít ASIN, kể cả listing cũ) không phải ý tưởng mới
      if (cellAsins > opt.maxCellAsins || proven.some((c) => c.key === p.key) || cell.sales >= opt.provenPhoiMinSales) continue;
      const transfer = transferOf(proven.map((c) => c.key), p.key);
      const base = baseCandidate(agg, niche, n, p.key);
      // Phôi không hợp — chỉ kết luận khi đủ thống kê: nhiều chủ đề trên phôi gốc và cận trên tỷ lệ vẫn thấp
      const incompatible = transfer && transfer.base >= opt.incompatibleMinBase && wilsonUpper(transfer.both, transfer.base) <= opt.incompatibleMaxRate
        ? `Phôi không tương thích: trong ${transfer.base} chủ đề bán tốt trên ${transfer.fromLabel}, chỉ ${transfer.both} chủ đề cũng bán tốt trên ${p.label}`
        : undefined;
      gaps.push({
        ...base,
        kind: "transfer",
        confidence: transfer && transfer.both >= opt.confidentMinBoth && transfer.rate >= opt.confidentMinRate ? "proven" : "test",
        transfer,
        newListingSales: base.nicheMedianSales,
        cellAsins,
        cellSales: Math.round(cell.sales),
        expectedSales: Math.round((n.sales * p.sales) / agg.strongTotal),
        nicheTop,
        phoiTop: p.top.slice(0, 2),
        xraySample: middleSample(n.asins),
        baseSales: toBase(n.asins),
        blocked: incompatible,
      });
    }
    gaps.sort((x, y) => y.expectedSales - x.expectedSales);
    // Cặp không tương thích không chiếm chỗ của cặp còn trống thật; giữ 1 cặp để hiện trong "Bị loại"
    out.push(...gaps.filter((g) => !g.blocked).slice(0, opt.maxPerNiche), ...gaps.filter((g) => g.blocked).slice(0, 1));
  }
  return out
    .sort((x, y) => perListingPotential(y) - perListingPotential(x) || y.expectedSales - x.expectedSales)
    .slice(0, limit);
}

/** Mẫu mới (≤ maxHitAgeDays) bán ≥ minHitSales trên ô; minShare > 0 thì phải chiếm chừng đó số bán của ô. */
function emergingOf(items: ScoutAsin[], opt: EmergingConfig) {
  const hits = items.filter(
    (a) => a.ageDays != null && a.ageDays <= opt.maxHitAgeDays && a.sales >= opt.minHitSales && a.salesBasis !== "rough",
  );
  if (!hits.length) return null;
  const total = items.reduce((s, a) => s + a.sales, 0);
  const hitSales = hits.reduce((s, a) => s + a.sales, 0);
  return total > 0 && hitSales / total >= opt.minShare ? hits : null;
}

/**
 * Đào sâu (RULE 08 "đào sâu điểm thắng trước"): ô chủ đề × phôi đã có ≥ minCellAsins mẫu, tổng ≥ minCellSales
 * → làm thêm art khác trên đúng cặp đó. Mặc định không giới hạn tuổi listing (mẫu cũ vẫn bán = design còn sống).
 * Số một mẫu mới = trung vị mẫu trên ô (đã phản ánh mức cạnh tranh của ô).
 */
export function findDeepen(input: ScoutAsin[], options: Partial<DeepenConfig> = {}, limit = DEF.limit): GapCandidate[] {
  const opt = { ...DEF.deepen, ...options };
  const agg = aggregate(input, { maxAgeDays: opt.maxAgeDays, provenMinSales: opt.minCellSales, minPhoiAsins: 0 });
  const out: GapCandidate[] = [];
  for (const [niche, n] of agg.niches) {
    if (!isStrongNiche(n, opt)) continue;
    const cells: GapCandidate[] = [];
    for (const cell of n.byPhoi.values()) {
      if (cell.asins < opt.minCellAsins || cell.sales < opt.minCellSales) continue;
      if (cell.items.filter((a) => a.sales >= opt.strongSales).length < opt.minStrongAsins) continue;
      const base = baseCandidate(agg, niche, n, cell.key);
      cells.push({
        ...base,
        kind: "deepen",
        confidence: "proven",
        transfer: null,
        newListingSales: Math.round(median(cell.items.map((a) => a.sales))),
        cellAsins: cell.asins,
        cellSales: Math.round(cell.sales),
        expectedSales: Math.round(cell.sales),
        nicheTop: [...cell.items].sort((x, y) => y.sales - x.sales).slice(0, 5),
        xraySample: middleSample(cell.items),
        baseSales: toBase(cell.items),
      });
    }
    cells.sort((x, y) => (y.newListingSales ?? 0) - (x.newListingSales ?? 0));
    out.push(...cells.slice(0, opt.maxPerNiche));
  }
  return out.sort((x, y) => perListingPotential(y) - perListingPotential(x)).slice(0, limit);
}

/**
 * Mới nổi: ô chủ đề × phôi có mẫu mới ra đã bán nhanh. Không cần chủ đề đã lớn, không bắt buộc mẫu mới chiếm
 * phần lớn số bán (minShare cấu hình) — luồng bắt sớm, luôn là "Thử nghiệm".
 * Số một mẫu mới = trung vị mọi mẫu trên ô (không lấy số của mẫu bán vọt).
 */
export function findEmerging(input: ScoutAsin[], options: Partial<EmergingConfig> = {}, limit = DEF.limit): GapCandidate[] {
  const opt = { ...DEF.emerging, ...options };
  const agg = aggregate(input, { maxAgeDays: null, provenMinSales: DEF.transfer.provenPhoiMinSales, minPhoiAsins: 0 });
  const out: GapCandidate[] = [];
  for (const [niche, n] of agg.niches) {
    const found: GapCandidate[] = [];
    for (const cell of n.byPhoi.values()) {
      const hits = emergingOf(cell.items, opt);
      if (!hits) continue;
      const base = baseCandidate(agg, niche, n, cell.key);
      const byHit = [...hits].sort((x, y) => y.sales - x.sales);
      found.push({
        ...base,
        kind: "emerging",
        confidence: "test",
        transfer: null,
        // Mẫu bán vọt là ngoại lệ; mẫu làm theo thường bán như mức giữa của cả ô
        newListingSales: Math.round(median(cell.items.map((a) => a.sales))),
        emergingHits: hits.length,
        cellAsins: cell.asins,
        cellSales: Math.round(cell.sales),
        expectedSales: Math.round(cell.sales),
        nicheTop: byHit.slice(0, 5),
        // Mẫu bán vọt (xác nhận có bán thật) + mẫu quanh mức giữa của ô
        xraySample: [...byHit.slice(0, 2), ...middleSample(cell.items.filter((a) => !hits.includes(a)), 3)],
        baseSales: toBase(cell.items),
      });
    }
    found.sort((x, y) => (y.newListingSales ?? 0) - (x.newListingSales ?? 0));
    out.push(...found.slice(0, opt.maxPerNiche));
  }
  return out.sort((x, y) => perListingPotential(y) - perListingPotential(x)).slice(0, limit);
}

/**
 * Cả 3 hướng theo bộ ngưỡng, xen kẽ (Chuyển phôi, Đào sâu, Mới nổi, …) để lượt kiểm chứng H10 có đủ hướng.
 * Một cặp chủ đề × phôi chỉ thuộc một hướng: Đào sâu > Mới nổi > Chuyển phôi.
 */
export function findIdeas(input: ScoutAsin[], config: ScoutConfig | DeepPartial<ScoutConfig> = {}): GapCandidate[] {
  const cfg = "transfer" in config && "score" in config && "xray" in config ? (config as ScoutConfig) : resolveScoutConfig("balanced", config);
  const deepen = findDeepen(input, cfg.deepen, cfg.limit);
  const seen = new Set(deepen.map((g) => `${g.niche}|${g.phoi}`));
  const fresh = (list: GapCandidate[]) => list.filter((g) => !seen.has(`${g.niche}|${g.phoi}`) && (seen.add(`${g.niche}|${g.phoi}`), true));
  const emerging = fresh(findEmerging(input, cfg.emerging, cfg.limit));
  const transfer = fresh(findGaps(input, cfg.transfer, cfg.limit));
  const lists = [transfer, deepen, emerging];
  const out: GapCandidate[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  for (const g of out) g.blocked ??= ipRiskOf(g.nicheLabel) ?? undefined;
  return out;
}

/**
 * Chọn cặp đem kiểm chứng H10: chia đều suất cho 3 luồng (luồng thiếu thì nhường suất cho luồng khác),
 * mỗi chủ đề tối đa perNiche cặp. Giữ thứ tự trong từng luồng, trả về xen kẽ các luồng.
 */
export function pickForVerify(gaps: GapCandidate[], total: number, perNiche: number): GapCandidate[] {
  const kinds = ["transfer", "deepen", "emerging"] as const;
  const queues = kinds.map((k) => gaps.filter((g) => (g.kind ?? "transfer") === k));
  const perNicheCount = new Map<string, number>();
  const picked: GapCandidate[][] = kinds.map(() => []);
  const take = (i: number) => {
    const q = queues[i];
    while (q.length) {
      const g = q.shift()!;
      const n = perNicheCount.get(g.niche) ?? 0;
      if (n >= perNiche) continue;
      perNicheCount.set(g.niche, n + 1);
      picked[i].push(g);
      return true;
    }
    return false;
  };
  let count = 0;
  const quota = Math.floor(total / kinds.length);
  for (let round = 0; round < quota; round++) for (let i = 0; i < kinds.length; i++) if (take(i)) count++;
  // Suất còn lại (chia lẻ / luồng thiếu): lần lượt các luồng còn ý tưởng
  while (count < total && queues.some((q) => q.length)) {
    let progressed = false;
    for (let i = 0; i < kinds.length && count < total; i++) {
      if (take(i)) {
        count++;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  const out: GapCandidate[] = [];
  for (let r = 0; picked.some((l) => r < l.length); r++) for (const l of picked) if (r < l.length) out.push(l[r]);
  return out;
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
  /**
   * Từ 16/12/2026: trung vị (Xray ÷ số lúc ghép) từng ASIN trong xraySample (mẫu quanh mức giữa).
   * Lượt cũ: tổng Xray / tổng số lúc ghép của top ASIN ngách.
   */
  verifyRatio: number | null;
  xraySales: number | null;
  /** % đổi số bán 14 ngày gần nhất so với 14 ngày trước (gộp top ASIN). */
  momentum: number | null;
  /** Từng mẫu đã đối chiếu: số lúc ghép (scout) vs số Xray, theo nguồn số bán. Lượt trước 16/12 không có. */
  pairs?: XrayPair[];
  /** Bao nhiêu mẫu đối chiếu bằng nhãn bought (còn lại là Xray). */
  bought?: number;
}

/** source: "xray" = số H10 Xray; "bought" = nhãn Amazon "X+ bought in past month" (số lúc ghép kẹp vào khoảng nhãn). */
export interface XrayPair { asin: string; scout: number; xray: number; basis?: ScoutAsin["salesBasis"]; source?: "xray" | "bought" }

/** Mức nhãn bought kế tiếp của Amazon (50+, 100+…900+, 1K+…9K+, 10K+…): số thật nằm trong [floor, upper). */
export function boughtUpper(floor: number): number {
  const step = floor < 100 ? 50 : floor < 1000 ? 100 : floor < 10000 ? 1000 : 10000;
  return floor + step;
}

/**
 * Đối chiếu bằng số ĐÃ CÓ, không tốn lượt H10: mỗi ASIN của ý tưởng lấy số Xray (bộ nhớ Xray hoặc số con đã tra,
 * trong freshDays) — không có thì nhãn bought lúc quét (trong freshDays): số lúc ghép kẹp vào khoảng của nhãn.
 * Lấy tối đa maxPairs mẫu: Xray trước, rồi bought; mẫu gần mức giữa trước.
 */
export function storedEvidence(
  items: ScoutAsin[],
  xray: Map<string, { sales: number | null; childHistory?: unknown }>,
  options: { now: number; freshDays: number; maxPairs: number },
): XrayEvidence | null {
  const fresh = (t: number | null | undefined) => t != null && options.now - t <= options.freshDays * 86_400_000;
  const mid = median(items.map((a) => a.sales));
  const found: Array<XrayPair & { dist: number; history?: unknown }> = [];
  for (const a of items) {
    const dist = Math.abs(Math.log((a.sales + 1) / (mid + 1)));
    const base = { asin: a.asin, scout: a.sales, basis: a.salesBasis, dist };
    const x = xray.get(a.asin);
    if (x?.sales != null) found.push({ ...base, xray: x.sales, source: "xray", history: x.childHistory });
    else if (a.salesBasis === "xray" && fresh(a.xrayAt)) found.push({ ...base, xray: a.sales, source: "xray" });
    else if (a.boughtFloor && fresh(a.seenAt)) {
      const upper = boughtUpper(a.boughtFloor) - 1;
      found.push({ ...base, xray: Math.min(upper, Math.max(a.boughtFloor, a.sales)), source: "bought" });
    }
  }
  if (!found.length) return null;
  found.sort((p, q) => (p.source === q.source ? p.dist - q.dist : p.source === "xray" ? -1 : 1));
  const picked = found.slice(0, options.maxPairs);
  const ratios = picked.filter((p) => p.scout > 0).map((p) => p.xray / p.scout);
  return {
    checked: picked.length,
    bought: picked.filter((p) => p.source === "bought").length,
    pairs: picked.map(({ asin, scout, xray: v, basis, source }) => ({ asin, scout, xray: v, basis, source })),
    xraySales: Math.round(picked.reduce((t, p) => t + p.xray, 0)),
    verifyRatio: ratios.length ? Math.round(median(ratios) * 100) / 100 : null,
    momentum: momentumOf(picked.map((p) => p.history as Record<string, number> | null)),
  };
}

/**
 * Đối chiếu Xray đúng theo dữ liệu: mẫu đã tra Xray dùng số Xray; mẫu chưa tra nhân tỷ lệ (Xray ÷ số lúc ghép,
 * trung vị) của CÙNG nguồn số bán (nhãn bought thường thấp hơn thật, số ước thô thường cao hơn) — nguồn chưa có mẫu
 * đối chiếu thì giữ số thô. Số dự kiến = trung vị sau đối chiếu, không giới hạn hệ số.
 */
export function xrayCorrected(base: BaseSale[], pairs: XrayPair[]) {
  const byAsin = new Map(pairs.map((p) => [p.asin, p.xray]));
  const groups = new Map<string, number[]>();
  for (const p of pairs) {
    if (p.scout <= 0) continue;
    const k = p.basis ?? "asin";
    groups.set(k, [...(groups.get(k) ?? []), p.xray / p.scout]);
  }
  const ratioByBasis: Record<string, number> = {};
  for (const [k, list] of groups) ratioByBasis[k] = Math.round(median(list) * 100) / 100;
  let covered = 0;
  const values = base.map((b) => {
    const x = byAsin.get(b.asin);
    if (x != null) return covered++, x;
    const r = ratioByBasis[b.basis ?? "asin"];
    if (r != null) return covered++, b.sales * r;
    return b.sales;
  });
  return { median: median(values), ratioByBasis, coverage: base.length ? covered / base.length : 0 };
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
  /** Ước tính thô số đơn/tháng của MỘT mẫu mới: số một mẫu mới thường bán (newListingSales) × hệ số Xray. */
  estimate?: number;
  /** Hệ số Xray đã áp dụng (verifyRatio sau khi giới hạn 0,1–1,5). Không có = chưa kiểm Xray (số dự kiến là số thô). */
  verifyApplied?: number;
  /** Phần chưa kiểm chứng được ("Xray", "lượt tìm", "mùa vụ") — rỗng = đủ bằng chứng. */
  unverified?: string[];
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
  /** Bộ ngưỡng (lib/rnd/gap-config.ts); mặc định Cân bằng. Công thức điểm riêng theo luồng: config.score[kind]. */
  config: ScoutConfig;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Tầng 3, công thức riêng theo luồng (config.score[kind]):
 *   điểm = số dự kiến một mẫu × cầu tìm kiếm × đà 14 ngày [÷ (1 + số mẫu đã có) nếu crowdPenalty]
 * - Số dự kiến = trung vị các mẫu căn cứ sau đối chiếu Xray (xrayCorrected); chưa đủ mẫu Xray → số thô, ghi "chưa kiểm".
 * - Cầu tìm kiếm thấp chỉ nhân lowSearchFactor (không loại, không hạ nhãn).
 * - Đà chỉ tính cho chủ đề quanh năm (chủ đề theo mùa lên/xuống theo mùa), nhân momentumWeight.
 */
export function scoreCandidate(gap: GapCandidate, evidence: Evidence, options: Partial<ScoreOptions> = {}): ScoredGap {
  const now = options.now ?? new Date();
  const cfg = options.config ?? DEF;
  const kind = gap.kind ?? "transfer";
  const flow = cfg.score[kind];
  const x = evidence.xray;
  const xrayOk = x != null && x.checked >= cfg.xray.minChecked && (x.pairs?.length || x.verifyRatio != null);
  const rawBase = gap.newListingSales ?? gap.nicheMedianSales;
  let estimate = rawBase != null ? Math.round(rawBase) : undefined;
  let verify: number | null = null;
  if (xrayOk && x?.pairs?.length && gap.baseSales?.length) {
    const corrected = xrayCorrected(gap.baseSales, x.pairs);
    estimate = Math.round(corrected.median);
    verify = rawBase ? Math.round((corrected.median / rawBase) * 100) / 100 : null;
  } else if (xrayOk && x?.verifyRatio != null && rawBase != null) {
    // Lượt cũ (không có từng cặp): nhân hệ số chung
    verify = x.verifyRatio;
    estimate = Math.round(rawBase * verify);
  }
  const unverified = [
    verify == null ? "Xray" : null,
    evidence.nicheKeyword?.searchVolume == null ? "lượt tìm" : null,
    evidence.season == null ? "mùa vụ" : null,
  ].filter((v): v is string => v != null);
  const momentum = x?.momentum ?? null;
  const momentumFactor = momentum != null && !evidence.season?.seasonal ? 1 + clamp(momentum / 100, -0.5, 0.5) * flow.momentumWeight : 1;
  const svKnown = evidence.nicheKeyword?.searchVolume;
  const demandFactor = svKnown != null && svKnown < flow.minSearchVolume ? flow.lowSearchFactor : 1;
  const capacity = Math.round(gap.expectedSales * (verify ?? 1));
  const perListing = estimate ?? capacity / 20;
  const crowd = flow.crowdPenalty ? 1 + gap.cellAsins : 1;
  const score = Math.round((perListing * momentumFactor * demandFactor) / crowd);

  let label: GapLabel = "Làm ngay";
  let timing = evidence.season ? "Bán quanh năm — làm được ngay" : "Chưa có số mùa vụ — coi như quanh năm, kiểm tra lại";
  const season = evidence.season;
  if (season?.seasonal) {
    const basisNote = season.basis === "baseline" ? ` (mùa chung của ${gap.productType})` : "";
    const peak = nextPeakStart(season.peakMonth, now);
    const deadline = new Date(peak.getTime() - cfg.season.leadDays * 86_400_000);
    const daysLeft = Math.round((deadline.getTime() - now.getTime()) / 86_400_000);
    if (daysLeft < 0) {
      label = "Để dành mùa sau";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} đã sát — không kịp lên mẫu năm nay`;
    } else if (daysLeft <= cfg.season.prepareWindowDays) {
      label = "Chuẩn bị mùa";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} — lên mẫu trước ${fmtDate(deadline)}`;
    } else {
      label = "Để dành mùa sau";
      timing = `Đỉnh mùa tháng ${season.peakMonth}${basisNote} — bắt đầu chuẩn bị từ ${fmtDate(new Date(deadline.getTime() - cfg.season.prepareWindowDays * 86_400_000))}, lên mẫu trước ${fmtDate(deadline)}`;
    }
  } else if (momentum != null && momentum <= cfg.season.momentumDropPct) {
    label = "Theo dõi";
    timing = `Top ASIN ngách đang giảm ${momentum}% trong 14 ngày`;
  }
  // "Làm ngay" chỉ khi đã kiểm đủ Xray + lượt tìm + mùa vụ
  if (label === "Làm ngay" && unverified.length) {
    label = "Theo dõi";
    timing = `Chưa kiểm ${unverified.join(", ")} — kiểm lại trước khi làm`;
  }
  // Chưa có Xray hoặc lượt tìm thì chưa thể "Có căn cứ"
  const confidence = gap.confidence && (unverified.includes("Xray") || unverified.includes("lượt tìm")) ? "test" : gap.confidence;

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
    parts.push(`Xray ${evidence.xray.checked} mẫu mức giữa: ${fmtNum(evidence.xray.xraySales)} bán/tháng${momentumNote}`);
  }
  return { ...gap, confidence, evidence, score, estimate, verifyApplied: verify ?? undefined, unverified, capacity, label, timing, why: parts.join("; ") };
}

export interface ArgumentStep {
  title: string;
  text: string;
  /** ok = có số ủng hộ; warn = có số nhưng yếu; missing = chưa có số. */
  status: "ok" | "warn" | "missing";
}

/**
 * Chuỗi lập luận của một gợi ý (hiển thị trên thẻ / trang chi tiết), dựng từ số thật. 4 bước theo hướng:
 * - Chuyển phôi: design bán chạy → phôi hợp (tỷ lệ chuyển phôi) → còn trống → có người tìm.
 * - Đào sâu: cặp đang thắng → mẫu thường bán → mức cạnh tranh → có người tìm.
 * - Mới nổi: mẫu mới bán nhanh → cặp còn mới → mức cạnh tranh → có người tìm.
 */
export function argumentSteps(g: ScoredGap, minSearchVolume = DEF.score[g.kind ?? "transfer"].minSearchVolume): ArgumentStep[] {
  const kind = g.kind ?? "transfer";
  const search = searchStep(g, minSearchVolume);
  const combo = g.evidence.comboKeyword;
  const comp = combo?.competingProducts ?? null;
  const competition = (inScan: string, title: string): ArgumentStep =>
    comp == null
      ? { title, text: combo ? `${inScan}. Helium 10 chưa có số sản phẩm cho "${combo.keyword}".` : `${inScan}. Chưa kiểm được số sản phẩm trên Amazon.`, status: "ok" }
      : comp >= CROWDED_COMBO
        ? { title: `${title}?`, text: `${inScan}, nhưng Amazon đã có ${fmtNum(comp)} sản phẩm cho "${combo!.keyword}" — cần design khác biệt.`, status: "warn" }
        : { title, text: `${inScan}. Amazon mới có ${fmtNum(comp)} sản phẩm cho "${combo!.keyword}".`, status: "ok" };

  const xr = g.evidence.xray?.verifyRatio;
  const xrayNote = xr != null ? ` Xray: số thật ≈ ${Math.round(xr * 100)}% số lúc ghép.` : " Chưa kiểm Xray.";
  const xrayStatus = (base: ArgumentStep["status"]) => (xr == null || xr < 0.5 ? "warn" : base);
  if (kind === "deepen") {
    const median = g.newListingSales ?? 0;
    return [
      { title: "Cặp đang thắng", text: `${g.cellAsins} mẫu "${g.nicheLabel}" trên ${g.phoiLabel} (ra trong 1 năm) bán tổng ${fmtNum(g.cellSales)} đơn/tháng`, status: "ok" },
      { title: "Mẫu thường bán", text: `Một mẫu trên cặp này thường bán ${fmtNum(median)} đơn/tháng (mức giữa).${xrayNote}`, status: xrayStatus(median >= 30 ? "ok" : "warn") },
      competition(`Đã có ${g.cellAsins} mẫu trong dữ liệu quét — làm art khác, không chép`, "Còn chỗ"),
      search,
    ];
  }
  if (kind === "emerging") {
    const young = g.nicheTop[0];
    return [
      { title: "Mẫu mới bán nhanh", text: `${young ? `${g.emergingHits ?? 1} mẫu ra dưới ${young.ageDays ?? 90} ngày đã bán ${salesWord(young)} đơn/tháng.` : "Mẫu mới bán nhanh."}${xrayNote}`, status: xrayStatus("ok") },
      { title: "Cặp còn mới", text: `Trong dữ liệu quét: ${g.cellAsins} mẫu "${g.nicheLabel}" trên ${g.phoiLabel}, phần lớn số bán đến từ mẫu mới`, status: "ok" },
      competition(`Chưa nhiều người làm trong dữ liệu quét`, "Còn chỗ"),
      search,
    ];
  }

  const x = g.evidence.xray;
  const others = g.provenPhoi.map((p) => p.label).join(", ");
  const design: ArgumentStep = x?.verifyRatio != null
    ? { title: "Design bán chạy", text: `${fmtNum(g.nicheAsins)} mẫu "${g.nicheLabel}" ra trong 1 năm bán ${fmtNum(g.nicheSales)} đơn/tháng, đã bán tốt trên ${g.provenPhoi.length} phôi: ${others}. Xray ${x.checked} mẫu mức giữa: số thật ≈ ${Math.round(x.verifyRatio * 100)}% số lúc ghép.`, status: x.verifyRatio >= 0.5 ? "ok" : "warn" }
    : { title: "Design bán chạy", text: `${fmtNum(g.nicheAsins)} mẫu "${g.nicheLabel}" ra trong 1 năm bán ${fmtNum(g.nicheSales)} đơn/tháng (chưa kiểm Xray). Đã bán tốt trên: ${others}`, status: "warn" };
  const phoiSold = g.phoiAsins != null && g.phoiSales != null
    ? `${g.phoiLabel}: ${fmtNum(g.phoiAsins)} mẫu ra trong 1 năm, tổng ${fmtNum(g.phoiSales)} đơn/tháng (mọi chủ đề).`
    : `${g.phoiLabel} là một trong các phôi bán nhiều nhất.`;
  const t = g.transfer;
  const phoi: ArgumentStep = t
    ? {
        title: "Phôi hợp",
        text: `${phoiSold} Trong ${t.base} chủ đề bán tốt trên ${t.fromLabel}, ${t.both} chủ đề cũng bán tốt trên ${g.phoiLabel} (${Math.round(t.rate * 100)}%).`,
        status: g.confidence === "proven" ? "ok" : "warn",
      }
    : g.kind
      ? { title: "Phôi hợp", text: `${phoiSold} Chưa có chủ đề nào bán tốt trên cả phôi gốc lẫn phôi này — chưa biết design có hợp phôi không.`, status: "warn" }
      : { title: "Phôi bán chạy", text: phoiSold, status: "ok" };

  // "Còn trống" chỉ chắc trong dữ liệu đã quét (mẫu bán chạy). Số sản phẩm thật trên Amazon lấy từ keyword cặp ghép.
  const inScan = g.cellAsins === 0
    ? `Trong dữ liệu đã quét chưa có mẫu "${g.nicheLabel}" nào là ${g.phoiLabel} (kể cả listing cũ)`
    : `Trong dữ liệu đã quét chỉ ${g.cellAsins} mẫu "${g.nicheLabel}" là ${g.phoiLabel}, bán ${fmtNum(g.cellSales)} đơn/tháng`;
  const gap = competition(inScan, "Còn trống");
  if (gap.status === "warn") gap.text = gap.text.replace("— cần design khác biệt", "— nhiều người làm mà chưa ai bán chạy, cần design khác biệt");
  return [design, phoi, gap, search];
}

const salesWord = (a: ScoutAsin) => `${a.salesBasis === "floor" ? "≥" : a.salesBasis === "rough" ? "~" : ""}${fmtNum(a.sales)}`;

/** Nhu cầu = khách tìm theo CHỦ ĐỀ ("gingerbread man ornament"); mẫu mọi chất liệu cùng hiện trong kết quả đó. */
function searchStep(g: ScoredGap, minSearchVolume: number): ArgumentStep {
  // Keyword có chất liệu hầu như không ai gõ → không có số không có nghĩa là không có cầu; có số thì là điểm cộng.
  const kw = g.evidence.nicheKeyword;
  const combo = g.evidence.comboKeyword;
  const material = MATERIAL_VI[g.material] ?? g.material;
  const comboNote = combo?.searchVolume ? ` Riêng "${combo.keyword}" có ${fmtNum(combo.searchVolume)} lượt.` : "";
  if (kw?.searchVolume != null) {
    return {
      title: "Có người tìm",
      text: kw.searchVolume >= minSearchVolume
        ? `Khách tìm "${kw.keyword}" ${fmtNum(kw.searchVolume)} lượt/tháng — mẫu ${material} sẽ hiện trong kết quả tìm này.${comboNote}`
        : `"${kw.keyword}" chỉ ${fmtNum(kw.searchVolume)} lượt tìm/tháng — ít khách tìm chủ đề này.${comboNote}`,
      status: kw.searchVolume >= minSearchVolume ? "ok" : "warn",
    };
  }
  return combo?.searchVolume
    ? { title: "Có người tìm", text: `"${combo.keyword}" ${fmtNum(combo.searchVolume)} lượt tìm/tháng`, status: combo.searchVolume >= minSearchVolume ? "ok" : "warn" }
    : { title: "Có người tìm", text: "Chưa có số lượt tìm từ Helium 10", status: "missing" };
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
