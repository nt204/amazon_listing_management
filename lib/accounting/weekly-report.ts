import "server-only";

import { getLatestAvailableAccountingDate, listStores } from "@/lib/accounting/accounting-db";
import {
  getDashboardSkuGroup,
  type DashboardAllowedChannels,
  type DashboardSkuGroupData,
  type DashboardTotals,
} from "@/lib/accounting/dashboard-db";
import { queryStockAt } from "@/lib/accounting/dashboard-stock";
import { getStoreMonthTargets } from "@/lib/accounting/kpi-month-targets";
import { getDatabaseClient } from "@/lib/db";
import { getWeeklyPrepaid, type WeeklyPrepaid } from "@/lib/accounting/weekly-prepaid-db";
import { getWeeklyCashflow } from "@/lib/accounting/weekly-cashflow-db";
import { getFbmMonthTarget } from "@/lib/accounting/kpi-fbm-targets";
import { getWeeklyNote, type WeeklyNote } from "@/lib/accounting/weekly-note-db";
import type { WeeklyCashflow } from "@/lib/accounting/weekly-cashflow";
import {
  daysInMonthOf,
  previousWeekSegment,
  weekSegmentOf,
  type WeekSegment,
} from "@/lib/accounting/weekly-report-periods";

// BÁO CÁO TUẦN — dựng lại file "BÁO CÁO TUẦN TỔNG HỢP" (mỗi tab W.. là 1 tuần) từ dữ liệu trong hệ thống:
//   I.  KPI card: Revenue / Profit / Biên LN / TACoS của SKU WIN toàn công ty, so tuần trước + nhịp mục tiêu tháng.
//   II. Kinh doanh theo brand (SKU WIN): mỗi store × kênh 1 dòng (store chạy cả FBA và FBM thì tách "(FBA)" / "(FBM)").
//       Số SKU WIN = getDashboardSkuGroup("win"), cùng nguồn "Data Win" của sheet (FBA: Bảng mã trạng thái Phát triển;
//       FBM: toàn bộ FBM của store). Win / Test theo đúng trạng thái Bảng mã như sheet (Phát triển = Win, Test = Test),
//       KHÔNG áp quy tắc Tháng đánh giá của trang KPI. Mỗi dòng kèm số SKU TEST (row.test) để bảng brand chọn All / Win / Test.
//   P/L theo người phụ trách: gom brand theo Team của store (FBA 1 → FBA TEAM 1…, kênh FBM → FBM).
//   III. Hiệu quả RD (SKU TEST): getDashboardSkuGroup("test") — chỉ FBA.
//   V.  Tồn kho: tồn FBA + AWD tại ngày cuối tuần (như Stores Performance) + trả trước cho SUP (kế toán nhập theo tuần,
//       accounting_weekly_prepaid_stock); số tuần bán hết = Tổng SL tồn ÷ bán/tuần.
//   VI. Payment (USD): tiền về Amazon (Disbursements) trong tuần — chỉ admin / kế toán.
//       Tài chính & dòng tiền: kế toán nhập chi phí / topup / tỷ giá theo tuần (accounting_weekly_cashflow), web tính
//       Chi mua hàng (USD), dòng tiền ròng, TỔNG CPVH, số dư quỹ (lib/accounting/weekly-cashflow.ts).
// Các mục lấy từ SỔ QUỸ, DS_MEDIA, trả trước SUP chưa có dữ liệu trong hệ thống nên không có ở đây.
// Công thức như sheet: % WoW = (này − trước) ÷ |trước|; TACoS = Ads ÷ Revenue; ROI = Profit ÷ Base Cost;
// nhịp mục tiêu = lũy kế từ đầu tháng ÷ (mục tiêu tháng × ngày cuối kỳ ÷ số ngày trong tháng).

export interface WeeklyMetrics {
  revenue: number;
  quantity: number;
  adsFee: number;
  profit: number;
  basecost: number;
}

export interface WeeklyBrandRow {
  key: string;
  storeId: string;
  storeName: string;
  channel: "FBA" | "FBM";
  label: string;
  team: string;
  current: WeeklyMetrics;
  previous: WeeklyMetrics;
  /** Lũy kế từ đầu tháng đến ngày cuối kỳ */
  mtd: WeeklyMetrics;
  /** Mục tiêu tháng: FBA = KPI kinh doanh (SKU WIN); FBM = KPI nạp từ file FBM của store (null = chưa có) */
  target: { revenue: number; profit: number; quantity?: number } | null;
  /** Cùng dòng nhưng SKU TEST (FBM không có Test → số 0, target null) — bảng brand chọn All / Win / Test */
  test: WeeklyGroupMetrics;
}

