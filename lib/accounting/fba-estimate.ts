import { disposalFees, liquidationNet } from "./removal-fees";
import { storageCost } from "./storage-fee-plan";

// Ước lượng phí FBA (Mỹ) cho một phôi từ kích thước, cân nặng đã đóng gói. Bảng giá đọc trên Seller Central ngày 28/12/2026:
//   Cỡ hàng GG5KW835AHDJCH8W · Phí giao hàng GABBX6GZPA8MSZGW (15/01–14/10/2027, ngoài mùa cao điểm) · Phụ phí nhiên liệu 3,5%
//   Phí chia kho GC3Q44PBK8BXQW3Z (gửi về ít kho nhất, lấy mức cao nhất của khoảng) · Rút hàng G9W7FVTLY343ZBKN
//   Phí sàn theo ngành hàng GTG4BAWSY39Z98Z3 · Ngành không được giá dưới $10 từ 15/01/2027 GMUTB89XM7AATPR3
// Hàng Oversize (vượt Extra-large bulky) không tính.

type GoodsKind = "apparel" | "accessory";
type Tier = "Small standard" | "Large standard" | "Small bulky" | "Medium bulky" | "Large bulky" | "Extra-large bulky";

interface Category {
  /** [giá bán tối đa, %]. whole: cả giá bán chịu một mức; parts: mỗi phần giá chịu mức riêng */
  rates: [number, number][];
  by?: "whole" | "parts";
  /** Phí sàn ít nhất (USD), mặc định 0,30 */
  min?: number;
  kind?: GoodsKind;
  /** Bán dưới $10 vẫn chịu phí giao hàng của mức $10–$50 */
  noLowPrice?: boolean;
}
const flat = (pct: number): Pick<Category, "rates"> => ({ rates: [[Infinity, pct]] });
/** Tên giữ như trên bảng phí của Amazon để đối chiếu; bỏ Gift Cards và Merchant Fulfilled Services vì không gửi FBA */
export const CATEGORIES = {
  "Amazon Device Accessories": flat(45),
  "Automotive and Powersports": { ...flat(12), noLowPrice: true },
  "Baby Products": { rates: [[10, 8], [Infinity, 15]] },
  "Backpacks, Handbags, and Luggage": { ...flat(15), kind: "accessory" },
  "Base Equipment Power Tools": flat(12),
  "Beauty, Health and Personal Care": { rates: [[10, 8], [Infinity, 15]] },
  "Business, Industrial, and Scientific Supplies": flat(12),
  "Clothing and Accessories": { rates: [[15, 5], [20, 10], [Infinity, 17]], kind: "apparel" },
  "Compact Appliances": { rates: [[300, 15], [Infinity, 8]], by: "parts", noLowPrice: true },
  Computers: { ...flat(8), noLowPrice: true },
  "Consumer Electronics": flat(8),
  "Electronics Accessories": { rates: [[100, 15], [Infinity, 8]], by: "parts" },
  "Everything Else": flat(15),
  Eyewear: flat(15),
  "Fine Art": { rates: [[100, 20], [1000, 15], [5000, 10], [Infinity, 5]], by: "parts", min: 0 },
  Footwear: { ...flat(15), kind: "accessory" },
  "Full-Size Appliances": flat(8),
  Furniture: { rates: [[200, 15], [Infinity, 10]], by: "parts" },
  "Grocery and Gourmet": { rates: [[15, 8], [Infinity, 15]], min: 0 },
  "Home and Kitchen": flat(15),
  Jewelry: { rates: [[250, 20], [Infinity, 5]], by: "parts", kind: "accessory" },
  "Lawn and Garden": flat(15),
  "Lawn Mowers and Snow Throwers": { rates: [[500, 15], [Infinity, 8]] },
  Mattresses: flat(15),
  "Media - Books, DVD, Music, Software, Video": { ...flat(15), min: 0, noLowPrice: true },
  "Musical Instruments and AV Production": { ...flat(15), noLowPrice: true },
  "Office Products": flat(15),
  "Pet Products": flat(15),
  "Sports and Outdoors": flat(15),
  Tires: flat(10),
  "Tools and Home Improvement": flat(15),
  "Toys and Games": flat(15),
  "Video Game Consoles": { ...flat(8), min: 0 },
  "Video Games and Gaming Accessories": { ...flat(15), min: 0 },
  Watches: { rates: [[1500, 16], [Infinity, 3]], by: "parts", kind: "accessory" },
} satisfies Record<string, Category>;
export type CategoryName = keyof typeof CATEGORIES;

