import { round } from "./sku-insight-calc";
import { scaleBlockers, WAIT_DAYS_AFTER_CHANGE, type ScaleContext } from "./sku-campaign-judge";

/** Tính ngược từ mục tiêu của người dùng (ACOS, số cái, thời hạn) và máy tính cho AI cố vấn SKU. Hàm thuần. */

const MAX_BID_STEP = 0.2;
/** Dưới số đơn này thì giá trị đơn và CVR còn dao động mạnh. */
const MIN_ORDERS_FOR_GOAL = 5;

export interface GoalInput { acosPct?: number; units?: number; days?: number }

export function parseGoal(args: Record<string, unknown>): GoalInput | { error: string } {
  const input: GoalInput = {};
  for (const [key, max] of [["acosPct", 500], ["units", 1_000_000], ["days", 730]] as const) {
    if (args[key] == null || args[key] === "") continue;
    const value = Number(args[key]);
    if (!Number.isFinite(value) || value <= 0 || value > max) return { error: `${key} phải lớn hơn 0 và không quá ${max}.` };
    input[key] = value;
  }
  return input.acosPct || input.units ? input : { error: "Cần ACOS mục tiêu hoặc số cái muốn bán." };
}

export interface GoalFacts {
  windowDays: number;
  ppc: { spend: number; sales: number; orders: number; clicks: number } | null;
  /** Lãi trước ads mỗi đơn. */
  profitBeforeAds: number | null;
  /** Bán mỗi ngày của cả SKU (ads + tự nhiên), theo kế toán. */
  unitsPerDayAll: number | null;
  /** null = SKU FBM hoặc không có số tồn. */
  stockUnits: number | null;
  scaleContext: ScaleContext;
  families: Array<{ family: string; clicks: number; orders: number; acosPct: number | null; spendSharePct: number | null; budgetUsedPct: number | null }>;
}

export function planGoal(goal: GoalInput, facts: GoalFacts) {
  const { ppc, profitBeforeAds } = facts;
  if (!ppc || ppc.orders < MIN_ORDERS_FOR_GOAL || ppc.sales <= 0 || ppc.clicks <= 0) {
    return { hasData: false as const, message: `Ads 30 ngày chưa đủ ${MIN_ORDERS_FOR_GOAL} đơn nên chưa tính ngược được từ mục tiêu.` };
  }
  const orderValue = ppc.sales / ppc.orders;
  const spendPerOrder = ppc.spend / ppc.orders;
  const cpc = ppc.spend / ppc.clicks;
  const cvr = ppc.orders / ppc.clicks;
  const acosNow = (ppc.spend / ppc.sales) * 100;
  const allowed = goal.acosPct ? orderValue * (goal.acosPct / 100) : spendPerOrder;
  const profitPerOrder = profitBeforeAds === null ? null : profitBeforeAds - allowed;
  const neededCpc = allowed * cvr;
  const cut = 1 - neededCpc / cpc;
  // Mỗi vòng giảm bid tối đa 20% rồi phải chờ đủ số liệu.
  const rounds = cut <= 0.01 ? 0 : Math.ceil(Math.log(1 - cut) / Math.log(1 - MAX_BID_STEP) - 1e-9);

  const reality: string[] = [];
  if (goal.acosPct) {
    reality.push(rounds === 0 ? "ACOS: đang đạt hoặc sát mục tiêu"
      : rounds === 1 ? "ACOS: gần, một vòng giảm bid là có thể tới"
        : rounds === 2 ? "ACOS: khó, cần khoảng 2 vòng giảm bid mà vẫn giữ được đơn"
          : `ACOS: rất xa, cần khoảng ${rounds} vòng giảm bid; chỉ giảm bid thì gần như chắc mất đơn, phải nâng cả CVR`);
  }
  if (profitPerOrder !== null && profitPerOrder <= 0) reality.push("Ở mức ACOS này mỗi đơn từ ads vẫn lỗ");

  const adsPerDay = ppc.orders / facts.windowDays;
  let volume = null;
  if (goal.units) {
    const daysAtAdsPace = goal.units / adsPerDay;
    const perDayNeeded = goal.days ? goal.units / goal.days : null;
    const paceTimes = perDayNeeded ? perDayNeeded / adsPerDay : null;
    const shortage = facts.stockUnits === null ? null : Math.max(0, round(goal.units - facts.stockUnits, 0));
    if (shortage) reality.push(`Hàng: thiếu ${shortage} cái so với tồn`);
    if (paceTimes && paceTimes > 1.1) {
      reality.push(`Tốc độ: phải bán gấp ${round(paceTimes, 1)} lần nhịp ads hiện tại`);
      if (cut > 0.01) reality.push("Hai mục tiêu kéo ngược nhau: hạ giá click để giảm ACOS thường làm bớt đơn, trong khi thời hạn đòi nhiều đơn hơn");
      const blockers = scaleBlockers(facts.scaleContext);
      if (blockers.length) reality.push(`Chưa nên đẩy nhanh: ${blockers.join("; ")}`);
    }
    volume = {
      units: goal.units,
      totalAdSpend: round(goal.units * allowed),
      adSpendAtCurrentAcos: round(goal.units * spendPerOrder),
      profitAfterAds: profitPerOrder === null ? null : round(goal.units * profitPerOrder),
      adOrdersPerDayNow: round(adsPerDay),
      daysAtAdsPace: Math.ceil(daysAtAdsPace),
      daysAtWholeSkuPace: facts.unitsPerDayAll && facts.unitsPerDayAll > 0 ? Math.ceil(goal.units / facts.unitsPerDayAll) : null,
      ...(perDayNeeded ? { deadlineDays: goal.days, ordersPerDayNeeded: round(perDayNeeded), timesCurrentPace: round(paceTimes!, 1), adSpendPerDayNeeded: round(perDayNeeded * allowed) } : { deadlineDays: null }),
      stockUnits: facts.stockUnits,
      stockShortage: shortage,
    };
  }
  return {
    hasData: true as const,
    assumes: `Số ads ${facts.windowDays} ngày; mỗi đơn 1 cái; giá trị đơn và CVR giữ nguyên; mọi đơn đều từ ads (có đơn tự nhiên thì tiền ads thấp hơn)`,
    acos: {
      nowPct: round(acosNow, 1),
      targetPct: goal.acosPct ?? null,
      breakEvenPct: profitBeforeAds === null ? null : round((profitBeforeAds / orderValue) * 100, 1),
    },
    perOrder: {
      orderValue: round(orderValue),
      adSpendNow: round(spendPerOrder),
      adSpendAtTarget: round(allowed),
      /** Mức hòa vốn, KHÁC mức của ACOS mục tiêu. */
      breakEvenAdSpend: profitBeforeAds,
      profitAtTarget: profitPerOrder === null ? null : round(profitPerOrder),
    },
    /** Chỉ cần một trong hai, hoặc mỗi thứ một phần. */
    waysToReachAcos: goal.acosPct && rounds > 0 ? {
      cpcNow: round(cpc), cpcNeeded: round(neededCpc), cpcCutPct: round(cut * 100, 0),
      cvrNowPct: round(cvr * 100, 1), cvrNeededPct: round((cpc / allowed) * 100, 1),
      bidRounds: rounds, minDays: rounds * WAIT_DAYS_AFTER_CHANGE,
      acosAfterFirstRoundPct: round(Math.max(goal.acosPct, acosNow * (1 - MAX_BID_STEP)), 1),
    } : null,
    volume,
    /** Loại camp đã đạt hoặc sát mục tiêu: nơi đáng dựa vào. */
    familiesNearTarget: goal.acosPct
      ? facts.families.filter((f) => f.orders >= 3 && f.acosPct !== null && f.acosPct <= goal.acosPct! * 1.2)
        .map((f) => ({ family: f.family, acosPct: f.acosPct, orders: f.orders, clicks: f.clicks, spendSharePct: f.spendSharePct, budgetUsedPct: f.budgetUsedPct })) : [],
    reality,
  };
}