export interface WeeklyGroupMetrics {
  current: WeeklyMetrics;
  previous: WeeklyMetrics;
  mtd: WeeklyMetrics;
  target: { revenue: number; profit: number; quantity?: number } | null;
}

export interface WeeklyTestRow {
  storeId: string;
  label: string;
  current: WeeklyMetrics;
  previous: WeeklyMetrics;
}

export interface WeeklyStockRow {
  storeId: string;
  label: string;
  units: number;
  value: number;
  snapshotDate: string | null;
  /** SL bán FBA (Win + Test) trong kỳ */
  soldInPeriod: number;
  /** Trả trước cho SUP của tuần — kế toán nhập (null = chưa nhập) */
  prepaidUnits: number | null;
  prepaidValue: number | null;
}

export interface WeeklyReport {
  week: WeekSegment;
  previousWeek: WeekSegment;
  /** Ngày cuối có số liệu trong kỳ (kỳ đang chạy dừng ở ngày dữ liệu mới nhất) */
  dataThrough: string;
  /** Số ngày đã có số liệu của kỳ này / kỳ trước (để so theo ngày) */
  days: number;
  previousDays: number;
  /** Tỷ lệ nhịp tháng = ngày cuối kỳ ÷ số ngày trong tháng */
  monthPace: number;
  brands: WeeklyBrandRow[];
  tests: WeeklyTestRow[];
  stock: WeeklyStockRow[];
  /** Admin / kế toán được nhập trả trước cho SUP ở bảng Tồn kho, dòng tiền, đánh giá tuần */
  canEditPrepaid: boolean;
  /** Đánh giá tuần (thẻ "Đánh giá") — mọi người xem, admin / kế toán sửa */
  note: WeeklyNote;
  /** Tài chính & dòng tiền (kế toán nhập + web tính) — null = không có quyền xem */
  cashflow: WeeklyCashflow | null;
  /** null = người xem không có quyền xem tiền về */
  payout: { current: number; previous: number; byStore: { storeName: string; current: number; previous: number }[] } | null;
  /**
   * Payment của tuần đang xem (current) so với cùng kỳ tháng trước (previous: cùng các ngày, lùi 1 tháng) và cả tháng
   * trước (previousFull, tháng của ngày cuối kỳ so sánh). null = không có quyền xem tiền về.
   */
  payoutMonth: {
    current: number;
    previous: number;
    previousFull: number;
    range: { start: string; end: string; prevStart: string; prevEnd: string; prevMonthStart: string; prevMonthEnd: string };
    byStore: { storeName: string; current: number; previous: number; previousFull: number }[];
  } | null;
}

const EMPTY: WeeklyMetrics = { revenue: 0, quantity: 0, adsFee: 0, profit: 0, basecost: 0 };

const metricsOf = (t: DashboardTotals | null | undefined): WeeklyMetrics =>
  t ? { revenue: t.revenue, quantity: t.quantity, adsFee: t.adsFee, profit: t.profit, basecost: t.basecost } : { ...EMPTY };

/** Tách dòng store theo kênh: key `${storeId}|FBA` → số liệu */
function byStoreChannel(data: DashboardSkuGroupData): Map<string, WeeklyMetrics> {
  const out = new Map<string, WeeklyMetrics>();
  for (const s of data.byStore) {
    if (s.byChannel?.length) for (const c of s.byChannel) out.set(`${s.storeId}|${c.channel}`, metricsOf(c.current));
    else if (s.channels[0]) out.set(`${s.storeId}|${s.channels[0]}`, metricsOf(s.current));
  }
  return out;
}

/** "FBA 2 / FBM" → "FBA TEAM 2" cho kênh FBA; kênh FBM → "FBM" */
function teamOf(storeTeam: string | null | undefined, channel: "FBA" | "FBM"): string {
  if (channel === "FBM") return "FBM";
  const m = (storeTeam || "").match(/FBA\s*(?:TEAM\s*)?(\d+)/i);
  return m ? `FBA TEAM ${m[1]}` : "FBA";
}

