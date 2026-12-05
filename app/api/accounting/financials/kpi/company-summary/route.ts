import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { getAccountingAccess, storeChannelsFor } from "@/lib/accounting/access";
import { getAccountingDashboard } from "@/lib/accounting/dashboard-db";
import { getFbmMonthTarget } from "@/lib/accounting/kpi-fbm-targets";
import { getDatabaseClient } from "@/lib/db";

export const runtime = "nodejs";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const monthRange = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { startDate: `${ym}-01`, endDate: `${ym}-${String(last).padStart(2, "0")}` };
};
const prevMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

type Totals = { revenue: number; quantity: number };
type Dash = Awaited<ReturnType<typeof getAccountingDashboard>>;

/** Phần FBA của từng store trong số Dashboard (số theo ngày) */
function fbaOf(s: Dash["byStore"][number]): Totals {
  const parts = s.byChannel?.length ? s.byChannel.map((c) => ({ channel: c.channel, t: c.current })) : [{ channel: s.channels[0] ?? "FBA", t: s.current }];
  const out = { revenue: 0, quantity: 0 };
  for (const p of parts) if (p.t && p.channel !== "FBM") Object.assign(out, { revenue: out.revenue + p.t.revenue, quantity: out.quantity + p.t.quantity });
  return out;
}

/**
 * Tháng đã chốt sổ (có dòng accounting_monthly_store_summary): phần FBA lấy số SKU Monthly (như tab Monthly và các
 * bảng KPI) thay cho số cộng theo ngày — hai nguồn lệch nhau vài đô / vài sp mỗi tháng (khuyến mãi, hoàn ghi khác ngày).
 */
async function withClosedFba(data: Dash, period: string): Promise<Dash> {
  const ids = data.byStore.map((s) => s.storeId);
  if (!ids.length) return data;
  const [y, m] = period.split("-").map(Number);
  const sql = await getDatabaseClient();
  const rows = await sql<{ store_id: string; revenue: number; quantity: number }[]>`
    SELECT sm.store_id::text, COALESCE(SUM(sm.revenue), 0)::float AS revenue, COALESCE(SUM(sm.quantity), 0)::float AS quantity
    FROM accounting_sku_monthly sm
    WHERE sm.store_id IN ${sql(ids)} AND sm.year = ${y} AND sm.month = ${m}
      AND EXISTS (SELECT 1 FROM accounting_monthly_store_summary ss WHERE ss.store_id = sm.store_id AND ss.year = ${y} AND ss.month = ${m})
    GROUP BY sm.store_id
  `;
  if (!rows.length) return data;
  const closed = new Map(rows.map((r) => [r.store_id, r]));
  const current = { ...data.current };
  const byStore = data.byStore.map((s) => {
    const c = closed.get(s.storeId);
    if (!c) return s;
    const daily = fbaOf(s);
    current.revenue += c.revenue - daily.revenue;
    current.quantity += c.quantity - daily.quantity;
    const fix = <T extends { revenue: number; quantity: number } | null | undefined>(t: T, channel: string): T =>
      t && channel !== "FBM" ? ({ ...t, revenue: c.revenue, quantity: c.quantity } as T) : t;
    return s.byChannel?.length
      ? { ...s, byChannel: s.byChannel.map((ch) => ({ ...ch, current: fix(ch.current, ch.channel) })) }
      : { ...s, current: fix(s.current, s.channels[0] ?? "FBA") };
  });
  return { ...data, current, byStore };
}

// Tab Dashboard của KPI kinh doanh — 2 thẻ "Tổng quan tháng": toàn bộ doanh thu / lượng bán của store (hoặc mọi store),
// mọi SKU đang bán (WIN + TEST + Hủy + SKU chưa có trong Bảng mã), cả FBA lẫn FBM của mọi store (kể cả store Team không ghi FBM).
// GET ?period=YYYY-MM[&store_id=…]
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const access = await getAccountingAccess(actor);
    const { searchParams } = new URL(request.url);
    const period = searchParams.get("period") || "";
    if (!PERIOD_RE.test(period)) return Response.json({ error: "Cần period (YYYY-MM)." }, { status: 400 });
    const storeId = searchParams.get("store_id") || "";
    const storeIds = storeId ? [storeId] : [];
    const allowedChannels = access.full ? undefined : (id: string) => storeChannelsFor(access, id);

    // Tuần tự: 2 lần tải Dashboard nặng không chạy chồng
    const cur = await withClosedFba(await getAccountingDashboard({ ...monthRange(period), storeIds, compare: "none", allowedChannels, allChannels: true }), period);
    const prevPeriod = prevMonth(period);
    const prev = await withClosedFba(await getAccountingDashboard({ ...monthRange(prevPeriod), storeIds, compare: "none", allowedChannels, allChannels: true }), prevPeriod);
    // Cùng tháng năm trước (so cùng kỳ)
    const lyPeriod = `${Number(period.slice(0, 4)) - 1}${period.slice(4)}`;
    const ly = await withClosedFba(await getAccountingDashboard({ ...monthRange(lyPeriod), storeIds, compare: "none", allowedChannels, allChannels: true }), lyPeriod);

    const byChannel = (data: typeof cur) => {
      const out: Record<"FBA" | "FBM", Totals> = { FBA: { revenue: 0, quantity: 0 }, FBM: { revenue: 0, quantity: 0 } };
      for (const s of data.byStore) {
        const parts = s.byChannel?.length
          ? s.byChannel.map((c) => ({ channel: c.channel, t: c.current }))
          : [{ channel: s.channels[0] ?? "FBA", t: s.current }];
        for (const p of parts) {
          if (!p.t) continue;
          const slot = out[p.channel === "FBM" ? "FBM" : "FBA"];
          slot.revenue += p.t.revenue;
          slot.quantity += p.t.quantity;
        }
      }
      return out;
    };

    // Mục tiêu FBM của các store có kênh FBM (cộng vào mục tiêu FBA WIN + TEST ở client)
    const fbmStores = cur.byStore.filter((s) => s.channels.includes("FBM"));
    const fbmTargets = await Promise.all(fbmStores.map((s) => getFbmMonthTarget(s.storeId, period).catch(() => null)));
    const withT = fbmTargets.filter((t) => t != null);
    const fbmTarget = withT.length
      ? { revenue: withT.reduce((a, t) => a + t.revenue, 0), quantity: withT.reduce((a, t) => a + t.quantity, 0) }
      : null;

    return Response.json({
      period,
      current: { revenue: cur.current.revenue, quantity: cur.current.quantity },
      previous: { revenue: prev.current.revenue, quantity: prev.current.quantity },
      lastYear: { period: lyPeriod, revenue: ly.current.revenue, quantity: ly.current.quantity },
      byChannel: byChannel(cur),
      fbmTarget,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tổng quan tháng.", 500);
  }
}
