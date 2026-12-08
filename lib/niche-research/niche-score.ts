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
 * Ngưỡng chấm điểm — người dùng chỉnh được ở Bộ lọc → "Cách chấm Đánh giá" (nhớ theo trình duyệt).
 * Mặc định 08/12/2026 theo phân bố production (1.315 ngách ornament):
 *  - Quy mô: 1/3 ngách dưới ~600, 1/3 trên ~16.600 bán/tháng POD → Lớn ≥ 15.000, Nhỏ < 1.000.
 *  - Tiêu chí: Tốt ≈ 1/3 ngách dễ vào nhất, Kém ≈ 1/3 khó nhất.
 */
export interface ScoreRules {
  /** Top 3 ASIN chiếm % doanh số — thấp là tốt. */
  top3: { good: number; ok: number };
  /** Review trung vị của top 10 — thấp là tốt. */
  reviews: { good: number; ok: number };
  /** % ASIN mới nổi — cao là tốt. */
  fresh: { good: number; ok: number };
  /** Xu hướng % so lần quét trước — cao là tốt. */
  trend: { good: number; ok: number };
  /** Bán/tháng POD: Lớn ≥ sizeLarge, Nhỏ < sizeMid. */
  sizeLarge: number;
  sizeMid: number;
  /** Ngách Nhỏ thì tối đa Trung bình. */
  capSmall: boolean;
}
export const DEFAULT_SCORE_RULES: ScoreRules = {
  top3: { good: 45, ok: 80 },
  reviews: { good: 25, ok: 90 },
  fresh: { good: 25, ok: 8 },
  trend: { good: 10, ok: -10 },
  sizeLarge: 15_000,
  sizeMid: 1_000,
  capSmall: true,
};

/** Đọc cấu hình đã lưu (thiếu / sai trường nào thì lấy mặc định trường đó). */
export function normalizeScoreRules(raw: unknown): ScoreRules {
  const d = DEFAULT_SCORE_RULES;
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof ScoreRules, unknown>>;
  const n = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const pair = (v: unknown, fallback: { good: number; ok: number }) => {
    const o = (v && typeof v === "object" ? v : {}) as { good?: unknown; ok?: unknown };
    return { good: n(o.good, fallback.good), ok: n(o.ok, fallback.ok) };
  };
  return {
    top3: pair(r.top3, d.top3),
    reviews: pair(r.reviews, d.reviews),
    fresh: pair(r.fresh, d.fresh),
    trend: pair(r.trend, d.trend),
    sizeLarge: n(r.sizeLarge, d.sizeLarge),
    sizeMid: n(r.sizeMid, d.sizeMid),
    capSmall: typeof r.capSmall === "boolean" ? r.capSmall : d.capSmall,
  };
}

const nf = (v: number) => v.toLocaleString("en-US");
const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");
/** Câu mô tả ngưỡng từng tiêu chí (hiện khi rê chuột vào nhãn và trong nút "?"). */
export function ruleText(rules: ScoreRules): Record<"top3" | "reviews" | "fresh" | "trend", string> {
  return {
    top3: `Tốt ≤ ${rules.top3.good}%, Trung bình ≤ ${rules.top3.ok}%, trên ${rules.top3.ok}% là Kém`,
    reviews: `Tốt ≤ ${nf(rules.reviews.good)}, Trung bình ≤ ${nf(rules.reviews.ok)}, trên ${nf(rules.reviews.ok)} là Kém`,
    fresh: `Tốt ≥ ${rules.fresh.good}%, Trung bình ≥ ${rules.fresh.ok}%, dưới ${rules.fresh.ok}% là Kém`,
    trend: `Tốt ≥ ${signed(rules.trend.good)}%, Trung bình ≥ ${signed(rules.trend.ok)}%, thấp hơn là Kém`,
  };
}

export type SizeTier = "large" | "mid" | "small";
export function sizeTierOf(podSales: number | null | undefined, rules: ScoreRules = DEFAULT_SCORE_RULES): SizeTier | null {
  if (podSales == null) return null;
  return podSales >= rules.sizeLarge ? "large" : podSales >= rules.sizeMid ? "mid" : "small";
}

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

export function evaluateNiche(
  summary: RunSummary | null,
  trend: number | null,
  rules: ScoreRules = DEFAULT_SCORE_RULES,
): NicheVerdict | null {
  if (!summary) return null;
  const text = ruleText(rules);
  const criteria: Criterion[] = [];
  const add = (id: string, label: string, value: number | null | undefined, display: string, rule: string, level: Level | null) => {
    if (value == null || level == null) return;
    criteria.push({ id, label, level, display, rule });
  };

  const top3 = summary.top3SharePct;
  add("top3", "Top 3 ASIN chiếm doanh số", top3, `${top3}%`, text.top3,
    top3 == null ? null : band(top3, rules.top3.good, rules.top3.ok, false));

  const reviews = summary.top10MedianReviews;
  add("reviews", "Review của top 10 (trung vị)", reviews, reviews?.toLocaleString("en-US") ?? "", text.reviews,
    reviews == null ? null : band(reviews, rules.reviews.good, rules.reviews.ok, false));

  const fresh = freshPct(summary);
  add("fresh", "Tỉ lệ ASIN mới nổi", fresh, `${fresh}% (${summary.newWinners} ASIN)`, text.fresh,
    fresh == null ? null : band(fresh, rules.fresh.good, rules.fresh.ok, true));

  add("trend", "Xu hướng so với lần quét trước", trend, trend == null ? "" : `${trend > 0 ? "+" : ""}${trend}%`, text.trend,
    trend == null ? null : band(trend, rules.trend.good, rules.trend.ok, true));

  if (criteria.length < MIN_CRITERIA) return null;
  const score = criteria.reduce((sum, c) => sum + POINTS[c.level], 0) / criteria.length;
  let level: Level = score >= 1.4 ? "good" : score >= 0.8 ? "ok" : "bad";
  // Ngách nhỏ thì dễ vào cũng không đáng làm → tối đa Trung bình
  let note: string | undefined;
  if (rules.capSmall && level === "good" && sizeTierOf(summary.podSales, rules) === "small") {
    level = "ok";
    note = `Ngách nhỏ (bán dưới ${nf(rules.sizeMid)}/tháng) nên tối đa Trung bình`;
  }
  return { level, score: Number(score.toFixed(2)), criteria, note };
}

export const LEVEL_LABEL: Record<Level, string> = { good: "Tốt", ok: "Trung bình", bad: "Kém" };