export function referralFee(price: number, name: CategoryName): number {
  const { rates, by, min = 0.3 }: Category = CATEGORIES[name];
  const fee =
    by === "parts"
      ? rates.reduce((sum, [max, pct], i) => sum + (Math.max(0, Math.min(price, max) - (i ? rates[i - 1][0] : 0)) * pct) / 100, 0)
      : (price * rates.find(([max]) => price <= max)![1]) / 100;
  return Math.max(min, fee);
}

const FUEL = 1.035;
const DIM_DIVISOR = 139;
/** Tối đa: [lb, cạnh dài, cạnh giữa, cạnh ngắn] (inch) */
const TIERS: [Tier, number, number, number, number][] = [
  ["Small standard", 1, 15, 12, 0.75],
  ["Large standard", 20, 18, 14, 8],
  ["Small bulky", 50, 28, 24, 20],
  ["Medium bulky", 50, 37, 28, 20],
  ["Large bulky", 50, 52, 28, 28],
  ["Extra-large bulky", 50, 59, 33, 33],
];
/** [tối đa (oz), giá bán <$10, $10–$50, >$50] */
type Row = [number, number, number, number];
const SMALL: Row[] = [
  [2, 2.64, 3.75, 4.31], [4, 2.72, 3.78, 4.34], [6, 2.8, 3.92, 4.47], [8, 2.83, 3.97, 4.53],
  [10, 2.87, 4.06, 4.62], [12, 2.92, 4.16, 4.73], [14, 2.96, 4.3, 4.85], [16, 2.99, 4.32, 4.88],
];
const SMALL_APPAREL: Row[] = [
  [2, 2.83, 3.92, 4.54], [4, 2.85, 3.95, 4.57], [6, 2.9, 4.01, 4.62], [8, 3.03, 4.11, 4.72],
  [10, 3.17, 4.25, 4.74], [12, 3.27, 4.43, 4.92], [14, 3.38, 4.55, 5.03], [16, 3.48, 4.6, 5.08],
];
const LARGE: Row[] = [
  [4, 2.91, 3.79, 4.35], [8, 3.13, 4.01, 4.57], [12, 3.38, 4.26, 4.83], [16, 3.78, 4.67, 5.23],
  [20, 4.22, 5.19, 5.75], [24, 4.6, 5.57, 6.14], [28, 4.75, 5.72, 6.29], [32, 5.0, 5.98, 6.54],
  [36, 5.1, 6.08, 6.64], [40, 5.28, 6.26, 6.83], [44, 5.44, 6.42, 6.99], [48, 5.85, 6.85, 7.41],
];
const LARGE_APPAREL: Row[] = [
  [4, 3.53, 4.36, 4.93], [8, 3.74, 4.57, 5.13], [12, 3.96, 4.79, 5.35], [16, 4.42, 5.25, 5.81],
  [20, 5.13, 5.96, 6.52], [24, 5.3, 6.13, 6.69], [28, 5.4, 6.23, 6.8], [32, 5.51, 6.34, 6.91],
  [36, 5.87, 6.7, 7.26], [40, 5.99, 6.82, 7.38], [44, 6.04, 6.87, 7.44], [48, 6.17, 7.0, 7.57],
];
/** Trên 3 lb: giá nền + tiền mỗi nấc (oz) */
const LARGE_OVER = { base: [6.15, 7.16, 7.73], stepOz: 4, step: 0.08 };
const LARGE_APPAREL_OVER = { base: [6.24, 7.07, 7.64], stepOz: 8, step: 0.16 };
const BULKY: Partial<Record<Tier, [number, number, number]>> = {
  "Small bulky": [6.73, 7.51, 7.51],
  "Medium bulky": [6.88, 7.66, 7.66],
  "Large bulky": [9.09, 9.88, 9.88],
  "Extra-large bulky": [9.31, 10.09, 10.09],
};
const BULKY_PER_LB = 0.39;
/** Phí chia kho cao nhất: [tối đa (lb), USD/cái] */
const PLACEMENT: Record<"small" | "large" | "bulky" | "bigBulky", [number, number][]> = {
  small: [[0.5, 0.32], [1, 0.32]],
  large: [[0.75, 0.4], [1.5, 0.5], [3, 0.6], [5, 0.76], [7, 0.98], [10, 1.2], [15, 1.5], [20, 1.9]],
  bulky: [[5, 1.6], [12, 2.4], [28, 3.5], [42, 4.95], [50, 5.95]],
  bigBulky: [[5, 1.8], [12, 2.9], [28, 4.1], [42, 5.6], [50, 6.5]],
};

const EPS = 1e-9;
const steps = (over: number, size: number) => Math.max(0, Math.ceil(over / size - EPS));

export interface PhoiSize {
  tier: Tier | null;
  cuft: number;
  /** Cân nặng tính phí (lb): số lớn hơn giữa cân thật và cân quy đổi theo kích thước; Small standard dùng cân thật */
  shipLb: number;
}

