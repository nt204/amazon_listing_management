// Phí removal và liquidation (thanh lý) FBA cho 1 cái, theo bảng giá Amazon (Seller Central, chụp 28/12/2026).
// Cân nặng + size tier: báo cáo Monthly Storage Fees (bảng accounting_product_weights).
// Đối chiếu removal với phí thu thật trong 44/54 dòng Removal Order Detail năm 2026; phần lệch chủ yếu là giá cũ của tháng 1.

interface Rate {
  /** Cân nặng tối đa (lb) của bậc */
  upTo: number;
  removal: number;
  liquidation: number;
}
interface RateCard {
  steps: Rate[];
  over: { from: number; removal: number; removalPerLb: number; liquidation: number; liquidationPerLb: number };
}

const STANDARD: RateCard = {
  steps: [
    { upTo: 0.5, removal: 0.84, liquidation: 0.25 },
    { upTo: 1, removal: 1.53, liquidation: 0.3 },
    { upTo: 2, removal: 2.27, liquidation: 0.35 },
  ],
  over: { from: 2, removal: 2.89, removalPerLb: 1.06, liquidation: 0.4, liquidationPerLb: 0.2 },
};
const OVERSIZE: RateCard = {
  steps: [
    { upTo: 1, removal: 3.12, liquidation: 0.6 },
    { upTo: 2, removal: 4.3, liquidation: 0.7 },
    { upTo: 4, removal: 6.36, liquidation: 0.9 },
    { upTo: 10, removal: 10.04, liquidation: 1.45 },
  ],
  over: { from: 10, removal: 14.32, removalPerLb: 1.06, liquidation: 1.9, liquidationPerLb: 0.2 },
};

export interface DisposalFees {
  removal: number;
  /** Chỉ phí xử lý; 15% trên tiền thu hồi tính ở liquidationNet */
  liquidation: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** null khi thiếu cân nặng / size tier — không đoán */
export function disposalFees(weightLb: number | null, sizeTier: string | null): DisposalFees | null {
  if (weightLb == null || !(weightLb > 0) || !sizeTier) return null;
  const card = /standard/i.test(sizeTier) ? STANDARD : OVERSIZE;
  const step = card.steps.find((s) => weightLb <= s.upTo);
  if (step) return { removal: step.removal, liquidation: step.liquidation };
  // Trên bậc cuối Amazon làm tròn lên nguyên pound
  const extra = Math.ceil(weightLb) - card.over.from;
  return {
    removal: cents(card.over.removal + card.over.removalPerLb * extra),
    liquidation: cents(card.over.liquidation + card.over.liquidationPerLb * extra),
  };
}

/** Tiền bán thanh lý ước bằng 5% giá bán (kế toán chốt 28/12/2026; thu hồi thật T1–T11/2026: 5,9% giá bán trên 170 SKU) */
const LIQUIDATION_RECOVERY_RATE = 0.05;
/** Amazon thu 15% trên tiền bán thanh lý */
const LIQUIDATION_REFERRAL_RATE = 0.15;

/** Tiền còn lại khi thanh lý 1 cái = 5% giá bán − 15% của số đó − phí xử lý; âm = lỗ. null khi thiếu giá bán */
export function liquidationNet(price: number | null, processingFee: number): number | null {
  if (price == null || !(price > 0)) return null;
  return price * LIQUIDATION_RECOVERY_RATE * (1 - LIQUIDATION_REFERRAL_RATE) - processingFee;
}
