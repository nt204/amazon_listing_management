/** Các khoảng tuổi hàng trong báo cáo FBA Inventory của Amazon (report = tên cột trong file). */

/** Số cái theo tuổi hàng */
export const AGE_BUCKETS = [
  { key: "age_0_90", report: "inv-age-0-to-90-days", label: "0–90" },
  { key: "age_91_180", report: "inv-age-91-to-180-days", label: "91–180" },
  { key: "age_181_270", report: "inv-age-181-to-270-days", label: "181–270" },
  { key: "age_271_365", report: "inv-age-271-to-365-days", label: "271–365" },
  { key: "age_366_455", report: "inv-age-366-to-455-days", label: "366–455" },
  { key: "age_456_plus", report: "inv-age-456-plus-days", label: "456+" },
] as const;

/** Phụ phí tồn kho lâu (Aged Inventory Surcharge). rate = bảng giá Amazon từ 16/01/2026, chỉ để chú thích, không dùng để tính. */
export const AIS_BUCKETS = [
  { key: "ais_181_210", report: "estimated-ais-181-210-days", label: "181–210", rate: "$0.50/cu.ft" },
  { key: "ais_211_240", report: "estimated-ais-211-240-days", label: "211–240", rate: "$1.00/cu.ft" },
  { key: "ais_241_270", report: "estimated-ais-241-270-days", label: "241–270", rate: "$1.50/cu.ft" },
  { key: "ais_271_300", report: "estimated-ais-271-300-days", label: "271–300", rate: "$5.45/cu.ft" },
  { key: "ais_301_330", report: "estimated-ais-301-330-days", label: "301–330", rate: "$5.70/cu.ft" },
  { key: "ais_331_365", report: "estimated-ais-331-365-days", label: "331–365", rate: "$5.90/cu.ft" },
  { key: "ais_366_455", report: "estimated-ais-366-455-days", label: "366–455", rate: "$6.90/cu.ft (ít nhất $0.30/cái)" },
  { key: "ais_456_plus", report: "estimated-ais-456-plus-days", label: "456+", rate: "$7.90/cu.ft (ít nhất $0.35/cái)" },
] as const;

type Bucket = { key: string; report: string; label: string };
export type AgeUnits = Record<(typeof AGE_BUCKETS)[number]["key"], number | null>;
export type AisBuckets = Record<(typeof AIS_BUCKETS)[number]["key"], number | null>;

export function mapBuckets<K extends string>(
  buckets: readonly { key: K; report: string; label: string }[],
  value: (key: K) => number | null,
): Record<K, number | null> {
  return Object.fromEntries(buckets.map((b) => [b.key, value(b.key)])) as Record<K, number | null>;
}

/** Cộng các số có thật; null khi không có số nào (file để trống) */
export function sumKnown(values: (number | null | undefined)[]): number | null {
  const known = values.filter((v): v is number => v != null);
  return known.length ? known.reduce((s, v) => s + v, 0) : null;
}

/** Các dòng "khoảng ngày: số" của một ô — chỉ khoảng khác 0; file ghi toàn 0 → một dòng "0"; file để trống → không dòng nào */
export function bucketLines(buckets: readonly Bucket[], row: object, format: (n: number) => string): { label: string; value: string }[] {
  const values = row as Record<string, number | null | undefined>;
  const known = buckets.filter((b) => values[b.key] != null);
  if (!known.length) return [];
  const lines = known.filter((b) => values[b.key] !== 0).map((b) => ({ label: b.label, value: format(values[b.key]!) }));
  return lines.length ? lines : [{ label: "", value: format(0) }];
}