/** Payment của tuần đang xem so với cùng kỳ tháng trước (cùng các ngày, lùi 1 tháng) + cả tháng trước */
async function loadPayoutMonth(weekStart: string, weekEnd: string, storeNames: string[]): Promise<NonNullable<WeeklyReport["payoutMonth"]>> {
  const pad = (n: number) => String(n).padStart(2, "0");
  /** Lùi 1 tháng, giữ ngày (kẹp về ngày cuối tháng nếu tháng trước ngắn hơn) */
  const backOneMonth = (iso: string) => {
    const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)), d = Number(iso.slice(8, 10));
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
    const dim = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    return { iso: `${py}-${pad(pm)}-${pad(Math.min(d, dim))}`, monthStart: `${py}-${pad(pm)}-01`, monthEnd: `${py}-${pad(pm)}-${pad(dim)}` };
  };
  const ps = backOneMonth(weekStart), pe = backOneMonth(weekEnd);
  const range = {
    start: weekStart,
    end: weekEnd,
    prevStart: ps.iso,
    prevEnd: pe.iso,
    prevMonthStart: pe.monthStart,
    prevMonthEnd: pe.monthEnd,
  };
  if (!storeNames.length) return { current: 0, previous: 0, previousFull: 0, range, byStore: [] };
  const sql = await getDatabaseClient();
  const rows = await sql<{ store_name: string; cur: number; prev: number; full: number }[]>`
    SELECT UPPER(store_name) AS store_name,
      COALESCE(SUM(payout_amount) FILTER (WHERE acknowledged_date BETWEEN ${range.start}::date AND ${range.end}::date), 0)::float AS cur,
      COALESCE(SUM(payout_amount) FILTER (WHERE acknowledged_date BETWEEN ${range.prevStart}::date AND ${range.prevEnd}::date), 0)::float AS prev,
      COALESCE(SUM(payout_amount) FILTER (WHERE acknowledged_date BETWEEN ${range.prevMonthStart}::date AND ${range.prevMonthEnd}::date), 0)::float AS full
    FROM accounting_payout_disbursements
    WHERE payout_status = 'Done'
      AND acknowledged_date BETWEEN LEAST(${range.prevStart}::date, ${range.prevMonthStart}::date) AND ${range.end}::date
      AND UPPER(store_name) = ANY(${storeNames.map((n) => n.toUpperCase())})
    GROUP BY 1
    ORDER BY 1
  `;
  const byStore = rows.map((r) => ({
    storeName: r.store_name,
    current: Number(r.cur) || 0,
    previous: Number(r.prev) || 0,
    previousFull: Number(r.full) || 0,
  }));
  const sum = (k: "current" | "previous" | "previousFull") => byStore.reduce((s, r) => s + r[k], 0);
  return { current: sum("current"), previous: sum("previous"), previousFull: sum("previousFull"), range, byStore };
}

async function loadPayout(seg: WeekSegment, prev: WeekSegment, storeNames: string[]) {
  if (!storeNames.length) return { current: 0, previous: 0, byStore: [] };
  const sql = await getDatabaseClient();
  const rows = await sql<{ store_name: string; cur: number; prev: number }[]>`
    SELECT UPPER(store_name) AS store_name,
      COALESCE(SUM(payout_amount) FILTER (WHERE acknowledged_date BETWEEN ${seg.startDate}::date AND ${seg.endDate}::date), 0)::float AS cur,
      COALESCE(SUM(payout_amount) FILTER (WHERE acknowledged_date BETWEEN ${prev.startDate}::date AND ${prev.endDate}::date), 0)::float AS prev
    FROM accounting_payout_disbursements
    WHERE payout_status = 'Done'
      AND acknowledged_date BETWEEN ${prev.startDate}::date AND ${seg.endDate}::date
      AND UPPER(store_name) = ANY(${storeNames.map((n) => n.toUpperCase())})
    GROUP BY 1
    ORDER BY 1
  `;
  const byStore = rows.map((r) => ({ storeName: r.store_name, current: Number(r.cur) || 0, previous: Number(r.prev) || 0 }));
  return {
    current: byStore.reduce((s, r) => s + r.current, 0),
    previous: byStore.reduce((s, r) => s + r.previous, 0),
    byStore,
  };
}

