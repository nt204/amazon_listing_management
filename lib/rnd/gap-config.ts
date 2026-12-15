// Mọi ngưỡng của AI R&D (lib/rnd/gap-scout*.ts) — tách riêng cho 3 luồng, có 3 bộ dựng sẵn để thử nghiệm.
// Chưa bộ nào là chuẩn chính thức (16/12/2026): chạy so sánh trên dữ liệu server rồi mới chốt.
// Lượt chạy lưu nguyên bộ ngưỡng đã dùng (rnd_gap_runs.options) để truy lại.

/** Chuyển phôi: chủ đề bán tốt trên phôi khác → đưa sang phôi đích còn trống. */
export interface TransferConfig {
  /** Chỉ tính listing lên kệ ≤ chừng này ngày làm căn cứ ngách / phôi; null = mọi tuổi. */
  maxAgeDays: number | null;
  minNicheSales: number;
  minNicheAsins: number;
  /** Phôi đích phải có ≥ chừng này mẫu trên thị trường (phôi đang bán được). */
  minPhoiAsins: number;
  /** Chủ đề phải bán tốt (≥ provenPhoiMinSales/tháng) trên ≥ minProvenPhoi phôi. */
  minProvenPhoi: number;
  provenPhoiMinSales: number;
  /** Phôi đích có ≤ chừng này mẫu của chủ đề (tính cả tên gần, mọi tuổi) thì còn trống. */
  maxCellAsins: number;
  maxPerNiche: number;
  /** "Có căn cứ" khi ≥ confidentMinBoth chủ đề bán tốt trên cả phôi gốc lẫn đích và tỷ lệ ≥ confidentMinRate. */
  confidentMinBoth: number;
  confidentMinRate: number;
  /**
   * Chặn "không tương thích" chỉ khi đủ thống kê: phôi gốc có ≥ incompatibleMinBase chủ đề bán tốt và cận trên
   * khoảng tin cậy 95% (Wilson) của tỷ lệ vẫn ≤ incompatibleMaxRate.
   */
  incompatibleMinBase: number;
  incompatibleMaxRate: number;
}

/** Đào sâu: cặp chủ đề × phôi đang bán → art mới trên đúng cặp đó. */
export interface DeepenConfig {
  /** null = không giới hạn tuổi listing (mẫu cũ vẫn bán là bằng chứng design còn sống). */
  maxAgeDays: number | null;
  minNicheSales: number;
  minNicheAsins: number;
  minCellAsins: number;
  minCellSales: number;
  /** Cần ≥ minStrongAsins mẫu trên phôi đó bán ≥ strongSales đơn/tháng (không chỉ một mẫu gánh cả ô). */
  minStrongAsins: number;
  strongSales: number;
  maxPerNiche: number;
}

/** Mới nổi: mẫu mới ra đã bán nhanh. */
export interface EmergingConfig {
  maxHitAgeDays: number;
  minHitSales: number;
  /** Phần số bán của ô đến từ mẫu mới; 0 = không yêu cầu. */
  minShare: number;
  maxPerNiche: number;
}

/** Công thức chấm điểm riêng từng luồng: điểm = số dự kiến × cầu tìm kiếm × đà [÷ (1 + số mẫu đã có)]. */
export interface FlowScoreConfig {
  /** Keyword ngách dưới mức này → nhân lowSearchFactor (điểm cộng/trừ, KHÔNG loại). */
  minSearchVolume: number;
  lowSearchFactor: number;
  /** 0 = bỏ qua đà 14 ngày; 1 = đà ±50% đổi điểm ±50%. Chỉ tính cho chủ đề quanh năm. */
  momentumWeight: number;
  /** Chia điểm cho (1 + số mẫu đã có trên ô). */
  crowdPenalty: boolean;
}

export interface XrayConfig {
  /** Số mẫu tra Xray mỗi ý tưởng. */
  perIdea: number;
  /** Lượt Xray mới tối đa mỗi lượt chạy. */
  budget: number;
  /** Cần ≥ chừng này mẫu có số Xray mới coi là đã đối chiếu. */
  minChecked: number;
  /** Số Xray / nhãn "bought in past month" có sẵn chỉ dùng khi ghi nhận trong chừng này ngày. */
  freshDays: number;
  /** Tối đa chừng này mẫu đối chiếu mỗi ý tưởng (ưu tiên Xray, rồi bought; gần mức giữa trước). */
  maxPairs: number;
}

export interface SeasonConfig {
  leadDays: number;
  prepareWindowDays: number;
  /** Đỉnh / trung bình 12 tháng ≥ mức này là theo mùa. */
  peakToMean: number;
  /** Chủ đề quanh năm mà số bán 14 ngày giảm ≤ mức này (%) → nhãn Theo dõi. */
  momentumDropPct: number;
}

export interface ScoutConfig {
  /** Lấy ASIN quét trong chừng này ngày. */
  days: number;
  /** Số ý tưởng đem kiểm chứng H10 và số gợi ý cuối. */
  verify: number;
  /** Suất kiểm chứng: tối đa chừng này cặp mỗi chủ đề (chia đều 3 luồng, ngách lớn không chiếm hết). */
  verifyPerNiche: number;
  top: number;
  /** Số ý tưởng tối đa mỗi luồng trước khi kiểm chứng. */
  limit: number;
  /** Danh sách cuối: tối đa chừng này gợi ý mỗi chủ đề / mỗi phôi (đỡ lặp). */
  perNicheFinal: number;
  perPhoiFinal: number;
  /** Số keyword cặp ghép tra Magnet mới tối đa mỗi lượt. */
  comboMagnetBudget: number;
  transfer: TransferConfig;
  deepen: DeepenConfig;
  emerging: EmergingConfig;
  score: { transfer: FlowScoreConfig; deepen: FlowScoreConfig; emerging: FlowScoreConfig };
  xray: XrayConfig;
  season: SeasonConfig;
}

