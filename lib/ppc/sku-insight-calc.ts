/**
 * Phép tính thuần (không DB) cho AI cố vấn SKU: tách lãi, thử kịch bản, so với SKU cùng loại,
 * điểm nghẽn, phân nhóm từ khóa. AI chỉ đọc kết quả, không tự tính.
 */

export function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const per = (total: number, units: number) => (units > 0 ? total / units : 0);

// ---------------- Số kế toán của một kỳ ----------------

/** Số kế toán của SKU trong một kỳ, cùng công thức với Lọc SKU / FBM cố định. */
export interface PeriodPnl {
  revenue: number;
  units: number;
  adsSpend: number;
  adsSales: number;
  baseCost: number;
  amazonFee: number;
  /** Tổng "Thuế" trên bảng (gồm cả thuế tính trên ads). */
  tax: number;
  promotion: number;
  returnCost: number;
  returns: number;
  profit: number;
  /** Phần thuế tính trên ads (0.1 = 10% tiền ads). */
  adsTaxRate: number;
  referralPct: number;
}

/** Tiền ads thật sự tốn = spend + thuế trên ads. */
export const adsCost = (p: PeriodPnl) => p.adsSpend * (1 + p.adsTaxRate);
const nonAdsTax = (p: PeriodPnl) => p.tax - p.adsSpend * p.adsTaxRate;
/** Lãi trước ads của cả kỳ. */
export const contributionBeforeAds = (p: PeriodPnl) => p.profit + adsCost(p);

export function unitEconomicsOf(p: PeriodPnl) {
  if (p.units <= 0) return null;
  return {
    price: round(per(p.revenue, p.units)),
    baseCost: round(per(p.baseCost, p.units)),
    amazonFee: round(per(p.amazonFee, p.units)),
    promotion: round(per(p.promotion, p.units)),
    returnCost: round(per(p.returnCost, p.units)),
    taxExAds: round(per(nonAdsTax(p), p.units)),
    profitBeforeAds: round(per(contributionBeforeAds(p), p.units)),
    adsCost: round(per(adsCost(p), p.units)),
    profitAfterAds: round(per(p.profit, p.units)),
  };
}

/** ACOS hòa vốn suy từ số kế toán (cùng cách tính với màn PPC: lãi trước ads ÷ giá), dùng khi màn PPC thiếu chi phí. */
export function accountingBreakEvenAcos(p: PeriodPnl): number | null {
  if (p.units <= 0 || p.revenue <= 0 || p.baseCost <= 0 || p.amazonFee <= 0) return null;
  const value = (contributionBeforeAds(p) / p.revenue) * 100;
  return value > 0 ? round(value, 1) : null;
}

export type BridgeDriver = "volume" | "price" | "baseCost" | "amazonFee" | "promotion" | "returnCost" | "taxExAds" | "ads";

const DRIVER_LABEL: Record<BridgeDriver, string> = {
  volume: "Số lượng bán",
  price: "Giá bán trung bình",
  baseCost: "Giá vốn mỗi cái",
  amazonFee: "Phí Amazon mỗi cái",
  promotion: "Khuyến mãi",
  returnCost: "Trả hàng",
  taxExAds: "Thuế (không gồm ads)",
  ads: "Quảng cáo (gồm thuế ads)",
};

/**
 * Vì sao lãi thay đổi giữa hai kỳ: tổng các dòng = đúng phần lãi tăng / giảm.
 * - volume: bán nhiều / ít hơn, tính theo lãi trước ads mỗi cái của kỳ trước;
 * - giá, giá vốn, phí…: chênh lệch mỗi cái × số bán kỳ này;
 * - ads: chênh lệch tổng tiền ads.
 * Một trong hai kỳ không bán được cái nào thì không có số "mỗi cái" để so → trả null.
 */
export function profitBridge(current: PeriodPnl, previous: PeriodPnl) {
  if (current.units <= 0 || previous.units <= 0) return null;
  const unitDiff = (pick: (p: PeriodPnl) => number) =>
    (per(pick(current), current.units) - per(pick(previous), previous.units)) * current.units;
  const impact: Record<BridgeDriver, number> = {
    volume: (current.units - previous.units) * per(contributionBeforeAds(previous), previous.units),
    price: unitDiff((p) => p.revenue),
    baseCost: -unitDiff((p) => p.baseCost),
    amazonFee: -unitDiff((p) => p.amazonFee),
    promotion: -unitDiff((p) => p.promotion),
    returnCost: -unitDiff((p) => p.returnCost),
    taxExAds: -unitDiff(nonAdsTax),
    ads: adsCost(previous) - adsCost(current),
  };
  return {
    profitChange: round(current.profit - previous.profit),
    drivers: (Object.keys(impact) as BridgeDriver[])
      .map((driver) => ({ driver, label: DRIVER_LABEL[driver], impact: round(impact[driver]) }))
      .filter((d) => Math.abs(d.impact) >= 0.01)
      .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact)),
  };
}