export async function getWeeklyReport(options: {
  /** Ngày bất kỳ trong tuần cần xem */
  date: string;
  allowedChannels?: DashboardAllowedChannels;
  canViewPayout?: boolean;
  canEditPrepaid?: boolean;
  /** Khóa phân biệt quyền người xem trong cache (vd "full" hoặc userId) */
  cacheKey?: string;
}): Promise<WeeklyReport> {
  const [allStores, latestDate] = await Promise.all([listStores(), getLatestAvailableAccountingDate()]);
  // Tuần chưa có số liệu → lùi về tuần có ngày dữ liệu mới nhất
  const week = weekSegmentOf(latestDate && options.date > latestDate ? latestDate : options.date);
  const key = `${week.startDate}|${latestDate ?? ""}|${options.cacheKey ?? "full"}|${options.canViewPayout ? 1 : 0}|${options.canEditPrepaid ? 1 : 0}`;
  const now = Date.now();
  const hit = weeklyCache.get(key);
  if (hit && now - hit.at < WEEKLY_FRESH_TTL_MS) return hit.data;
  if (hit && now - hit.at < WEEKLY_STALE_TTL_MS) {
    if (!weeklyInflight.has(key)) {
      const bg = computeWeeklyReport(options, allStores, latestDate, week)
        .then((data) => {
          weeklyCache.set(key, { at: Date.now(), data });
          return data;
        })
        .catch(() => hit.data)
        .finally(() => {
          if (weeklyInflight.get(key) === bg) weeklyInflight.delete(key);
        });
      weeklyInflight.set(key, bg);
    }
    return hit.data;
  }
  const existing = weeklyInflight.get(key);
  if (existing) return existing;

  const run = computeWeeklyReport(options, allStores, latestDate, week)
    .then((data) => {
      weeklyCache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => {
      if (weeklyInflight.get(key) === run) weeklyInflight.delete(key);
    });
  weeklyInflight.set(key, run);
  return run;
}

const WEEKLY_FRESH_TTL_MS = 10 * 60_000;
const WEEKLY_STALE_TTL_MS = 60 * 60_000;
const weeklyCache = new Map<string, { at: number; data: WeeklyReport }>();
const weeklyInflight = new Map<string, Promise<WeeklyReport>>();

export function invalidateWeeklyReportCache(): void {
  weeklyCache.clear();
}

async function computeWeeklyReport(
  options: {
    date: string;
    allowedChannels?: DashboardAllowedChannels;
    canViewPayout?: boolean;
    canEditPrepaid?: boolean;
  },
  allStores: Awaited<ReturnType<typeof listStores>>,
  latestDate: string | null,
  week: ReturnType<typeof weekSegmentOf>,
): Promise<WeeklyReport> {
  const previousWeek = previousWeekSegment(week);
  const dataThrough = latestDate && latestDate < week.endDate ? latestDate : week.endDate;
  const monthStart = `${week.startDate.slice(0, 7)}-01`;
  const base = { allowedChannels: options.allowedChannels, skipStock: true };

  // Win / Test theo trạng thái Bảng mã như sheet "Data Win" / "Data Test" (không áp quy tắc Tháng đánh giá của trang KPI)
  const cur = { startDate: week.startDate, endDate: week.endDate };
  const prv = { startDate: previousWeek.startDate, endDate: previousWeek.endDate };
  const mtdRange = { startDate: monthStart, endDate: week.endDate };
  const [win, winPrev, winMtd, test, testPrev, testMtd] = await Promise.all([
    getDashboardSkuGroup({ ...base, group: "win", ...cur }),
    getDashboardSkuGroup({ ...base, group: "win", ...prv }),
    getDashboardSkuGroup({ ...base, group: "win", ...mtdRange }),
    getDashboardSkuGroup({ ...base, group: "test", ...cur }),
    getDashboardSkuGroup({ ...base, group: "test", ...prv }),
    getDashboardSkuGroup({ ...base, group: "test", ...mtdRange }),
  ]);

  const storeById = new Map(allStores.map((s) => [s.id, s]));
  const winCur = byStoreChannel(win);
  const winPrv = byStoreChannel(winPrev);
  const winM = byStoreChannel(winMtd);
  const testCur = byStoreChannel(test);
  const testPrv = byStoreChannel(testPrev);
  const testM = byStoreChannel(testMtd);
  const period = week.startDate.slice(0, 7);

  const fbaStores = win.byStore.filter((s) => (s.byChannel?.map((c) => c.channel) ?? s.channels).includes("FBA"));
  const fbaStoreIds = fbaStores.map((s) => s.storeId);
  const storeNames = win.byStore.map((s) => s.storeName);

  const [brands, stockAt, prepaid, note, [payout, payoutMonth, cashflow]] = await Promise.all([
    Promise.all(
      win.byStore.flatMap((s) => {
        const channels = s.byChannel?.length ? s.byChannel.map((c) => c.channel) : s.channels.slice(0, 1);
        const split = channels.length > 1;
        return channels.map(async (channel): Promise<WeeklyBrandRow> => {
          const key = `${s.storeId}|${channel}`;
          let target: WeeklyBrandRow["target"] = null;
          let testTarget: WeeklyBrandRow["target"] = null;
          if (channel === "FBA") {
            try {
              const t = await getStoreMonthTargets(s.storeId, period);
              if (t.dev) target = { revenue: t.dev.revenue, profit: t.dev.profit, quantity: t.dev.quantity };
              if (t.test) testTarget = { revenue: t.test.revenue, profit: t.test.profit, quantity: t.test.quantity };
            } catch {
              // Store chưa có KPI tháng → bỏ qua mục tiêu
            }
          } else {
            // FBM: KPI tháng nạp từ file "FBM - <STORE> - KẾ HOẠCH KINH DOANH" (cả kênh FBM tính là Win)
            const t = await getFbmMonthTarget(s.storeId, period).catch(() => null);
            if (t) target = { revenue: t.revenue, profit: t.profit, quantity: t.quantity };
          }
          return {
            key,
            storeId: s.storeId,
            storeName: s.storeName,
            channel,
            label: split ? `${s.storeName} (${channel})` : s.storeName,
            team: teamOf(storeById.get(s.storeId)?.team, channel),
            current: winCur.get(key) ?? { ...EMPTY },
            previous: winPrv.get(key) ?? { ...EMPTY },
            mtd: winM.get(key) ?? { ...EMPTY },
            target,
            test: {
              current: testCur.get(key) ?? { ...EMPTY },
              previous: testPrv.get(key) ?? { ...EMPTY },
              mtd: testM.get(key) ?? { ...EMPTY },
              target: testTarget,
            },
          };
        });
      }),
    ),
    queryStockAt(fbaStoreIds, dataThrough),
    getWeeklyPrepaid(fbaStoreIds, week.startDate).catch(() => new Map<string, WeeklyPrepaid>()),
    getWeeklyNote(week.startDate).catch((): WeeklyNote => ({ text: "", updatedBy: null, updatedAt: null })),
    options.canViewPayout
      ? Promise.all([
          loadPayout(week, previousWeek, storeNames),
          loadPayoutMonth(week.startDate, week.endDate, storeNames),
          getWeeklyCashflow(week.startDate).catch(() => null),
        ])
      : Promise.resolve([null, null, null] as const),
  ]);
  // Như sheet: FBM trước, rồi các team FBA theo số team
  brands.sort((a, b) => a.team.localeCompare(b.team, "en", { numeric: true }) || a.label.localeCompare(b.label));
  brands.sort((a, b) => Number(b.team === "FBM") - Number(a.team === "FBM"));

  const tests: WeeklyTestRow[] = fbaStores.map((s) => ({
    storeId: s.storeId,
    label: s.storeName,
    current: testCur.get(`${s.storeId}|FBA`) ?? { ...EMPTY },
    previous: testPrv.get(`${s.storeId}|FBA`) ?? { ...EMPTY },
  }));

  const stock: WeeklyStockRow[] = fbaStores.map((s) => {
    const v = stockAt.get(s.storeId);
    return {
      storeId: s.storeId,
      label: s.storeName,
      units: v?.units ?? 0,
      value: v?.value ?? 0,
      snapshotDate: v?.snapshotDate ?? null,
      soldInPeriod: (winCur.get(`${s.storeId}|FBA`)?.quantity ?? 0) + (testCur.get(`${s.storeId}|FBA`)?.quantity ?? 0),
      prepaidUnits: prepaid.get(s.storeId)?.units ?? null,
      prepaidValue: prepaid.get(s.storeId)?.value ?? null,
    };
  });

  const dayCount = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1);
  const prevThrough = latestDate && latestDate < previousWeek.endDate ? latestDate : previousWeek.endDate;

  return {
    week,
    previousWeek,
    dataThrough,
    days: dayCount(week.startDate, dataThrough),
    previousDays: dayCount(previousWeek.startDate, prevThrough),
    monthPace: Number(dataThrough.slice(8, 10)) / daysInMonthOf(dataThrough),
    brands,
    tests,
    stock,
    canEditPrepaid: Boolean(options.canEditPrepaid),
    note,
    cashflow,
    payout,
    payoutMonth,
  };
}