export type ScoutPreset = "wide" | "balanced" | "strict";
export const PRESET_VI: Record<ScoutPreset, string> = { wide: "Bắt sóng rộng", balanced: "Cân bằng", strict: "Khắt khe" };

const BALANCED: ScoutConfig = {
  days: 60,
  verify: 100,
  verifyPerNiche: 2,
  top: 30,
  limit: 2000,
  perNicheFinal: 2,
  perPhoiFinal: 3,
  comboMagnetBudget: 60,
  transfer: {
    maxAgeDays: 365, minNicheSales: 1500, minNicheAsins: 5, minPhoiAsins: 50, minProvenPhoi: 2, provenPhoiMinSales: 300,
    maxCellAsins: 3, maxPerNiche: 2, confidentMinBoth: 3, confidentMinRate: 0.2, incompatibleMinBase: 20, incompatibleMaxRate: 0.1,
  },
  deepen: { maxAgeDays: null, minNicheSales: 1000, minNicheAsins: 5, minCellAsins: 3, minCellSales: 300, minStrongAsins: 2, strongSales: 50, maxPerNiche: 2 },
  emerging: { maxHitAgeDays: 90, minHitSales: 200, minShare: 0, maxPerNiche: 1 },
  score: {
    transfer: { minSearchVolume: 300, lowSearchFactor: 0.6, momentumWeight: 1, crowdPenalty: true },
    deepen: { minSearchVolume: 300, lowSearchFactor: 0.8, momentumWeight: 1, crowdPenalty: false },
    emerging: { minSearchVolume: 100, lowSearchFactor: 0.8, momentumWeight: 0.5, crowdPenalty: false },
  },
  xray: { perIdea: 5, budget: 500, minChecked: 2, freshDays: 7, maxPairs: 10 },
  season: { leadDays: 35, prepareWindowDays: 120, peakToMean: 2.5, momentumDropPct: -30 },
};

const PRESETS: Record<ScoutPreset, ScoutConfig> = {
  balanced: BALANCED,
  wide: {
    ...BALANCED,
    transfer: { ...BALANCED.transfer, maxAgeDays: 730, minNicheSales: 800, minNicheAsins: 3, minPhoiAsins: 30, maxCellAsins: 3, maxPerNiche: 3, incompatibleMinBase: 30, incompatibleMaxRate: 0.05 },
    deepen: { ...BALANCED.deepen, minNicheSales: 500, minNicheAsins: 3, minCellAsins: 2, minCellSales: 200, maxPerNiche: 3 },
    emerging: { ...BALANCED.emerging, maxHitAgeDays: 120, minHitSales: 100 },
    score: {
      transfer: { ...BALANCED.score.transfer, lowSearchFactor: 0.8 },
      deepen: { ...BALANCED.score.deepen, lowSearchFactor: 1 },
      emerging: { ...BALANCED.score.emerging, lowSearchFactor: 1 },
    },
  },
  strict: {
    ...BALANCED,
    transfer: { ...BALANCED.transfer, minNicheSales: 3000, minNicheAsins: 8, minPhoiAsins: 80, maxCellAsins: 1, confidentMinBoth: 5, confidentMinRate: 0.3, incompatibleMinBase: 15, incompatibleMaxRate: 0.15 },
    deepen: { ...BALANCED.deepen, maxAgeDays: 730, minNicheSales: 2000, minNicheAsins: 8, minCellAsins: 4, minCellSales: 500 },
    emerging: { ...BALANCED.emerging, maxHitAgeDays: 60, minHitSales: 300, minShare: 0.3 },
    score: {
      transfer: { ...BALANCED.score.transfer, minSearchVolume: 500, lowSearchFactor: 0.4 },
      deepen: { ...BALANCED.score.deepen, minSearchVolume: 500, lowSearchFactor: 0.6 },
      emerging: { ...BALANCED.score.emerging, minSearchVolume: 300, lowSearchFactor: 0.6 },
    },
    xray: { ...BALANCED.xray, minChecked: 3 },
  },
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object | null ? DeepPartial<NonNullable<T[K]>> | T[K] : T[K] };

function merge<T>(base: T, over: DeepPartial<T> | undefined): T {
  if (!over) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    const b = out[k];
    out[k] = b && typeof b === "object" && v && typeof v === "object" && !Array.isArray(v) ? merge(b, v as DeepPartial<typeof b>) : v;
  }
  return out as T;
}

/** Bộ ngưỡng của một lượt: bộ dựng sẵn (mặc định Cân bằng) + phần ghi đè. */
export function resolveScoutConfig(preset: ScoutPreset = "balanced", overrides?: DeepPartial<ScoutConfig>): ScoutConfig {
  return merge(structuredClone(PRESETS[preset] ?? BALANCED), overrides);
}

export const isScoutPreset = (v: unknown): v is ScoutPreset => v === "wide" || v === "balanced" || v === "strict";