// ---------------- Máy tính ----------------

/** Tính + - * / và ngoặc. Tự phân tích cú pháp, không chạy mã. null = biểu thức sai hoặc chia cho 0. */
export function evaluate(expression: string): number | null {
  const clean = expression.replace(/[$\s]/g, "").replace(/(\d),(?=\d{3}(\D|$))/g, "$1").replace(/(\d+(?:\.\d+)?)%/g, "($1/100)");
  if (!clean || clean.length > 300) return null;
  const tokens = clean.match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? [];
  if (tokens.join("") !== clean) return null;
  let at = 0;
  const atom = (): number => {
    const token = tokens[at++];
    if (token === "-") return -atom();
    if (token === "(") {
      const value = sum();
      return tokens[at++] === ")" ? value : NaN;
    }
    return token === undefined ? NaN : Number(token);
  };
  const product = (): number => {
    let value = atom();
    while (tokens[at] === "*" || tokens[at] === "/") value = tokens[at++] === "*" ? value * atom() : value / atom();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[at] === "+" || tokens[at] === "-") value = tokens[at++] === "+" ? value + product() : value - product();
    return value;
  };
  const result = sum();
  return at === tokens.length && Number.isFinite(result) ? result : null;
}

/** Số đưa vào phép tính mà không có trong dữ liệu; số nguyên nhỏ (số ngày, phần trăm) được phép. */
function unknownInputs(expression: string, known: number[]): string[] {
  return (expression.replace(/(\d),(?=\d{3}(\D|$))/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).filter((raw) => {
    const value = Number(raw);
    return !(Number.isInteger(value) && value <= 100) && !known.some((n) => Math.abs(n - value) < 0.006 || Math.abs(n / 100 - value) < 1e-6);
  });
}

export function calculate(args: Record<string, unknown>, sourceText: string) {
  const list = Array.isArray(args.items) ? args.items.slice(0, 12) : [];
  if (!list.length) return { error: "Cần items: [{label, expression}]." };
  const known = (sourceText.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
  return {
    results: list.map((item: { label?: unknown; expression?: unknown }) => {
      const label = String(item?.label ?? "").slice(0, 80);
      const expression = String(item?.expression ?? "");
      const unknown = unknownInputs(expression, known);
      if (unknown.length) return { label, error: `Số đầu vào không có trong dữ liệu: ${unknown.join(", ").slice(0, 80)}` };
      const value = evaluate(expression);
      if (value === null) return { label, error: "Biểu thức sai. Chỉ dùng số, + - * / và ngoặc." };
      // Kết quả bước trước được dùng tiếp cho bước sau.
      known.push(round(value));
      return { label, value: round(value) };
    }),
  };
}
