// Đổi dữ liệu Meta Insights sang dòng ads theo ngày (thuần, test được).
export interface MetaInsight {
  campaign_name: string;
  date_start: string;
  spend: string;
  action_values?: { action_type: string; value: string }[];
}
export interface AdRow { day: string; campaign: string; spend: number; revenue: number }

/** Meta liệt kê cùng một đơn mua dưới nhiều action_type (purchase, pixel, web…): chỉ lấy một loại, không cộng. */
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];
export function purchaseValue(values: MetaInsight["action_values"]): number {
  for (const type of PURCHASE_TYPES) {
    const hit = values?.find((v) => v.action_type === type);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}

const cents = (v: number) => Math.round(v * 100) / 100;

/** Gộp các campaign trùng tên trong ngày (kể cả ở hai tài khoản), bỏ dòng không có tiền. */
export function mergeAdRows(rows: MetaInsight[]): AdRow[] {
  const out = new Map<string, AdRow>();
  for (const r of rows) {
    const campaign = r.campaign_name.trim();
    const key = `${r.date_start}|${campaign}`;
    const row = out.get(key) ?? { day: r.date_start, campaign, spend: 0, revenue: 0 };
    row.spend = cents(row.spend + Number(r.spend || 0));
    row.revenue = cents(row.revenue + purchaseValue(r.action_values));
    out.set(key, row);
  }
  return [...out.values()].filter((r) => r.spend || r.revenue);
}

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Chia `days` ngày gần nhất thành các đoạn 30 ngày liền nhau, cũ trước. */
export function chunkRanges(now: Date, days: number, size = 30): { since: string; until: string }[] {
  const today = Date.parse(iso(now.getTime()));
  const out: { since: string; until: string }[] = [];
  for (let from = today - (days - 1) * DAY_MS; from <= today; from += size * DAY_MS) {
    out.push({ since: iso(from), until: iso(Math.min(today, from + (size - 1) * DAY_MS)) });
  }
  return out;
}
