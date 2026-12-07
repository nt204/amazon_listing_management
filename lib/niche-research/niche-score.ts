// Đánh giá nhanh một ngách (Tốt / Trung bình / Kém) từ số liệu tóm tắt, để R&D khỏi phải đọc hàng chục cột.
// NGƯỠNG DƯỚI ĐÂY LÀ GIẢ THUYẾT BAN ĐẦU, chưa kiểm chứng: cần đối chiếu với các SKU đã WIN / Hủy rồi chỉnh lại.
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
}

const POINTS: Record<Level, number> = { good: 2, ok: 1, bad: 0 };
const MIN_CRITERIA = 3;

/** % đổi Bán/tháng POD so với lần quét trước; null nếu chưa có lần trước hoặc lần trước bằng 0. */
export function trendPct(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current == null || previous == null || previous <= 0) return null;
  return Math.round((100 * (current - previous)) / previous);
}

function band(value: number, goodAt: number, okAt: number, higherIsBetter: boolean): Level {
  if (higherIsBetter) return value >= goodAt ? "good" : value >= okAt ? "ok" : "bad";
  return value <= goodAt ? "good" : value <= okAt ? "ok" : "bad";
}

export function evaluateNiche(summary: RunSummary | null, trend: number | null): NicheVerdict | null {
  if (!summary) return null;
  const criteria: Criterion[] = [];
  const add = (id: string, label: string, value: number | null | undefined, display: string, rule: string, level: Level | null) => {
    if (value == null || level == null) return;
    criteria.push({ id, label, level, display, rule });
  };

  const sales = summary.podSales;
  add("demand", "Nhu cầu (bán/tháng POD)", sales, sales?.toLocaleString("en-US") ?? "", "Tốt ≥ 500, Trung bình ≥ 150", sales == null ? null : band(sales, 500, 150, true));

  const top3 = summary.top3SharePct;
  add("top3", "Top 3 chiếm doanh số", top3, `${top3}%`, "Tốt ≤ 40%, Trung bình ≤ 60%", top3 == null ? null : band(top3, 40, 60, false));

  const reviews = summary.top10MedianReviews;
  add("reviews", "Review top 10 (trung vị)", reviews, reviews?.toLocaleString("en-US") ?? "", "Tốt ≤ 300, Trung bình ≤ 1.500", reviews == null ? null : band(reviews, 300, 1500, false));

  const fresh = summary.newWinners;
  add("fresh", "Người mới vào được (Mới nổi)", fresh, String(fresh), "Tốt ≥ 2, Trung bình = 1", fresh == null ? null : fresh >= 2 ? "good" : fresh === 1 ? "ok" : "bad");

  add("trend", "Xu hướng so với lần quét trước", trend, trend == null ? "" : `${trend > 0 ? "+" : ""}${trend}%`, "Tốt ≥ +10%, Trung bình ≥ −10%", trend == null ? null : band(trend, 10, -10, true));

  const off = summary.offTopicPct;
  add("offTopic", "ASIN lạc đề", off, `${off}%`, "Tốt ≤ 20%, Trung bình ≤ 40%", off == null ? null : band(off, 20, 40, false));

  if (criteria.length < MIN_CRITERIA) return null;
  const score = criteria.reduce((sum, c) => sum + POINTS[c.level], 0) / criteria.length;
  return { level: score >= 1.4 ? "good" : score >= 0.8 ? "ok" : "bad", score: Number(score.toFixed(2)), criteria };
}

export const LEVEL_LABEL: Record<Level, string> = { good: "Tốt", ok: "Trung bình", bad: "Kém" };
