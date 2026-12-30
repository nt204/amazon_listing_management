import { limitAgentBid } from "./bid-limit";
import { round } from "./sku-insight-calc";

/**
 * Chấm campaign, tốc độ bán và camp nên lên thêm cho AI cố vấn SKU. Hàm thuần, không đọc DB.
 * Ngưỡng theo docs/AI_SKU_BO_CAU_HOI.md (mức đề xuất, đang dùng thử).
 */

export const MIN_CLICKS_TO_JUDGE = 15;
/** Ở CVR 10%, 30 click mà không ra đơn chỉ xảy ra khoảng 4% số lần. */
export const PAUSE_CLICKS_NO_ORDER = 30;
export const WAIT_DAYS_AFTER_CHANGE = 14;
/**
 * Dưới mức này trong 30 ngày thì chờ thêm cũng không đủ click để kết luận. Đo trên 363 nghìn từ khóa đang bật (4 store):
 * nhóm dưới 300 lượt hiển thị chỉ khoảng 0,1% có đủ 15 click, nhóm trên 3.000 là 87% (SP).
 */
export const LOW_IMPRESSIONS = 300;
/** Thử tăng bid để mua dữ liệu: ít từ một lần, và đủ hàng tới lúc đọc được kết quả. */
export const VISIBILITY_TESTS = 5;
/** Đủ hàng cho số đơn của một đợt thử: 5 từ × 15 click × CVR 10%. */
const MIN_UNITS_TO_TEST = 8;
export const BUDGET_STEP = 0.2;
export const BUDGET_USED_PCT = 90;
export const MIN_ORDERS_TO_SCALE = 3;
export const MIN_COVER_DAYS_TO_SCALE = 30;
/** Sức bán theo mùa dưới mức này so với 30 ngày trước thì coi là hết mùa, không đẩy thêm. */
export const SEASON_DECLINE = 0.7;
const OFF_SEASON_SHARE = 0.5;
export const NEW_CAMPAIGN_BUDGET = 5;
/** Search term phải có từng này click mới đáng tách camp; 1–2 click thì đơn chỉ là may rủi. */
export const NEW_CAMPAIGN_MIN_CLICKS = 5;
/** Camp mới được lỗ tối đa bằng mấy lần lãi trước ads của một đơn. */
export const NEW_CAMPAIGN_LOSS_ORDERS = 3;
const SB_BID_CAP = 0.8;
/** Đổi bid dưới 3% không đáng làm và làm mất mốc theo dõi. */
const MIN_BID_CHANGE = 0.03;

export function campaignFamily(name: string): string {
  const code = name.match(/\b(SP0\d|SB0\d|SD0\d)\b/i)?.[1]?.toUpperCase();
  if (code) return code;
  if (/\bVIDEO\b/i.test(name)) return "SB05";
  if (/\bAUTO\b/i.test(name)) return "SP04";
  return /\bFL\b/i.test(name) ? "FL" : "KHÁC";
}

/** Trần bid theo loại camp: SB = 80% Max Bid của SKU, còn lại = Max Bid. */
export function bidCapFor(campaignName: string, maxBid: number | null): number | null {
  if (!maxBid) return null;
  return campaignFamily(campaignName).startsWith("SB") ? round(maxBid * SB_BID_CAP) : maxBid;
}

/** Báo cáo Amazon ghi keyword dạng "a+b"; đưa về cùng dạng với search term. */
export function targetText(expression: string): string {
  return expression.toLowerCase().replace(/\+/g, " ").replace(/\s+/g, " ").trim();
}

// ---------------- Mùa theo từ khóa ----------------

