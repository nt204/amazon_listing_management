// Thống kê yêu cầu quét theo người gửi (Ngách của tôi → Mọi người → Theo người). Thuần tính toán, chạy ở trình duyệt.
import type { ScanRequestView } from "./scan-requests";

export type RequestPeriod = "today" | "7d" | "30d";

export interface RequestPersonStat {
  id: string;
  name: string;
  /** done + failed + open. */
  sent: number;
  done: number;
  failed: number;
  /** Đang chờ / đang quét ngay lúc này (không theo khoảng ngày). */
  open: number;
  /** Trung bình trên các ngách xong có số liệu; null = chưa có ngách nào. */
  avgSales: number | null;
  avgAsins: number | null;
  lastSentAt: string;
}

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;

/** Mốc bắt đầu (ms) theo ngày giờ VN, tính cả hôm nay; "30d" = mọi yêu cầu server trả về. */
export function periodStart(period: RequestPeriod, now: number): number {
  if (period === "30d") return 0;
  const today = Math.floor((now + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS;
  return period === "today" ? today : today - 6 * DAY_MS;
}

const isOpenStage = (r: ScanRequestView) => r.stage === "waiting" || r.stage === "running" || r.stage === "crawled";

/** Server giữ một yêu cầu xong / người / keyword; xem chung cả team thì mỗi keyword chỉ một dòng — yêu cầu mới nhất. */
export function latestPerKeyword(requests: ScanRequestView[]): ScanRequestView[] {
  const latest = new Map<string, ScanRequestView>();
  for (const r of requests) {
    if (r.stage !== "done") continue;
    const cur = latest.get(r.watchItemId);
    if (!cur || r.createdAt > cur.createdAt) latest.set(r.watchItemId, r);
  }
  return requests.filter((r) => r.stage !== "done" || latest.get(r.watchItemId) === r);
}

/** Mỗi người gửi một dòng, nhiều yêu cầu nhất lên trước. Yêu cầu đã huỷ không tính. */
export function statsByPerson(requests: ScanRequestView[], since: number): RequestPersonStat[] {
  const people = new Map<string, RequestPersonStat & { sales: number[]; asins: number[] }>();
  for (const r of requests) {
    const open = isOpenStage(r);
    if (!open && r.stage !== "done" && r.stage !== "failed") continue;
    if (!open && Date.parse(r.createdAt) < since) continue;
    let p = people.get(r.requestedById);
    if (!p) {
      p = { id: r.requestedById, name: r.requestedByName, sent: 0, done: 0, failed: 0, open: 0, avgSales: null, avgAsins: null, lastSentAt: r.createdAt, sales: [], asins: [] };
      people.set(r.requestedById, p);
    }
    p.sent++;
    if (open) p.open++;
    else if (r.stage === "failed") p.failed++;
    else {
      p.done++;
      if (r.summary) {
        p.sales.push(r.summary.podSales);
        p.asins.push(r.summary.asinCount);
      }
    }
    if (r.createdAt >= p.lastSentAt) {
      p.lastSentAt = r.createdAt;
      p.name = r.requestedByName || p.name;
    }
  }
  const avg = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
  return [...people.values()]
    .map(({ sales, asins, ...p }) => ({ ...p, name: p.name || p.id, avgSales: avg(sales), avgAsins: avg(asins) }))
    .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name));
}