// ---------------- Thử kịch bản ----------------

export interface ScenarioInput {
  /**
   * Tăng / giảm giá bao nhiêu $. Nhận mức chênh chứ không nhận giá mới: giá trên ads, giá niêm yết và giá bình quân
   * kế toán (gồm ship với FBM) khác nhau, đưa giá mới vào sẽ lệch mốc.
   */
  priceChange?: number;
  /** % thay đổi, ví dụ -15 = giảm 15%. */
  cpcChangePct?: number;
  clicksChangePct?: number;
  cvrChangePct?: number;
  organicUnitsChangePct?: number;
  newBaseCost?: number;
}

/** Chỉ nhận số hợp lệ; % giảm tối đa 100, tăng tối đa 300 để AI không thử con số vô nghĩa. */
export function parseScenario(args: Record<string, unknown>): ScenarioInput | { error: string } {
  const input: ScenarioInput = {};
  if (args.priceChange != null) {
    const value = Number(args.priceChange);
    if (!Number.isFinite(value) || Math.abs(value) > 100) return { error: "priceChange phải là số tiền tăng / giảm, từ -100 đến 100." };
    input.priceChange = value;
  }
  if (args.newBaseCost != null) {
    const value = Number(args.newBaseCost);
    if (!Number.isFinite(value) || value <= 0) return { error: "newBaseCost phải lớn hơn 0." };
    input.newBaseCost = value;
  }
  for (const key of ["cpcChangePct", "clicksChangePct", "cvrChangePct", "organicUnitsChangePct"] as const) {
    if (args[key] == null) continue;
    const value = Number(args[key]);
    if (!Number.isFinite(value) || value < -100 || value > 300) return { error: `${key} phải từ -100 đến 300.` };
    input[key] = value;
  }
  return Object.keys(input).length ? input : { error: "Cần ít nhất một thay đổi để thử." };
}

/** Dưới số bán này thì giá / phí trung bình mỗi cái còn dao động mạnh. */
export const MIN_UNITS_FOR_SCENARIO = 10;

const factor = (pct: number | undefined) => Math.max(0, 1 + (pct ?? 0) / 100);

/**
 * Lãi của kỳ nếu đổi giá / CPC / click / CVR, mọi thứ khác giữ nguyên.
 * KHÔNG đoán khách phản ứng thế nào khi đổi giá: muốn tính thì truyền cvrChangePct / organicUnitsChangePct.
 * Thay vào đó trả về breakEvenUnits: số bán tối thiểu để lãi không thấp hơn hiện tại.
 */
export function simulateScenario(p: PeriodPnl, input: ScenarioInput) {
  if (p.units <= 0 || p.revenue <= 0) return null;
  const price = p.revenue / p.units;
  const priceDelta = input.priceChange ?? 0;
  const newPrice = price + priceDelta;
  if (newPrice <= 0) return null;
  // Phần bán từ ads ước theo tỷ trọng doanh thu ads (kế toán không tách số cái theo nguồn).
  const adUnits = p.units * Math.min(1, Math.max(0, p.adsSales / p.revenue));
  const organicUnits = p.units - adUnits;
  const newUnits = adUnits * factor(input.clicksChangePct) * factor(input.cvrChangePct)
    + organicUnits * factor(input.organicUnitsChangePct);
  const newSpend = p.adsSpend * factor(input.clicksChangePct) * factor(input.cpcChangePct);

  const baseCost = input.newBaseCost && input.newBaseCost > 0 ? input.newBaseCost : per(p.baseCost, p.units);
  // Đổi giá kéo theo phí referral, và thuế = 10% phí Amazon + 1% doanh thu.
  const unitBeforeAds = per(contributionBeforeAds(p), p.units)
    + priceDelta * (1 - p.referralPct - 0.1 * p.referralPct - 0.01)
    + (per(p.baseCost, p.units) - baseCost);
  const newAdsCost = newSpend * (1 + p.adsTaxRate);
  const profit = newUnits * unitBeforeAds - newAdsCost;
  const breakEvenUnits = unitBeforeAds > 0 ? (p.profit + newAdsCost) / unitBeforeAds : null;
  return {
    before: {
      price: round(price), units: round(p.units, 0), adsSpend: round(p.adsSpend), profit: round(p.profit),
      profitBeforeAdsPerUnit: round(per(contributionBeforeAds(p), p.units)),
    },
    after: {
      price: round(newPrice), units: round(newUnits, 1), adsSpend: round(newSpend), profit: round(profit),
      profitBeforeAdsPerUnit: round(unitBeforeAds),
    },
    profitChange: round(profit - p.profit),
    /** Bán được từ số này trở lên thì lãi bằng hoặc hơn hiện tại. */
    breakEvenUnits: breakEvenUnits === null ? null : Math.max(0, Math.ceil(round(breakEvenUnits, 6))),
    /** Được phép bán giảm tối đa bao nhiêu % mà lãi không kém đi (âm = phải bán thêm). */
    maxUnitDropPct: breakEvenUnits === null ? null : round((1 - Math.max(0, breakEvenUnits) / p.units) * 100, 1),
    lowData: p.units < MIN_UNITS_FOR_SCENARIO,
  };
}

