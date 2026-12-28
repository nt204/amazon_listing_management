// Ngày dự kiến hết hàng (tab TỒN):
//   tốc độ bán = trung bình 14 ngày gần nhất (14 ngày không bán cái nào thì lấy 30 ngày)
//   × hệ số mùa của từng chặng 30 ngày sắp tới = số bán cùng chặng năm trước ÷ số bán 30 ngày trước mốc này của năm trước.
// Năm trước bán dưới 30 cái ở mốc đó (hoặc chưa bán) → không đủ số để tính mùa, giữ hệ số 1.
// Thử lại trên đơn 02–11/2026, đoán số bán 30 ngày sau: sai số 54% (trung bình 365 ngày trước đây: 91%).
// Đã thử lấy 90 ngày cho SKU bán chậm: tệ hơn (64%) vì dính số bán của mùa cao điểm vừa qua.

const RECENT_DAYS = 14;
const SLOW_DAYS = 30;
const STEP = 30;
const YEAR = 364; // 52 tuần: giữ đúng thứ trong tuần
const MIN_LAST_YEAR_UNITS = 30;
const SEASON_MIN = 0.2;
const SEASON_MAX = 4;
export const STOCKOUT_HORIZON_DAYS = 365;
/** Số ngày đơn hàng cần đọc, tính cả ngày cuối */
export const STOCKOUT_HISTORY_DAYS = YEAR + STEP;

/** Số bán theo "cách ngày cuối bao nhiêu ngày" (0 = ngày có đơn mới nhất) */
export type SalesByAge = ReadonlyMap<number, number>;

function unitsBetween(sales: SalesByAge, fromAge: number, toAge: number): number {
  let sum = 0;
  for (const [age, units] of sales) if (age >= fromAge && age <= toAge) sum += units;
  return sum;
}

export function dailyVelocity(sales: SalesByAge): number {
  const firstAge = Math.max(-1, ...sales.keys());
  if (firstAge < 0) return 0;
  const rate = (days: number) => {
    const span = Math.min(days, firstAge + 1);
    return unitsBetween(sales, 0, span - 1) / span;
  };
  return rate(RECENT_DAYS) || rate(SLOW_DAYS);
}

/** Hệ số mùa của chặng 30 ngày thứ step (0 = 30 ngày tới) */
export function seasonFactor(sales: SalesByAge, step: number): number {
  const base = unitsBetween(sales, YEAR, YEAR + STEP - 1);
  if (base < MIN_LAST_YEAR_UNITS) return 1;
  const newest = Math.max(0, YEAR - (step + 1) * STEP);
  const oldest = YEAR - step * STEP - 1;
  const perDay = unitsBetween(sales, newest, oldest) / (oldest - newest + 1);
  return Math.min(SEASON_MAX, Math.max(SEASON_MIN, perDay / (base / STEP)));
}

/** Số ngày bán hết onHand; null = không bán, Infinity = trên 365 ngày */
export function daysUntilStockout(onHand: number, sales: SalesByAge): number | null {
  const velocity = dailyVelocity(sales);
  if (!(velocity > 0)) return null;
  let left = onHand;
  for (let day = 0; day < STOCKOUT_HORIZON_DAYS; day += STEP) {
    const perDay = velocity * seasonFactor(sales, day / STEP);
    const span = Math.min(STEP, STOCKOUT_HORIZON_DAYS - day);
    if (left <= perDay * span) return Math.ceil(day + left / perDay);
    left -= perDay * span;
  }
  return Infinity;
}