export function sizeOf(sidesIn: [number, number, number], unitLb: number): PhoiSize {
  const [long, mid, short] = [...sidesIn].sort((a, b) => b - a);
  const cubic = long * mid * short;
  const greater = Math.max(unitLb, cubic / DIM_DIVISOR);
  const girth = long + 2 * (mid + short);
  const found = TIERS.find(([name, lb, l, m, s]) => greater <= lb + EPS && long <= l + EPS && mid <= m + EPS && short <= s + EPS && (name.endsWith("standard") || girth <= 130 + EPS));
  const tier = found?.[0] ?? null;
  // Hàng Bulky mỏng hoặc hẹp: Amazon tính cân quy đổi như rộng và cao ít nhất 2 inch
  const bulkyLb = Math.max(unitLb, (long * Math.max(mid, 2) * Math.max(short, 2)) / DIM_DIVISOR);
  const shipLb = tier === "Small standard" ? unitLb : tier?.endsWith("bulky") ? bulkyLb : greater;
  return { tier, cuft: cubic / 1728, shipLb };
}

export function fulfillmentFee({ tier, shipLb }: PhoiSize, price: number, name: CategoryName): number | null {
  if (!tier) return null;
  const { kind, noLowPrice }: Category = CATEGORIES[name];
  const band = price < 10 && !noLowPrice ? 0 : price <= 50 ? 1 : 2;
  const bulky = BULKY[tier];
  if (bulky) return (bulky[band] + BULKY_PER_LB * steps(shipLb - 1, 1)) * FUEL;
  const apparel = kind === "apparel";
  const oz = shipLb * 16;
  const rows = tier === "Small standard" ? (apparel ? SMALL_APPAREL : SMALL) : apparel ? LARGE_APPAREL : LARGE;
  const row = rows.find(([max]) => oz <= max + 1e-6);
  if (row) return row[band + 1] * FUEL;
  const over = apparel ? LARGE_APPAREL_OVER : LARGE_OVER;
  return (over.base[band] + over.step * steps(oz - 48, over.stepOz)) * FUEL;
}

export function placementFee({ tier, shipLb }: PhoiSize): number | null {
  if (!tier) return null;
  const card = tier === "Small standard" ? "small" : tier === "Large standard" ? "large" : tier === "Small bulky" || tier === "Medium bulky" ? "bulky" : "bigBulky";
  return PLACEMENT[card].find(([max]) => shipLb <= max + EPS)?.[1] ?? null;
}

export interface EstimateInput {
  sidesIn: [number, number, number];
  unitLb: number;
  price: number;
  /** Giá vốn 1 cái đã về kho; null = chưa nhập */
  baseCost: number | null;
  days: number;
  start: string;
  category: CategoryName;
}
/** Mọi số là USD / 1 cái */
export interface Estimate {
  size: PhoiSize;
  baseCost: number | null;
  referral: number;
  fulfillment: number;
  placement: number;
  /** Lưu kho theo giá thường */
  storage: number;
  /** Phần thu thêm từ ngày 181 */
  aged: number;
  /** Tổng các khoản đang có số; chưa nhập giá vốn thì chưa gồm giá vốn */
  total: number;
  /** null khi chưa nhập giá vốn */
  left: number | null;
  removal: number;
  /** Phí xử lý thanh lý, đã trừ trong liquidation */
  liquidationFee: number;
  liquidation: number;
}

/** null khi hàng quá cỡ (Oversize): chưa có trong bảng giá của app */
export function estimatePhoi(input: EstimateInput): Estimate | null {
  const size = sizeOf(input.sidesIn, input.unitLb);
  const fulfillment = fulfillmentFee(size, input.price, input.category);
  const placement = placementFee(size);
  const standard = size.tier?.endsWith("standard") ?? false;
  const dispose = disposalFees(size.shipLb, standard ? "Standard-Size" : "Bulky");
  if (fulfillment == null || placement == null || !dispose) return null;
  const { kind }: Category = CATEGORIES[input.category];
  const held = storageCost({ units: 1, age: 0, volume: size.cuft, start: input.start, days: input.days, bulky: !standard, lowAged: kind != null });
  const referral = referralFee(input.price, input.category);
  const total = (input.baseCost ?? 0) + referral + fulfillment + placement + held.storage + held.aged;
  return {
    size, baseCost: input.baseCost, referral, fulfillment, placement, storage: held.storage, aged: held.aged, total,
    left: input.baseCost == null ? null : input.price - total,
    removal: dispose.removal,
    liquidationFee: dispose.liquidation,
    liquidation: liquidationNet(input.price, dispose.liquidation) ?? -dispose.liquidation,
  };
}