// ---------------- So với SKU cùng phôi / ngách ----------------

export function median(values: Array<number | null | undefined>): number | null {
  const sorted = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Tên ngách / phôi để so; bỏ giá trị rác từng bị nạp lỗi ("[object Object]"). */
export function groupKey(raw: string | null | undefined): string {
  const key = (raw || "").trim().toLowerCase().replace(/\s+/g, " ");
  return !key || key === "[object object]" || key === "undefined" || key === "null" ? "" : key;
}

export interface FunnelMetrics {
  ctrPct: number | null;
  cvrPct: number | null;
  cpc: number | null;
  price: number | null;
  clicks: number;
}

/** Dưới mức này CTR / CVR chưa có nghĩa để so. */
export const MIN_CLICKS_TO_COMPARE = 30;
export const MIN_PEERS_TO_COMPARE = 3;

export function funnelOf(m: { impressions: number; clicks: number; orders: number; spend: number; price: number | null }): FunnelMetrics {
  return {
    ctrPct: m.impressions > 0 ? round((m.clicks / m.impressions) * 100, 2) : null,
    cvrPct: m.clicks > 0 ? round((m.orders / m.clicks) * 100, 1) : null,
    cpc: m.clicks > 0 ? round(m.spend / m.clicks) : null,
    price: m.price && m.price > 0 ? round(m.price) : null,
    clicks: m.clicks,
  };
}

/** Trung vị của các SKU đủ click; ít hơn 3 SKU thì không kết luận. */
export function peerBenchmark(peers: FunnelMetrics[]) {
  const usable = peers.filter((p) => p.clicks >= MIN_CLICKS_TO_COMPARE);
  if (usable.length < MIN_PEERS_TO_COMPARE) return null;
  const mid = (pick: (p: FunnelMetrics) => number | null, digits: number) => {
    const value = median(usable.map(pick));
    return value === null ? null : round(value, digits);
  };
  return {
    peers: usable.length,
    ctrPct: mid((p) => p.ctrPct, 2),
    cvrPct: mid((p) => p.cvrPct, 1),
    cpc: mid((p) => p.cpc, 2),
    price: mid((p) => p.price, 2),
  };
}

// ---------------- Điểm nghẽn ----------------

export interface BottleneckInput {
  funnel: FunnelMetrics | null;
  benchmark: ReturnType<typeof peerBenchmark>;
  cvrTargetPct: number;
  acosPct: number | null;
  breakEvenAcosPct: number | null;
  /** Lãi trước ads mỗi cái theo kế toán. */
  profitBeforeAdsPerUnit: number | null;
  daysOfCover: number | null;
}

export interface Bottleneck {
  area: "STOCK" | "UNIT_ECONOMICS" | "TRAFFIC" | "CLICK" | "CONVERSION" | "CPC";
  label: string;
  evidence: string;
}

/** Lệch từ 20% so với trung vị nhóm mới coi là khác biệt, tránh báo nhiễu. */
const PEER_GAP = 0.2;

/** Các chỗ nghẽn theo thứ tự phải xử lý: còn hàng → bán có lãi không → có click không → chuyển đổi → giá click. */
export function findBottlenecks(input: BottleneckInput): Bottleneck[] {
  const { funnel, benchmark } = input;
  const found: Bottleneck[] = [];
  if (input.daysOfCover !== null && input.daysOfCover < 30) {
    found.push({ area: "STOCK", label: "Tồn kho", evidence: `Còn đủ bán khoảng ${input.daysOfCover} ngày` });
  }
  if (input.profitBeforeAdsPerUnit !== null && input.profitBeforeAdsPerUnit <= 0) {
    found.push({
      area: "UNIT_ECONOMICS", label: "Giá bán / chi phí",
      evidence: `Chưa tính ads đã lỗ $${Math.abs(input.profitBeforeAdsPerUnit).toFixed(2)} mỗi cái, chỉnh bid không cứu được`,
    });
  }
  if (!funnel || funnel.clicks < MIN_CLICKS_TO_COMPARE) {
    found.push({ area: "TRAFFIC", label: "Lượng click", evidence: `Mới ${funnel?.clicks ?? 0} click trong 30 ngày, chưa đủ để kết luận về chuyển đổi` });
    return found;
  }
  if (benchmark?.ctrPct && funnel.ctrPct !== null && funnel.ctrPct < benchmark.ctrPct * (1 - PEER_GAP)) {
    found.push({ area: "CLICK", label: "Tỷ lệ click", evidence: `CTR ${funnel.ctrPct}% so với ${benchmark.ctrPct}% của SKU cùng loại` });
  }
  if (funnel.cvrPct !== null && funnel.cvrPct < input.cvrTargetPct) {
    const peer = benchmark?.cvrPct != null
      ? funnel.cvrPct < benchmark.cvrPct * (1 - PEER_GAP)
        ? `, SKU cùng loại đạt ${benchmark.cvrPct}% nên vấn đề nằm ở riêng SKU này`
        : `, SKU cùng loại cũng chỉ ${benchmark.cvrPct}% nên là vấn đề chung của nhóm`
      : "";
    found.push({ area: "CONVERSION", label: "Chuyển đổi", evidence: `CVR ${funnel.cvrPct}% dưới mục tiêu ${input.cvrTargetPct}%${peer}` });
  }
  const losing = input.acosPct !== null && input.breakEvenAcosPct ? input.acosPct >= input.breakEvenAcosPct : false;
  if (losing && benchmark?.cpc && funnel.cpc !== null && funnel.cpc > benchmark.cpc * (1 + PEER_GAP)) {
    found.push({ area: "CPC", label: "Giá mỗi click", evidence: `CPC $${funnel.cpc.toFixed(2)} so với $${benchmark.cpc.toFixed(2)} của SKU cùng loại, ACOS đang vượt hòa vốn` });
  }
  return found;
}

// ---------------- Từ khóa ----------------

export type KeywordGroup = "GROW" | "TEST_LOWER_BID" | "UNTAPPED";

export interface KeywordSignal {
  searchVolume: number | null;
  organicRank: number | null;
  clicks: number;
  orders: number;
  spend: number;
  acosPct: number | null;
}

/** Hạng tự nhiên trong khoảng này coi như đã ở nửa trên trang 1. */
export const STRONG_ORGANIC_RANK = 10;
const MIN_VOLUME = 300;

/**
 * - GROW: đã ra ≥ 2 đơn, ACOS dưới hòa vốn, hạng tự nhiên chưa cao → đáng đẩy thêm.
 * - TEST_LOWER_BID: hạng tự nhiên đã top 10 mà vẫn trả tiền ads → thử giảm bid từng bước, theo dõi tổng đơn.
 * - UNTAPPED: đã có hạng 11–50, có người tìm, chưa có click ads → thử chạy với ngân sách nhỏ.
 */
export function classifyKeyword(k: KeywordSignal, breakEvenAcosPct: number | null): KeywordGroup | null {
  const strong = k.organicRank !== null && k.organicRank > 0 && k.organicRank <= STRONG_ORGANIC_RANK;
  if (strong) return k.spend > 0 && k.clicks >= 5 ? "TEST_LOWER_BID" : null;
  if (k.orders >= 2 && k.acosPct !== null && breakEvenAcosPct && k.acosPct < breakEvenAcosPct) return "GROW";
  if (k.clicks === 0 && (k.searchVolume ?? 0) >= MIN_VOLUME && k.organicRank !== null && k.organicRank > STRONG_ORGANIC_RANK && k.organicRank <= 50) {
    return "UNTAPPED";
  }
  return null;
}
