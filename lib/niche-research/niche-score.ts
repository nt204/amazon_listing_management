// Đánh giá nhanh một ngách (Tốt / Trung bình / Kém) = ĐỘ DỄ VÀO NGÁCH, để R&D khỏi phải đọc hàng chục cột.
// Quy mô (ngách lớn / vừa / nhỏ) là nhãn riêng (SIZE_TIERS) — không tính vào điểm, chỉ chặn ngách quá nhỏ.
//
// Ngưỡng 08/12/2026 lấy theo phân bố thật trên production (1.315 ngách ornament): Tốt ≈ 1/3 ngách dễ vào nhất,
// Kém ≈ 1/3 khó nhất. Bản trước (nhu cầu ≥ 500, mới nổi ≥ 2…) gần như ngách nào cũng ra "Tốt".
// VẪN LÀ GIẢ THUYẾT: cần đối chiếu với các SKU đã WIN / Hủy rồi chỉnh lại.
import type { RunSummary } from "./aggregate";

export type Level = "good" | "ok" | "bad";

export interface Criterion {
  id: string;
  label: string;
  level: Level;
  /** Giá trị hiển thị, vd "35%". */
  display: string;
  /** Ngưỡng đã dùng, để người đọc hiểu vì sao. */
  rule: string;
}

export interface NicheVerdict {
  level: Level;
  /** 0–2 (trung bình các tiêu chí có dữ liệu); dùng để sắp xếp. */
  score: number;
  criteria: Criterion[];
  /** Lý do nhãn bị hạ (vd ngách quá nhỏ), hiện trong khung giải thích. */
  note?: string;
}

const POINTS: Record<Level, number> = { good: 2, ok: 1, bad: 0 };
/** Cần ít nhất từng này tiêu chí có số liệu mới chấm (xu hướng thường trống vì ngách mới quét một lần). */
const MIN_CRITERIA = 2;

/**
 * Quy mô ngách theo Bán/tháng POD. Phân bố production 08/12/2026 (ornament): 1/3 ngách dưới ~600, 1/3 trên ~16.600,
 * trung vị ~4.850 → Lớn ≥ 15.000, Nhỏ < 1.000.
 */
export type SizeTier = "large" | "mid" | "small";
export const SIZE_LARGE_MIN = 15_000;
export const SIZE_MID_MIN = 1_000;
export function sizeTierOf(podSales: number | null | undefined): SizeTier | null {
  if (podSales == null) return null;
  return podSales >= SIZE_LARGE_MIN ? "large" : podSales >= SIZE_MID_MIN ? "mid" : "small";
}

/** Ngưỡng từng tiêu chí — dùng chung cho cách chấm và bảng giải thích (dấu "?"). */
export const SCORE_RULES = {
  top3: { good: 45, ok: 80, rule: "Tốt ≤ 45%, Trung bình ≤ 80%, trên 80% là Kém" },
  reviews: { good: 25, ok: 90, rule: "Tốt ≤ 25, Trung bình ≤ 90, trên 90 là Kém" },
  fresh: { good: 25, ok: 8, rule: "Tốt ≥ 25%, Trung bình ≥ 8%, dưới 8% là Kém" },
  trend: { good: 10, ok: -10, rule: "Tốt ≥ +10%, Trung bình ≥ −10%, giảm hơn 10% là Kém" },
} as const;

/** % đổi Bán/tháng POD so với lần quét trước; null nếu chưa có lần trước hoặc lần trước bằng 0. */
export function trendPct(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current == null || previous == null || previous <= 0) return null;
  return Math.round((100 * (current - previous)) / previous);
}

function band(value: number, goodAt: number, okAt: number, higherIsBetter: boolean): Level {
  if (higherIsBetter) return value >= goodAt ? "good" : value >= okAt ? "ok" : "bad";
  return value <= goodAt ? "good" : value <= okAt ? "ok" : "bad";
}

/** % ASIN (tính theo ASIN cha) là hàng mới lên kệ đã bán được — người mới còn chen vào được không. */
export function freshPct(summary: RunSummary): number | null {
  const total = summary.points?.length ?? summary.asinCount;
  if (!total || summary.newWinners == null) return null;
  return Math.round((100 * summary.newWinners) / total);
}

export function evaluateNiche(summary: RunSummary | null, trend: number | null): NicheVerdict | null {
  if (!summary) return null;
  const criteria: Criterion[] = [];
  const add = (id: string, label: string, value: number | null | undefined, display: string, rule: string, level: Level | null) => {
    if (value == null || level == null) return;
    criteria.push({ id, label, level, display, rule });
  };

  const top3 = summary.top3SharePct;
  add("top3", "Top 3 ASIN chiếm doanh số", top3, `${top3}%`, SCORE_RULES.top3.rule,
    top3 == null ? null : band(top3, SCORE_RULES.top3.good, SCORE_RULES.top3.ok, false));

  const reviews = summary.top10MedianReviews;
  add("reviews", "Review của top 10 (trung vị)", reviews, reviews?.toLocaleString("en-US") ?? "", SCORE_RULES.reviews.rule,
    reviews == null ? null : band(reviews, SCORE_RULES.reviews.good, SCORE_RULES.reviews.ok, false));

  const fresh = freshPct(summary);
  add("fresh", "Tỉ lệ ASIN mới nổi", fresh, `${fresh}% (${summary.newWinners} ASIN)`, SCORE_RULES.fresh.rule,
    fresh == null ? null : band(fresh, SCORE_RULES.fresh.good, SCORE_RULES.fresh.ok, true));

  add("trend", "Xu hướng so với lần quét trước", trend, trend == null ? "" : `${trend > 0 ? "+" : ""}${trend}%`, SCORE_RULES.trend.rule,
    trend == null ? null : band(trend, SCORE_RULES.trend.good, SCORE_RULES.trend.ok, true));

  if (criteria.length < MIN_CRITERIA) return null;
  const score = criteria.reduce((sum, c) => sum + POINTS[c.level], 0) / criteria.length;
  let level: Level = score >= 1.4 ? "good" : score >= 0.8 ? "ok" : "bad";
  // Ngách nhỏ thì dễ vào cũng không đáng làm → tối đa Trung bình
  let note: string | undefined;
  if (level === "good" && sizeTierOf(summary.podSales) === "small") {
    level = "ok";
    note = `Ngách nhỏ (bán dưới ${SIZE_MID_MIN.toLocaleString("en-US")}/tháng) nên tối đa Trung bình`;
  }
  return { level, score: Number(score.toFixed(2)), criteria, note };
}

export const LEVEL_LABEL: Record<Level, string> = { good: "Tốt", ok: "Trung bình", bad: "Kém" };