/** Khoảng ngày (MM-DD) khách còn mua cho dịp lễ. Ngoài khoảng này thì từ khóa của dịp đó coi như hết mùa. */
const HOLIDAYS: Array<{ words: RegExp; from: string; to: string }> = [
  { words: /\b(christmas|xmas|x-mas|advent|stocking stuffers?)\b/, from: "08-01", to: "12-20" },
  { words: /\bhalloween\b/, from: "07-15", to: "10-28" },
  { words: /\bthanksgiving\b/, from: "09-01", to: "11-25" },
  { words: /\bvalentines?\b|\bvalentine'?s\b/, from: "12-26", to: "02-12" },
  { words: /\bst\.? patrick'?s?\b/, from: "01-15", to: "03-15" },
  { words: /\beaster\b/, from: "01-15", to: "04-20" },
  { words: /\bmother'?s day\b/, from: "02-15", to: "05-10" },
  { words: /\bfather'?s day\b/, from: "04-01", to: "06-18" },
];

/** Từ khóa của dịp lễ mà lúc này khách không còn mua. today dạng YYYY-MM-DD. */
export function isOffSeason(keyword: string, today: string): boolean {
  const day = today.slice(5);
  const text = keyword.toLowerCase().replace(/’/g, "'");
  return HOLIDAYS.some((h) => h.words.test(text) && !(h.from <= h.to ? day >= h.from && day <= h.to : day >= h.from || day <= h.to));
}

/** Phần đơn đến từ từ khóa đã hết mùa (0–1); null = không có search term ra đơn. */
export function offSeasonShare(terms: Array<{ term: string; orders: number }>, today: string): number | null {
  const total = terms.reduce((sum, t) => sum + t.orders, 0);
  return total > 0 ? round(terms.reduce((sum, t) => sum + (isOffSeason(t.term, today) ? t.orders : 0), 0) / total) : null;
}

// ---------------- Điều kiện đẩy thêm ----------------

export interface ScaleContext {
  /** Lãi trước ads mỗi đơn; null = thiếu chi phí. */
  profitBeforeAds: number | null;
  /** null = không có tồn FBA để xét (SKU FBM hoặc không có số). */
  daysOfCover: number | null;
  /** Hàng đang có + đang về; dùng khi SKU chưa có tốc độ bán nên không tính được số ngày. */
  unitsOnHand?: number | null;
  /** Sức bán của chặng 30 ngày chứa hôm nay so với 30 ngày trước ngày có số; null = không biết. */
  seasonNow: number | null;
  /** Phần đơn từ search term đã hết mùa; dùng khi SKU chưa có số bán năm trước để biết mùa. */
  offSeasonShare: number | null;
}

export function seasonAt(today: string, forecast: Array<{ from: string; to: string; timesRecent30Days: number }>, known: boolean): number | null {
  if (!known) return null;
  return forecast.find((s) => today >= s.from && today <= s.to)?.timesRecent30Days ?? null;
}

/** Lý do không được tăng ngân sách, tăng bid hay lên camp mới; rỗng = được. */
export function scaleBlockers(c: ScaleContext, minCoverDays = MIN_COVER_DAYS_TO_SCALE): string[] {
  const blockers: string[] = [];
  if (c.profitBeforeAds === null) blockers.push("chưa biết lãi trước ads vì thiếu chi phí");
  else if (c.profitBeforeAds <= 0) blockers.push("mỗi cái bán ra đã lỗ trước khi tính ads");
  if (c.daysOfCover !== null && c.daysOfCover < minCoverDays) blockers.push(`chỉ còn khoảng ${c.daysOfCover} ngày hàng`);
  if (c.seasonNow !== null && c.seasonNow < SEASON_DECLINE) blockers.push(`mùa đang xuống, sức bán dự kiến chỉ bằng ${c.seasonNow} lần trước đó`);
  else if (c.offSeasonShare !== null && c.offSeasonShare >= OFF_SEASON_SHARE) {
    blockers.push(`${round(c.offSeasonShare * 100, 0)}% đơn đến từ từ khóa của dịp lễ đã qua`);
  }
  return blockers;
}

// ---------------- Campaign ----------------

export type CampaignVerdict = "TĂNG NGÂN SÁCH" | "GIỮ" | "SIẾT" | "TẮT" | "CHƯA KẾT LUẬN" | "THIẾU HIỂN THỊ" | "ĐANG TẮT";

/** Camp mới lên chưa đủ 14 ngày: ít hiển thị là bình thường. Ngày lên nằm trong tên camp (YYYYMMDD). */
export function isNewCampaign(name: string, reportEnd: string): boolean {
  const day = name.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  if (!day) return false;
  const age = (Date.parse(reportEnd) - Date.parse(`${day[1]}-${day[2]}-${day[3]}`)) / 86_400_000;
  return age < WAIT_DAYS_AFTER_CHANGE;
}

export interface CampaignInput {
  enabled: boolean;
  /** null = không có số hiển thị để xét. */
  impressions?: number | null;
  isNew?: boolean;
  clicks: number;
  orders: number;
  spend: number;
  dailyBudget: number | null;
  /** Số ngày từ lần chỉnh gần nhất tới ngày cuối của báo cáo; âm = chỉnh sau báo cáo; null = chưa chỉnh. */
  daysSinceChange: number | null;
  /** Số target đang bật có lãi sau ads và có đơn. */
  profitableTargets: number;
}

export function judgeCampaign(c: CampaignInput, ctx: ScaleContext, windowDays: number) {
  const profit = ctx.profitBeforeAds === null ? null : round(c.orders * ctx.profitBeforeAds - c.spend);
  const budgetUsedPct = c.dailyBudget ? round((c.spend / windowDays / c.dailyBudget) * 100, 0) : null;
  const result = (verdict: CampaignVerdict, reason: string, newDailyBudget?: number) => ({
    verdict, reason, profitAfterAds: profit, budgetUsedPct,
    ...(newDailyBudget ? { newDailyBudget } : {}),
    // Tắt = bỏ cả tiền ads lẫn đơn từ camp này. SIẾT cũng kèm để trả lời "có nên tắt hẳn không".
    ...(verdict === "TẮT" || verdict === "SIẾT" ? { ifPaused: { savedSpend: round(c.spend), lostOrders: c.orders, profitChange: profit === null ? null : round(-profit) } } : {}),
  });
  if (!c.enabled) return result("ĐANG TẮT", "Camp đang tạm dừng");
  if (c.clicks < MIN_CLICKS_TO_JUDGE) {
    const justChanged = c.isNew || (c.daysSinceChange !== null && c.daysSinceChange < WAIT_DAYS_AFTER_CHANGE);
    if (c.impressions != null && c.impressions < LOW_IMPRESSIONS && !justChanged) {
      return result("THIẾU HIỂN THỊ", c.impressions === 0
        ? `${windowDays} ngày không hiển thị lần nào: kiểm tra quảng cáo có được duyệt và đang phân phối không, rồi tới bid và từ khóa`
        : `${windowDays} ngày chỉ ${c.impressions} lượt hiển thị, ${c.clicks} click: chờ thêm cũng không đủ click, xét bid và từ khóa; chưa kết luận được về ảnh hay video`);
    }
    return result("CHƯA KẾT LUẬN", `Mới ${c.clicks} click, chờ đủ ${MIN_CLICKS_TO_JUDGE}`);
  }
  if (c.orders === 0) {
    return c.clicks >= PAUSE_CLICKS_NO_ORDER
      ? result("TẮT", `${c.clicks} click, 0 đơn`)
      : result("GIỮ", `${c.clicks} click chưa có đơn, xét tắt khi đủ ${PAUSE_CLICKS_NO_ORDER} click`);
  }
  if (profit === null) return result("CHƯA KẾT LUẬN", "Thiếu chi phí nên chưa biết camp lãi hay lỗ");
  const wait = c.daysSinceChange !== null && c.daysSinceChange < WAIT_DAYS_AFTER_CHANGE;
  if (profit < 0) {
    if (wait) return result("GIỮ", `Đang lỗ nhưng vừa chỉnh, chờ đủ ${WAIT_DAYS_AFTER_CHANGE} ngày số liệu`);
    if (c.daysSinceChange !== null && c.profitableTargets === 0) {
      return result("TẮT", `Đã chỉnh, sau ${c.daysSinceChange} ngày vẫn lỗ và không còn target nào có lãi`);
    }
    return result("SIẾT", c.profitableTargets > 0
      ? `Đang lỗ nhưng còn ${c.profitableTargets} target có lãi: chỉ giảm bid hoặc tắt target lỗ`
      : "Đang lỗ, chưa từng siết: giảm bid trước");
  }
  if (c.orders >= MIN_ORDERS_TO_SCALE && budgetUsedPct !== null && budgetUsedPct >= BUDGET_USED_PCT) {
    const blockers = scaleBlockers(ctx);
    if (blockers.length) return result("GIỮ", `Có lãi và gần hết ngân sách, nhưng ${blockers.join("; ")}`);
    if (wait) return result("GIỮ", `Có lãi, vừa chỉnh nên chờ đủ ${WAIT_DAYS_AFTER_CHANGE} ngày số liệu`);
    return result("TĂNG NGÂN SÁCH", `Có lãi, dùng ${budgetUsedPct}% ngân sách`, round(c.dailyBudget! * (1 + BUDGET_STEP)));
  }
  return result("GIỮ", budgetUsedPct !== null && budgetUsedPct < BUDGET_USED_PCT
    ? `Có lãi, mới dùng ${budgetUsedPct}% ngân sách nên tăng ngân sách không có tác dụng`
    : "Có lãi");
}

// ---------------- Target ----------------

export interface TargetInput {
  bid: number;
  clicks: number;
  orders: number;
  spend: number;
  /** Trần theo loại camp; null = chưa có Max Bid. */
  cap: number | null;
  daysSinceChange: number | null;
  rule: { type: "BID_INCREASE" | "BID_DECREASE" | "PAUSE_TARGET"; newBid: number | null } | null;
  /** Từ khóa của dịp lễ đã qua. */
  offSeason?: boolean;
}

/** Việc nên làm với một target. Bid mới lệch tối đa 20%, trừ khi phải hạ về trần. */
export function judgeTarget(t: TargetInput, ctx: ScaleContext) {
  const profit = ctx.profitBeforeAds === null ? null : round(t.orders * ctx.profitBeforeAds - t.spend);
  const out = (action: "TĂNG" | "GIẢM" | "GIỮ" | "TẮT", reason: string, newBid?: number | null) => ({
    action, reason, profitAfterAds: profit, ...(newBid && newBid !== t.bid ? { newBid } : {}),
  });
  if (t.cap !== null && t.bid > t.cap) return out("GIẢM", `Bid vượt trần $${t.cap.toFixed(2)} của loại camp này`, t.cap);
  if (t.clicks < MIN_CLICKS_TO_JUDGE) return out("GIỮ", `Mới ${t.clicks} click, chờ đủ ${MIN_CLICKS_TO_JUDGE}`);
  if (t.orders === 0 && t.clicks >= PAUSE_CLICKS_NO_ORDER) return out("TẮT", `${t.clicks} click, 0 đơn; từ khóa sát sản phẩm thì có thể giảm bid 20% trước`);
  if (t.daysSinceChange !== null && t.daysSinceChange < WAIT_DAYS_AFTER_CHANGE) return out("GIỮ", `Vừa chỉnh, chờ đủ ${WAIT_DAYS_AFTER_CHANGE} ngày số liệu`);
  if (t.rule?.type === "PAUSE_TARGET") return out("TẮT", "Luật Auto Bid đề xuất tắt");
  const within = (wanted: number) => round(limitAgentBid(t.bid, wanted)?.bid ?? t.bid);
  const ruleBid = t.rule?.newBid ? within(t.rule.newBid) : undefined;
  if (ruleBid && Math.abs(ruleBid - t.bid) < t.bid * MIN_BID_CHANGE) return out("GIỮ", "Mức cần đổi quá nhỏ");
  if (ruleBid) {
    if (ruleBid > t.bid) {
      const blockers = [...(t.offSeason ? ["từ khóa của dịp lễ đã qua"] : []), ...scaleBlockers(ctx)];
      return blockers.length ? out("GIỮ", `Luật cho tăng, nhưng ${blockers.join("; ")}`) : out("TĂNG", "Theo luật Auto Bid", ruleBid);
    }
    return out("GIẢM", "Theo luật Auto Bid", ruleBid);
  }
  if (profit !== null && profit < 0 && t.orders > 0 && t.bid > 0) {
    // Hạ theo tỷ lệ để CPC về mức hòa vốn (= CVR × lãi trước ads).
    const breakEvenCpc = (t.orders / t.clicks) * Math.max(0, ctx.profitBeforeAds ?? 0);
    const cpc = t.spend / t.clicks;
    const newBid = within(Math.max(0.02, t.bid * (breakEvenCpc / cpc)));
    if (Math.abs(newBid - t.bid) < t.bid * MIN_BID_CHANGE) return out("GIỮ", "Gần hòa vốn, mức cần đổi quá nhỏ");
    return out("GIẢM", `Đang lỗ: trả $${cpc.toFixed(2)} mỗi click, hòa vốn $${breakEvenCpc.toFixed(2)}`, newBid);
  }
  if (profit !== null && profit > 0) return out("GIỮ", t.offSeason ? "Có lãi, nhưng là từ khóa của dịp lễ đã qua: không tăng, xem lại số mới nhất để hạ dần" : "Có lãi");
  return out("GIỮ", "Chưa đủ căn cứ để đổi");
}

// ---------------- Thử bid cho từ khóa không được hiển thị ----------------

export interface VisibilityInput {
  ref: string;
  keyword: string;
  campaignVerdict: CampaignVerdict | null;
  impressions: number;
  clicks: number;
  orders: number;
  bid: number;
  cap: number | null;
  daysSinceChange: number | null;
  offSeason: boolean;
}

function testBlockers(ctx: ScaleContext): string[] {
  const blockers = scaleBlockers(ctx, WAIT_DAYS_AFTER_CHANGE);
  if (ctx.unitsOnHand != null && ctx.unitsOnHand < MIN_UNITS_TO_TEST) blockers.push(`chỉ còn ${ctx.unitsOnHand} cái (kể cả hàng đang về), không đủ bán cho một đợt thử`);
  return blockers;
}

/**
 * Từ khóa nên thử tăng bid khi camp gần như không hiển thị. Không cần đủ click (thiếu click chính là vấn đề), đổi lại chỉ
 * thử vài từ, mỗi lần tối đa 20% và không vượt trần. Trả về mã target → bid thử.
 */
export function pickVisibilityTests(targets: VisibilityInput[], ctx: ScaleContext): Map<string, number> {
  const picked = new Map<string, number>();
  if (testBlockers(ctx).length) return picked;
  const seen = new Set<string>();
  const candidates = targets
    .filter((t) => t.campaignVerdict === "THIẾU HIỂN THỊ" && t.impressions < LOW_IMPRESSIONS && t.clicks < MIN_CLICKS_TO_JUDGE)
    .filter((t) => !t.offSeason && t.cap !== null && !(t.daysSinceChange !== null && t.daysSinceChange < WAIT_DAYS_AFTER_CHANGE))
    // Từ đã ra đơn trước, rồi tới từ Amazon đã chịu hiển thị: đó là dấu hiệu hợp sản phẩm duy nhất đang có.
    .sort((a, b) => b.orders - a.orders || b.impressions - a.impressions || b.bid - a.bid);
  for (const t of candidates) {
    if (picked.size >= VISIBILITY_TESTS) break;
    const bid = round(limitAgentBid(t.bid, t.cap!)?.bid ?? 0);
    if (seen.has(t.keyword) || bid < t.bid * (1 + MIN_BID_CHANGE)) continue;
    seen.add(t.keyword);
    picked.set(t.ref, bid);
  }
  return picked;
}

/** Vì sao camp thiếu hiển thị mà không có từ nào để thử tăng bid. */
export function visibilityBlockers(targets: VisibilityInput[], ctx: ScaleContext): string[] {
  const blockers = testBlockers(ctx);
  if (blockers.length) return blockers;
  const starved = targets.filter((t) => t.campaignVerdict === "THIẾU HIỂN THỊ");
  if (!starved.length) return [];
  const why: Array<[string, (t: VisibilityInput) => boolean]> = [
    ["chưa có Max Bid nên không biết trần", (t) => t.cap === null],
    ["từ khóa của dịp lễ đã qua", (t) => t.offSeason],
    ["bid đã sát hoặc vượt trần: tăng bid không còn là cách, xét từ khóa có người tìm hơn hoặc tăng lãi mỗi cái để nâng trần", (t) => t.cap !== null && t.bid * (1 + MIN_BID_CHANGE) > t.cap],
    ["vừa chỉnh, chờ đủ 14 ngày", (t) => t.daysSinceChange !== null && t.daysSinceChange < WAIT_DAYS_AFTER_CHANGE],
  ];
  return why.map(([text, is]) => ({ text, n: starved.filter(is).length })).filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n).map((x) => `${x.n}/${starved.length} từ khóa: ${x.text}`);
}

// ---------------- Lên thêm camp ----------------

export interface ConvertingTerm { term: string; clicks: number; orders: number; spend: number; acosPct: number | null }

/** exactKeywords / targetedAsins: đang bật trong camp SP đang chạy, đã qua targetText. */
export function suggestNewCampaigns(input: {
  activeFamilies: string[];
  exactKeywords: Set<string>;
  targetedAsins: Set<string>;
  terms: ConvertingTerm[];
  breakEvenAcosPct: number | null;
  maxBid: number | null;
  context: ScaleContext;
  today: string;
  averageCpc: number | null;
}) {
  const blockers = scaleBlockers(input.context);
  const profitable = input.terms.filter((t) => t.orders >= 2 && t.clicks >= NEW_CAMPAIGN_MIN_CLICKS && !isOffSeason(t.term, input.today) && t.acosPct !== null && input.breakEvenAcosPct !== null && t.acosPct < input.breakEvenAcosPct);
  const isAsin = (term: string) => /^b0[a-z0-9]{8}$/i.test(term);
  const view = (t: ConvertingTerm) => {
    const cpc = t.clicks > 0 ? t.spend / t.clicks : 0;
    return { term: t.term, clicks: t.clicks, orders: t.orders, acosPct: t.acosPct, startBid: round(input.maxBid ? Math.min(cpc, input.maxBid) : cpc) };
  };
  const byOrders = (a: ConvertingTerm, b: ConvertingTerm) => b.orders - a.orders;
  const exact = profitable.filter((t) => !isAsin(t.term) && !input.exactKeywords.has(targetText(t.term))).sort(byOrders);
  const asins = profitable.filter((t) => isAsin(t.term) && !input.targetedAsins.has(t.term.toUpperCase())).sort(byOrders);
  const missing = ["SP03", "SP04", "SB01", "SB05"].filter((f) => !input.activeFamilies.includes(f));
  return {
    allowed: blockers.length === 0,
    blockers,
    activeFamilies: input.activeFamilies,
    missingFamilies: missing,
    exactForSp03: exact.slice(0, 6).map(view),
    asinsForSp02: asins.slice(0, 4).map(view),
    /** null = đã có Auto đang chạy. Bid khởi điểm = CPC trung bình của SKU, không vượt Max Bid. */
    newAuto: missing.includes("SP04") && input.averageCpc
      ? { type: "SP04 Auto", startBid: round(input.maxBid ? Math.min(input.averageCpc, input.maxBid) : input.averageCpc) } : null,
    /** Chỉ gợi ý khi đã có từ khóa có lãi; phải có sẵn video. */
    considerVideo: missing.includes("SB05") && profitable.some((t) => t.orders >= MIN_ORDERS_TO_SCALE),
    dailyBudget: NEW_CAMPAIGN_BUDGET,
    stopWhen: {
      clicksWithoutOrder: PAUSE_CLICKS_NO_ORDER,
      maxLoss: input.context.profitBeforeAds && input.context.profitBeforeAds > 0 ? round(input.context.profitBeforeAds * NEW_CAMPAIGN_LOSS_ORDERS) : null,
    },
  };
}

// ---------------- Search term đốt tiền ----------------

const STOP_WORDS = new Set("a an and the for of to in on with my your our her his me from by or".split(" "));
const words = (term: string) => term.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP_WORDS.has(w)).map((w) => w.replace(/s$/, ""));

/**
 * Term đốt tiền nên phủ định hay chỉ giảm bid: mọi chữ của term đều có trong các term đã ra đơn của chính SKU
 * thì term sát sản phẩm, phủ định sẽ chặn cả khách đúng.
 */
export function wasteTermAction(term: string, convertingTerms: string[]): "GIẢM BID" | "XEM PHỦ ĐỊNH" {
  const known = new Set(convertingTerms.flatMap(words));
  const own = words(term);
  return own.length > 0 && own.every((w) => known.has(w)) ? "GIẢM BID" : "XEM PHỦ ĐỊNH";
}

// ---------------- Tốc độ bán ----------------

const PACE_GAP_PCT = 20;
const MIN_UNITS_FOR_PACE = 10;

/** sales: tuổi ngày (0 = ngày mới nhất) → số cái. */
export function salesPace(sales: Map<number, number>) {
  const perDay = (from: number, days: number) => {
    let sum = 0;
    for (let age = from; age < from + days; age++) sum += sales.get(age) ?? 0;
    return sum / days;
  };
  const gap = (from: number) => {
    const month = perDay(from, 30);
    return month * 30 >= MIN_UNITS_FOR_PACE ? round((perDay(from, 7) / month - 1) * 100, 0) : null;
  };
  const change = gap(0);
  return {
    perDay7: round(perDay(0, 7), 1),
    perDay14: round(perDay(0, 14), 1),
    perDay30: round(perDay(0, 30), 1),
    /** 7 ngày gần nhất so với trung bình 30 ngày; null = dưới 10 cái trong 30 ngày. */
    change7vs30Pct: change,
    trend: change === null ? "CHƯA ĐỦ SỐ BÁN" : change >= PACE_GAP_PCT ? "NHANH LÊN" : change <= -PACE_GAP_PCT ? "CHẬM ĐI" : "ỔN ĐỊNH",
    /** Cùng phép so vào đúng thời điểm này năm trước, để biết do mùa hay do mình. */
    lastYearChange7vs30Pct: gap(365),
    lastYearPerDay30: round(perDay(365, 30), 1),
  };
}
