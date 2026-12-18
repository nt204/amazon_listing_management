import "server-only";

import { getLatestAvailableAccountingDate, getStoreLatestDates, listStores } from "@/lib/accounting/accounting-db";
import { listFbaDaily, type FbaDailyItem } from "@/lib/accounting/fba-daily-db";
import {
  DASHBOARD_CACHE_PREFIX,
  RECENT_DAYS,
  getDashboardCacheScope,
  invalidateAccountingDashboardCache,
  recentStamp,
  stampedParts,
  stampedValue,
  type DashboardCacheScope,
} from "@/lib/accounting/dashboard-cache";
import { getDatabaseClient } from "@/lib/db";
import {
  addDays,
  inclusiveDayCount,
  monthlyCompareShift,
  resolveDashboardPeriods,
  shiftMonths,
  type DashboardCompareMode,
} from "@/lib/accounting/dashboard-periods";
import { listFbmDaily, listFbmSkuFixed } from "@/lib/accounting/fbm-financials-db";
import { listSkuWin } from "@/lib/accounting/sku-win-db";
import { storeHasFbaTeam, storeHasTeam } from "@/lib/accounting/store-teams";
import { summarizeDays, type DashboardDay, type DashboardTotals } from "@/lib/accounting/dashboard-totals";
import { queryAvailableNowAt, type StoreStockAt } from "@/lib/accounting/dashboard-stock";
import { queryDashboardStorageEstimate, type DashboardStorageSummary } from "@/lib/accounting/dashboard-storage";

export type { DashboardDay, DashboardTotals };

export interface DashboardSeriesPoint {
  key: string; // YYYY-MM-DD (ngày) hoặc YYYY-MM (tháng)
  revenue: number;
  profit: number;
  netProfit: number;
  adsFee: number;
  quantity: number;
  /** Điểm tương ứng của kỳ so sánh (ngày thứ i của kỳ trước / cùng tháng năm trước…). */
  compare?: DashboardSeriesPoint | null;
}

export interface DashboardStoreChannelRow {
  channel: "FBA" | "FBM";
  current: DashboardTotals;
  previous: DashboardTotals | null;
  /** Giá trị tồn tại ngày cuối kỳ (Bảng mã FBA, Tồn × Giá TB năm); FBM không có tồn → null. */
  stockValue?: number | null;
  /** Tồn (FBA + AWD) tại ngày cuối kỳ; FBM / chưa có ảnh chụp → null. */
  stockUnits?: number | null;
  /** Ngày ảnh chụp tồn FBA đã dùng (≤ ngày cuối kỳ). */
  stockDate?: string | null;
}

export interface DashboardStoreRow {
  storeId: string;
  storeName: string;
  marketplace: string;
  current: DashboardTotals;
  previous: DashboardTotals | null;
  /** Kênh store đang tính (theo Team / team đang lọc). */
  channels: ("FBA" | "FBM")[];
  /** Tách riêng từng kênh, chỉ có khi store chạy cả FBA và FBM. */
  byChannel?: DashboardStoreChannelRow[];
  /** Giá trị tồn của kênh FBA tại ngày cuối kỳ (null khi store chỉ tính FBM). */
  stockValue?: number | null;
  /** Tồn (FBA + AWD) của kênh FBA tại ngày cuối kỳ (null khi store chỉ tính FBM / chưa có ảnh chụp). */
  stockUnits?: number | null;
  /** Ngày ảnh chụp tồn FBA đã dùng (≤ ngày cuối kỳ). */
  stockDate?: string | null;
}

export interface TopProductItem {
  storeId: string;
  storeName: string;
  channel: "FBA" | "FBM";
  sku: string;
  asin: string | null;
  productName: string;
  /** Tên phôi (Product Type trong Bảng mã). */
  productType: string | null;
  /** Ngách (cột Ngách trong Bảng mã). */
  niche: string | null;
  imageUrl: string | null;
  units: number;
  revenue: number;
  /** Profit như tab SKU WIN / LỌC SKU CỐ ĐỊNH FBM (chưa trừ phí dịch vụ cố định). */
  profit: number;
  /** Chi phí quảng cáo (để cộng TACOS của ngách / phôi). */
  adsFee: number;
  margin: number;
  acos: number;
  tacos: number;
}

/** Một ngách / một phôi: cộng số liệu mọi SKU của nhóm (trong kênh, qua các store đang lọc). */
export interface TopGroupItem {
  name: string;
  /** Số SKU có số liệu trong kỳ. */
  skuCount: number;
  storeNames: string[];
  /** Ảnh của SKU có profit cao nhất trong nhóm. */
  imageUrl: string | null;
  units: number;
  revenue: number;
  profit: number;
  margin: number;
  tacos: number;
}

export interface TopProductLists {
  profit: TopProductItem[];
  revenue: TopProductItem[];
  /** SKU lỗ nhiều nhất (profit âm thấp nhất). */
  loss: TopProductItem[];
  /** Top ngách theo profit. */
  niche: TopGroupItem[];
  /** Top phôi (Product Type) theo profit. */
  productType: TopGroupItem[];
}

export interface DashboardTopProducts {
  period: { startDate: string; endDate: string };
  /** Kênh có trong bộ lọc store / team (chỉ 1 kênh thì giao diện chỉ hiện 1 bảng). */
  channels: ("FBA" | "FBM")[];
  FBA: TopProductLists;
  FBM: TopProductLists;
}

export interface AccountingDashboardData {
  latestDate: string;
  /** Store đang chọn chưa có số đến latestDate (through = ngày mới nhất đã có, null = chưa có dữ liệu) */
  dataLag?: { stores: { name: string; through: string | null }[] } | null;
  period: { startDate: string; endDate: string };
  previousPeriod: { startDate: string; endDate: string } | null;
  stores: { id: string; name: string; marketplace: string }[];
  current: DashboardTotals;
  previous: DashboardTotals | null;
  /** Tiền về (Disbursements) từ Amazon của kỳ hiện tại & kỳ trước (chỉ trả về cho admin / kế toán). */
  payout?: { current: number; previous: number | null } | null;
  /** Ước lượng chi phí lưu kho (FBA + AWD) theo kỳ đang chọn, chỉ để hiển thị. */
  storageEstimate?: DashboardStorageSummary | null;
  daily: DashboardSeriesPoint[];
  monthly: DashboardSeriesPoint[];
  /** Số tháng lùi của chuỗi so sánh theo tháng (0 = không có). */
  monthlyCompareShift: number;
  byStore: DashboardStoreRow[];
  /** Ngày bắt đầu chuỗi theo tháng (1/1 của năm, hoặc sớm hơn nếu kỳ bắt đầu từ năm trước). */
  trendStartDate: string;
  /**
   * Số liệu từng ngày (cộng các store) của toàn bộ dữ liệu đã tải: kỳ hiện tại, kỳ so sánh và chuỗi theo tháng
   * (+ tháng trước đó khi so sánh), để client tóm tắt theo ngày / tuần / tháng.
   */
  days: DashboardDay[];
}

function toDay(it: FbaDailyItem): DashboardDay {
  return {
    date: it.date,
    revenue: it.revenue,
    quantity: it.quantity,
    orders: it.orders ?? 0,
    adsFee: it.ads_fee,
    basecost: it.basecost,
    amazonFee: it.amazon_fee,
    tax: it.thue,
    promotion: it.promotion,
    returnCost: it.return_cost,
    profit: it.profit,
    netProfit: it.net_profit,
    revenueAds: it.revenue_ads,
    clicks: it.clicks,
  };
}

const summarize = (items: FbaDailyItem[]): DashboardTotals => summarizeDays(items.map(toDay));

/** Cộng dồn các store theo ngày. */
function sumByDate(items: FbaDailyItem[]): DashboardDay[] {
  const map = new Map<string, DashboardDay>();
  for (const it of items) {
    const day = toDay(it);
    const existing = map.get(day.date);
    if (!existing) {
      map.set(day.date, day);
      continue;
    }
    for (const k of Object.keys(day) as (keyof DashboardDay)[]) {
      if (k !== "date") existing[k] += day[k];
    }
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function bucket(items: FbaDailyItem[], keyOf: (date: string) => string): DashboardSeriesPoint[] {
  const map = new Map<string, DashboardSeriesPoint>();
  for (const it of items) {
    const key = keyOf(it.date);
    const point = map.get(key) ?? { key, revenue: 0, profit: 0, netProfit: 0, adsFee: 0, quantity: 0 };
    point.revenue += it.revenue;
    point.profit += it.profit;
    point.netProfit += it.net_profit;
    point.adsFee += it.ads_fee;
    point.quantity += it.quantity;
    map.set(key, point);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

const emptyPoint = (key: string): DashboardSeriesPoint => ({
  key,
  revenue: 0,
  profit: 0,
  netProfit: 0,
  adsFee: 0,
  quantity: 0,
});

export { invalidateAccountingDashboardCache };

/**
 * Ngày cuối của Dashboard = ngày mới nhất của store nhanh nhất (store chậm không kéo cả trang lùi lại;
 * các store thiếu số được ghi chú ở cuối trang qua dataLag).
 */
async function getDashboardLatestDate(): Promise<string> {
  const storeLatest = await getStoreLatestDates().catch(() => new Map<string, string>());
  const values = Array.from(storeLatest.values());
  return values.length ? values.reduce((a, b) => (a > b ? a : b)) : getLatestAvailableAccountingDate();
}

/** Dữ liệu kết thúc trước cửa sổ "gần đây" → dùng phiên bản dữ liệu cũ (crawler ghi dữ liệu mới không làm nguội). */
function rangeStamp(cache: DashboardCacheScope, endDate: string): string {
  return endDate && cache.historyVersion && endDate < addDays(cache.today, -RECENT_DAYS)
    ? `h${cache.historyVersion}`
    : recentStamp(cache);
}

const monthLastDay = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

function monthsBetween(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  let [y, m] = startDate.slice(0, 7).split("-").map(Number);
  const [ey, em] = endDate.slice(0, 7).split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

type DashboardChannel = "Amazon" | "Merchant";

/**
 * Kênh tính cho 1 store theo cột Team của store:
 *   chọn team → team FBM chỉ lấy FBM, team FBA chỉ lấy FBA;
 *   không chọn team → cộng mọi kênh store đang chạy (team FBA… → FBA, team FBM → FBM).
 */
function storeChannels(
  storeTeam: string | null | undefined,
  selectedTeam?: string,
  /** Kênh người dùng được phân quyền xem (undefined = toàn quyền). */
  allowed?: ("FBA" | "FBM")[],
): DashboardChannel[] {
  const channels: DashboardChannel[] = [];
  if (selectedTeam) channels.push(/^fbm$/i.test(selectedTeam.trim()) ? "Merchant" : "Amazon");
  else {
    if (storeHasFbaTeam(storeTeam)) channels.push("Amazon");
    if (storeHasTeam(storeTeam, "FBM")) channels.push("Merchant");
    if (!channels.length) channels.push("Amazon");
  }
  return allowed ? channels.filter((c) => allowed.includes(c === "Merchant" ? "FBM" : "FBA")) : channels;
}

/** Phân quyền kế toán: kênh được xem của từng store (không truyền = toàn quyền). */
export type DashboardAllowedChannels = (storeId: string) => ("FBA" | "FBM")[];

async function fetchStoreDaily(storeId: string, startDate: string, endDate: string, channel: DashboardChannel): Promise<FbaDailyItem[]> {
  const options = {
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    sortField: "date",
    sortDirection: "asc" as const,
    limit: 100_000,
  };
  const [res, history] = await Promise.all([
    channel === "Merchant" ? listFbmDaily(storeId, options) : listFbaDaily(storeId, { ...options, channel }),
    loadDailyHistory(storeId, channel === "Merchant" ? "FBM" : "FBA", startDate, endDate),
  ]);
  return history.size ? overlayDailyHistory(res.items, history) : res.items;
}

type DailyHistoryRow = {
  date: string;
  revenue: number;
  quantity: number;
  ads_fee: number;
  basecost: number;
  amazon_fee: number;
  tax: number;
  promotion: number;
  refund: number;
  profit: number;
};

/** Số theo ngày kế toán đã chốt (accounting_daily_history, vd. năm 2025) của 1 store + kênh trong khoảng ngày. */
async function loadDailyHistory(storeId: string, channel: "FBA" | "FBM", startDate: string, endDate: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<DailyHistoryRow[]>`
    SELECT to_char(date, 'YYYY-MM-DD') AS date, revenue::float, quantity::float, ads_fee::float, basecost::float,
           amazon_fee::float, tax::float, promotion::float, refund::float, profit::float
    FROM accounting_daily_history
    WHERE store_id = ${storeId} AND channel = ${channel}
      ${startDate ? sql`AND date >= ${startDate}::date` : sql``}
      ${endDate ? sql`AND date <= ${endDate}::date` : sql``}
  `.catch(() => [] as DailyHistoryRow[]); // bảng chưa có (chưa migrate) → như cũ
  return new Map(rows.map((r) => [r.date, r]));
}

/**
 * Ngày có số đã chốt: thay Revenue / Units / chi phí / Profit bằng số kế toán; giữ số đơn, click, doanh thu Ads
 * và phần phí dịch vụ chia theo ngày (net_profit = profit − phí dịch vụ) mà hệ thống tự tính.
 */
function overlayDailyHistory(items: FbaDailyItem[], history: Map<string, DailyHistoryRow>): FbaDailyItem[] {
  const byDate = new Map(items.map((it) => [it.date, it]));
  for (const [date, h] of history) {
    const base = byDate.get(date);
    const serviceCost = base ? base.profit - base.net_profit : 0;
    const d = new Date(`${date}T00:00:00Z`);
    byDate.set(date, {
      ...(base ?? {
        id: date,
        date,
        week: "",
        month: `THÁNG ${d.getUTCMonth() + 1}`,
        orders: 0,
        revenue_ads: 0,
        quantity_ads: 0,
        clicks: 0,
      }),
      revenue: h.revenue,
      quantity: h.quantity,
      ads_fee: h.ads_fee,
      basecost: h.basecost,
      amazon_fee: h.amazon_fee,
      thue: h.tax,
      promotion: h.promotion,
      return_cost: h.refund,
      profit: h.profit,
      net_profit: h.profit - serviceCost,
      balance: h.revenue - h.amazon_fee - h.ads_fee - h.refund,
      roi: h.basecost > 0 ? h.profit / h.basecost : 0,
      tacos: h.revenue > 0 ? h.ads_fee / h.revenue : 0,
      acos: base && base.revenue_ads > 0 ? h.ads_fee / base.revenue_ads : 0,
      margin: h.revenue > 0 ? h.profit / h.revenue : 0,
      margin_pre_ads: h.revenue > 0 ? (h.revenue - h.basecost - h.amazon_fee) / h.revenue : 0,
      profit_per_item: h.quantity > 0 ? h.profit / h.quantity : 0,
    } as FbaDailyItem);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Số liệu từng ngày của 1 store + kênh trong [startDate, endDate], cache theo từng THÁNG lịch:
 * đổi khoảng ngày (This month → Last week…) dùng lại các tháng đã có; tháng cũ không bị crawler làm nguội
 * (xem dashboard-cache.ts). Các tháng thiếu liền nhau tính bằng 1 truy vấn rồi tách theo tháng.
 * Số liệu 1 ngày không phụ thuộc khoảng truy vấn (FBM lấy đủ mọi dòng của đơn có dòng trong khoảng).
 * FBM dùng công thức tab FBM (listFbmDaily, khớp workbook "FBM - <STORE>"), FBA dùng listFbaDaily.
 */
async function loadStoreDaily(
  cache: DashboardCacheScope,
  storeId: string,
  startDate: string,
  endDate: string,
  channel: DashboardChannel,
): Promise<FbaDailyItem[]> {
  const ch = channel === "Merchant" ? "fbm" : "fba";
  if (!startDate || !endDate) {
    // Toàn thời gian: 1 key
    return stampedValue(cache, `${DASHBOARD_CACHE_PREFIX}all:${storeId}:${ch}`, recentStamp(cache), () =>
      fetchStoreDaily(storeId, "", "", channel),
    );
  }
  const months = monthsBetween(startDate, endDate);
  const parts = months.map((ym) => ({
    id: ym,
    key: `${DASHBOARD_CACHE_PREFIX}m:${storeId}:${ch}:${ym}`,
    stamp: rangeStamp(cache, monthLastDay(ym)),
  }));
  const byMonth = await stampedParts<FbaDailyItem[]>(
    cache,
    parts,
    async (ids) => {
      // Gom các tháng liền nhau thành 1 khoảng → 1 truy vấn
      const sorted = [...ids].sort();
      const spans: string[][] = [];
      for (const ym of sorted) {
        const last = spans[spans.length - 1];
        if (last && monthsBetween(last[last.length - 1], ym).length === 2) last.push(ym);
        else spans.push([ym]);
      }
      const out = new Map<string, FbaDailyItem[]>(sorted.map((ym) => [ym, []]));
      await Promise.all(
        spans.map(async (span) => {
          const items = await fetchStoreDaily(storeId, `${span[0]}-01`, monthLastDay(span[span.length - 1]), channel);
          for (const it of items) out.get(it.date.slice(0, 7))?.push(it);
        }),
      );
      return out;
    },
    `daily:${storeId}:${ch}`,
  );
  return months
    .flatMap((ym) => byMonth.get(ym) ?? [])
    .filter((it) => it.date >= startDate && it.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

const inRange = (date: string, range: { startDate: string; endDate: string }) =>
  (!range.startDate || date >= range.startDate) && (!range.endDate || date <= range.endDate);

/**
 * Tính tổng tiền về (Disbursements) từ Amazon của kỳ hiện tại và kỳ trước (chỉ admin / kế toán mới thấy).
 */
async function loadDashboardPayout(options: {
  currentPeriod: { startDate: string; endDate: string };
  previousPeriod: { startDate: string; endDate: string } | null;
  storeNames?: string[];
}): Promise<{ current: number; previous: number | null }> {
  try {
    const sql = await getDatabaseClient();
    const filterStores = Boolean(options.storeNames && options.storeNames.length > 0);
    const storeNames = options.storeNames || [];
    const curStart = options.currentPeriod.startDate;
    const curEnd = options.currentPeriod.endDate;

    const [curRow] = await sql<{ total: string }[]>`
      SELECT COALESCE(SUM(payout_amount), 0) AS total
      FROM accounting_payout_disbursements
      WHERE payout_status = 'Done'
        ${curStart ? sql`AND acknowledged_date >= ${curStart}::date` : sql``}
        ${curEnd ? sql`AND acknowledged_date <= ${curEnd}::date` : sql``}
        ${filterStores ? sql`AND store_name = ANY(${storeNames})` : sql``}
    `;
    const current = Number(curRow?.total || 0);

    let previous: number | null = null;
    if (options.previousPeriod?.startDate || options.previousPeriod?.endDate) {
      const prevStart = options.previousPeriod.startDate;
      const prevEnd = options.previousPeriod.endDate;
      const [prevRow] = await sql<{ total: string }[]>`
        SELECT COALESCE(SUM(payout_amount), 0) AS total
        FROM accounting_payout_disbursements
        WHERE payout_status = 'Done'
          ${prevStart ? sql`AND acknowledged_date >= ${prevStart}::date` : sql``}
          ${prevEnd ? sql`AND acknowledged_date <= ${prevEnd}::date` : sql``}
          ${filterStores ? sql`AND store_name = ANY(${storeNames})` : sql``}
      `;
      previous = Number(prevRow?.total || 0);
    }

    return { current, previous };
  } catch (err) {
    console.warn("Lỗi khi load payout dashboard:", err);
    return { current: 0, previous: null };
  }
}

/**
 * Tổng hợp P&L cho Dashboard: FBA dùng đúng công thức listFbaDaily (khớp tab FBA và báo cáo Lark),
 * FBM dùng listFbmDaily (khớp tab FBM); kênh của từng store lấy theo cột Team (xem storeChannels),
 * mỗi store chỉ 1 truy vấn bao trọn kỳ hiện tại + kỳ trước + các tháng từ đầu năm rồi cắt trong bộ nhớ.
 */
export async function getAccountingDashboard(options: {
  startDate?: string;
  endDate?: string;
  storeIds?: string[];
  compare?: DashboardCompareMode;
  /** Bỏ qua cache (nút Refresh). */
  fresh?: boolean;
  team?: string;
  allowedChannels?: DashboardAllowedChannels;
  /** Quyền xem số tiền giải ngân (admin hoặc accountant) */
  canViewPayout?: boolean;
  /** Tính cả FBA lẫn FBM của mọi store, không theo cột Team (tổng toàn công ty của KPI kinh doanh). */
  allChannels?: boolean;
}): Promise<AccountingDashboardData> {
  const channelsOf = (s: { id: string; team?: string | null }): DashboardChannel[] => {
    if (!options.allChannels) return storeChannels(s.team, options.team, options.allowedChannels?.(s.id));
    const allowed = options.allowedChannels?.(s.id);
    return (["Amazon", "Merchant"] as const).filter((c) => !allowed || allowed.includes(c === "Merchant" ? "FBM" : "FBA"));
  };
  const [allStores, latestDate, cache] = await Promise.all([
    listStores(),
    getDashboardLatestDate(),
    getDashboardCacheScope(Boolean(options.fresh)),
  ]);
  const requested = new Set((options.storeIds ?? []).filter(Boolean));
  // Chọn theo team: chỉ giữ các store thuộc team đó (vd FBA 2 = mọi store có "FBA 2" trong cột Team).
  const stores = allStores.filter(
    (s) =>
      (!requested.size || requested.has(s.id)) &&
      (!options.team || storeHasTeam(s.team, options.team)) &&
      channelsOf(s).length > 0,
  );

  const periods = resolveDashboardPeriods(
    options.startDate ?? "",
    options.endDate ?? "",
    latestDate,
    options.compare,
  );
  const monthShift = periods.trendStartDate ? monthlyCompareShift(options.compare ?? "prev") : 0;
  const compareTrend = monthShift
    ? { startDate: shiftMonths(periods.trendStartDate, -monthShift), endDate: shiftMonths(periods.current.endDate, -monthShift) }
    : null;
  const fetchStart = [periods.previous?.startDate, periods.trendStartDate, periods.current.startDate, compareTrend?.startDate]
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const fetchEnd = periods.current.endDate;

  const hasRange = Boolean(fetchStart && fetchEnd);
  // Giá trị tồn và tiền về (nếu được phép) chạy song song với số liệu ngày (không chờ nhau)
  const fbaStoreIds = stores.filter((s) => channelsOf(s).includes("Amazon")).map((s) => s.id);
  const stockPromise = loadStockValues(cache, fbaStoreIds, periods.current.endDate);
  const storagePromise =
    hasRange && fbaStoreIds.length > 0
      ? queryDashboardStorageEstimate(fbaStoreIds, periods.current.startDate, periods.current.endDate).catch(() => null)
      : Promise.resolve(null);
  const payoutPromise = options.canViewPayout
    ? loadDashboardPayout({
        currentPeriod: {
          startDate: options.startDate || periods.current.startDate,
          endDate: options.endDate || periods.current.endDate,
        },
        previousPeriod: periods.previous,
        storeNames: requested.size || options.team ? stores.map((s) => s.name.toUpperCase()) : undefined,
      })
    : Promise.resolve(null);
  const perStore = await Promise.all(
    stores.map(async (store) => {
      const channels = await Promise.all(
        channelsOf(store).map(async (channel) => ({
          channel: channel === "Merchant" ? ("FBM" as const) : ("FBA" as const),
          items: await loadStoreDaily(cache, store.id, hasRange ? fetchStart : "", hasRange ? fetchEnd : "", channel),
        })),
      );
      // Store chạy cả FBA và FBM: ghép dòng ngày của 2 kênh (các phép tổng hợp đều cộng theo dòng).
      return { store, channels, items: channels.flatMap((c) => c.items) };
    }),
  );
  const [stockValues, payout, storageEstimate] = await Promise.all([stockPromise, payoutPromise, storagePromise]);
  const periodTotals = (items: FbaDailyItem[]) => ({
    current: summarize(items.filter((it) => inRange(it.date, periods.current))),
    previous: periods.previous ? summarize(items.filter((it) => inRange(it.date, periods.previous!))) : null,
  });

  const allItems = perStore.flatMap((s) => s.items);
  const currentItems = allItems.filter((it) => inRange(it.date, periods.current));
  const previousItems = periods.previous ? allItems.filter((it) => inRange(it.date, periods.previous!)) : [];
  const trendItems = allItems.filter((it) => !periods.trendStartDate || it.date >= periods.trendStartDate);

  // Ghép điểm kỳ so sánh: ngày thứ i của kỳ hiện tại ↔ ngày thứ i của kỳ trước.
  const previousByDate = new Map(bucket(previousItems, (d) => d).map((p) => [p.key, p]));
  const daily = bucket(currentItems, (d) => d).map((p) => {
    if (!periods.previous) return p;
    const cmpDate = addDays(periods.previous.startDate, inclusiveDayCount(periods.current.startDate, p.key) - 1);
    const compare = cmpDate <= periods.previous.endDate ? previousByDate.get(cmpDate) ?? emptyPoint(cmpDate) : null;
    return { ...p, compare };
  });

  // Theo tháng: so với cùng tháng năm trước / tháng liền trước (tháng cuối kẹp cùng số ngày).
  const compareMonths = compareTrend
    ? new Map(bucket(allItems.filter((it) => inRange(it.date, compareTrend)), (d) => d.slice(0, 7)).map((p) => [p.key, p]))
    : null;
  const monthly = bucket(trendItems, (d) => d.slice(0, 7)).map((p) => {
    if (!compareMonths) return p;
    const cmpKey = shiftMonths(`${p.key}-01`, -monthShift).slice(0, 7);
    return { ...p, compare: compareMonths.get(cmpKey) ?? emptyPoint(cmpKey) };
  });

  // Store đang chọn chưa có số đến latestDate (ghi chú ở cuối trang)
  const storeLatest = await getStoreLatestDates().catch(() => new Map<string, string>());
  const lagging = stores
    .map((s) => ({ name: s.name, through: storeLatest.get(s.id) ?? null }))
    .filter((s) => !s.through || s.through < latestDate);

  return {
    latestDate,
    dataLag: lagging.length ? { stores: lagging } : null,
    period: periods.current,
    previousPeriod: periods.previous,
    stores: stores.map((s) => ({ id: s.id, name: s.name, marketplace: s.marketplace })),
    current: summarize(currentItems),
    previous: periods.previous ? summarize(previousItems) : null,
    payout,
    storageEstimate,
    daily,
    monthly,
    monthlyCompareShift: monthShift,
    byStore: perStore.map(({ store, channels, items }) => ({
      storeId: store.id,
      storeName: store.name,
      marketplace: store.marketplace,
      ...periodTotals(items),
      channels: channels.map((c) => c.channel),
      byChannel: channels.length > 1
        ? channels.map((c) => ({ channel: c.channel, ...periodTotals(c.items), ...stockFields(stockValues, store.id, c.channel === "FBA") }))
        : undefined,
      ...stockFields(stockValues, store.id, channels.some((c) => c.channel === "FBA")),
    })),
    trendStartDate: periods.trendStartDate,
    days: sumByDate(allItems),
  };
}

// ----------------- TOP SẢN PHẨM -----------------

/** Mọi danh sách Top trả 10 dòng: giao diện hiện 5, bấm "Xem thêm" mở đủ 10. */
const TOP_PRODUCTS_LIMIT = 10;

/**
 * Gom SKU theo ngách / phôi (bỏ SKU chưa khai báo), cộng Units · Revenue · Profit · Ads rồi xếp theo Profit.
 * Tên nhóm so khớp không phân biệt hoa thường / khoảng trắng thừa.
 */
function topGroups(items: TopProductItem[], groupOf: (i: TopProductItem) => string | null): TopGroupItem[] {
  const groups = new Map<string, TopGroupItem & { adsFee: number; stores: Set<string>; bestProfit: number }>();
  for (const i of items) {
    const name = groupOf(i)?.replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    let g = groups.get(key);
    if (!g) {
      g = { name, skuCount: 0, storeNames: [], stores: new Set(), imageUrl: null, bestProfit: -Infinity, units: 0, revenue: 0, profit: 0, adsFee: 0, margin: 0, tacos: 0 };
      groups.set(key, g);
    }
    g.skuCount += 1;
    g.stores.add(i.storeName);
    g.units += i.units;
    g.revenue += i.revenue;
    g.profit += i.profit;
    g.adsFee += i.adsFee;
    if (i.imageUrl && i.profit > g.bestProfit) {
      g.imageUrl = i.imageUrl;
      g.bestProfit = i.profit;
    }
  }
  return Array.from(groups.values())
    .filter((g) => g.profit > 0)
    .sort((a, b) => b.profit - a.profit || b.revenue - a.revenue)
    .slice(0, TOP_PRODUCTS_LIMIT)
    .map(({ name, skuCount, stores, imageUrl, units, revenue, profit, adsFee }) => ({
      name,
      skuCount,
      storeNames: Array.from(stores).sort(),
      imageUrl,
      units,
      revenue,
      profit,
      margin: revenue > 0 ? profit / revenue : 0,
      tacos: revenue > 0 ? adsFee / revenue : 0,
    }));
}

/** Số liệu 1 SKU của 1 store trong kỳ (chỉ giữ các trường Top cần để cache gọn). */
interface SkuPerformance {
  sku: string;
  asin: string | null;
  productType: string | null;
  niche: string | null;
  imageUrl: string | null;
  units: number;
  revenue: number;
  profit: number;
  adsFee: number;
  revenueAds: number;
  basecost: number;
}

// Dùng đúng công thức tab SKU WIN (FBA) / LỌC SKU CỐ ĐỊNH (FBM). Cache theo store + kênh + kỳ:
// đổi cụm store / team chỉ phải tính các store chưa có trong cache rồi xếp hạng lại trong bộ nhớ.
function loadStoreSkuPerformance(
  cache: DashboardCacheScope,
  storeId: string,
  startDate: string,
  endDate: string,
  channel: DashboardChannel,
): Promise<SkuPerformance[]> {
  // Khoảng đã qua hẳn (trước cửa sổ gần đây) dùng phiên bản dữ liệu cũ → không nguội mỗi lần crawler ghi
  return stampedValue(
    cache,
    `${DASHBOARD_CACHE_PREFIX}sku7:${storeId}:${startDate || "all"}:${endDate || "all"}:${channel === "Merchant" ? "fbm" : "fba"}`,
    rangeStamp(cache, endDate),
    async () => {
      const options = { status: "all", startDate, endDate, limit: 100_000, includeAllTime: false };
      const [res, nonFbaSkus] = await Promise.all([
        channel === "Merchant" ? listFbmSkuFixed(storeId, options) : listSkuWin(storeId, options),
        channel === "Merchant" ? Promise.resolve(new Set<string>()) : loadNonFbaSkus(storeId),
      ]);
      return res.items
        .filter((i) => !nonFbaSkus.has(i.sku))
        // Giữ cả SKU chỉ có hoàn hàng / phí trong kỳ (profit ≠ 0) — bỏ đi thì mất Refund, Profit cao hơn BÁO CÁO TUẦN
        .filter((i) => i.quantity > 0 || i.revenue !== 0 || i.ads_fee > 0 || i.profit !== 0)
        .map((i) => ({
          sku: i.sku,
          asin: i.asin,
          productType: i.product_type || null,
          niche: i.niche || null,
          imageUrl: i.mockup_url || i.mockup || null,
          units: i.quantity,
          revenue: i.revenue,
          profit: i.profit,
          adsFee: i.ads_fee,
          revenueAds: i.revenue_ads,
          basecost: i.basecost,
        }));
    },
  );
}

/**
 * SKU trong bảng mã FBA nhưng Loại khác FBA (vd bảng mã cũ lẫn dòng FBM): SKU WIN vẫn gán Ads theo portfolio cho
 * các SKU này nên chúng hiện thành "FBA" lỗ toàn tiền Ads — Top bỏ qua, FBM đã có ở kênh Merchant.
 */
async function loadNonFbaSkus(storeId: string): Promise<Set<string>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ sku: string }[]>`
    SELECT DISTINCT sku FROM accounting_sku_master
    WHERE store_id = ${storeId} AND deleted_at IS NULL
      AND UPPER(TRIM(COALESCE(loai, 'FBA'))) NOT IN ('FBA', '')
  `;
  return new Set(rows.map((r) => r.sku));
}

/** Tên sản phẩm (product-name của đơn gần nhất trong kỳ) cho các SKU lọt Top. */
async function loadProductNames(items: TopProductItem[], startDate: string, endDate: string) {
  if (!items.length) return new Map<string, string>();
  const sql = await getDatabaseClient();
  const rows = await sql<{ store_id: string; sku: string; product_name: string }[]>`
    SELECT DISTINCT ON (store_id, sku) store_id::text, sku, product_name
    FROM accounting_orders
    WHERE store_id IN ${sql([...new Set(items.map((i) => i.storeId))])}
      AND sku IN ${sql([...new Set(items.map((i) => i.sku))])}
      ${startDate && endDate ? sql`AND date >= ${startDate}::date AND date <= ${endDate}::date` : sql``}
      AND COALESCE(product_name, '') <> ''
    ORDER BY store_id, sku, date DESC
  `;
  return new Map(rows.map((r) => [`${r.store_id}|${r.sku}`, r.product_name]));
}

/**
 * Top sản phẩm của Dashboard (kỳ hiện tại): top Profit, top Revenue, top Loss (theo SKU), top Ngách và top Phôi (gộp SKU, theo Profit).
 * Cùng bộ lọc store / team và cùng quy tắc kênh theo Team với getAccountingDashboard.
 * Tách khỏi getAccountingDashboard để phần tổng quan hiện ngay, bảng Top tải sau.
 */
export async function getDashboardTopProducts(options: {
  startDate?: string;
  endDate?: string;
  storeIds?: string[];
  team?: string;
  allowedChannels?: DashboardAllowedChannels;
}): Promise<DashboardTopProducts> {
  const [allStores, latestDate, cache] = await Promise.all([
    listStores(),
    getDashboardLatestDate(),
    getDashboardCacheScope(),
  ]);
  const requested = new Set((options.storeIds ?? []).filter(Boolean));
  const stores = allStores.filter(
    (s) =>
      (!requested.size || requested.has(s.id)) &&
      (!options.team || storeHasTeam(s.team, options.team)) &&
      storeChannels(s.team, options.team, options.allowedChannels?.(s.id)).length > 0,
  );
  const period = resolveDashboardPeriods(options.startDate ?? "", options.endDate ?? "", latestDate, "none").current;
  const empty = (): TopProductLists => ({ profit: [], revenue: [], loss: [], niche: [], productType: [] });
  // Kỳ rỗng = "Toàn thời gian": SKU WIN / LỌC SKU CỐ ĐỊNH tính trên toàn bộ dữ liệu như phần tổng quan Dashboard.
  if (!stores.length) return { period, channels: [], FBA: empty(), FBM: empty() };

  const rows = (
    await Promise.all(
      stores.flatMap((store) =>
        storeChannels(store.team, options.team, options.allowedChannels?.(store.id)).map(async (channel) =>
          (await loadStoreSkuPerformance(cache, store.id, period.startDate, period.endDate, channel)).map(
            (r): TopProductItem => ({
              storeId: store.id,
              storeName: store.name,
              channel: channel === "Merchant" ? "FBM" : "FBA",
              sku: r.sku,
              asin: r.asin,
              productName: "",
              productType: r.productType,
              niche: r.niche,
              imageUrl: r.imageUrl,
              units: r.units,
              revenue: r.revenue,
              profit: r.profit,
              adsFee: r.adsFee,
              margin: r.revenue > 0 ? r.profit / r.revenue : 0,
              acos: r.revenueAds > 0 ? r.adsFee / r.revenueAds : 0,
              tacos: r.revenue > 0 ? r.adsFee / r.revenue : 0,
            }),
          ),
        ),
      ),
    )
  ).flat();

  const channels = (["FBA", "FBM"] as const).filter((c) =>
    stores.some((store) => storeChannels(store.team, options.team, options.allowedChannels?.(store.id)).includes(c === "FBM" ? "Merchant" : "Amazon")),
  );
  const topLists = (channel: "FBA" | "FBM"): TopProductLists => {
    const channelRows = rows.filter((i) => i.channel === channel);
    const top = (filter: (i: TopProductItem) => boolean, compare: (a: TopProductItem, b: TopProductItem) => number) =>
      channelRows.filter(filter).sort(compare).slice(0, TOP_PRODUCTS_LIMIT);
    return {
      profit: top((i) => i.profit > 0, (a, b) => b.profit - a.profit),
      revenue: top((i) => i.revenue > 0, (a, b) => b.revenue - a.revenue),
      loss: top((i) => i.profit < 0, (a, b) => a.profit - b.profit),
      niche: topGroups(channelRows, (i) => i.niche),
      productType: topGroups(channelRows, (i) => i.productType),
    };
  };
  const byChannel = { FBA: topLists("FBA"), FBM: topLists("FBM") };

  const names = await loadProductNames(
    Object.values(byChannel).flatMap((l) => [...l.profit, ...l.revenue, ...l.loss]),
    period.startDate,
    period.endDate,
  );
  const withName = (i: TopProductItem) => ({ ...i, productName: names.get(`${i.storeId}|${i.sku}`) || i.sku });
  const named = (l: TopProductLists): TopProductLists => ({
    profit: l.profit.map(withName),
    revenue: l.revenue.map(withName),
    loss: l.loss.map(withName),
    niche: l.niche,
    productType: l.productType,
  });
  return { period, channels, FBA: named(byChannel.FBA), FBM: named(byChannel.FBM) };
}

// ----------------- STORES PERFORMANCE THEO NHÓM SKU (WIN / TEST) -----------------

/**
 * Nhóm SKU theo cột Trạng thái của Bảng mã FBA: Win = "Phát triển", Test = "Test".
 * FBM tính như BÁO CÁO TUẦN: Win = toàn bộ FBM của store (tab FBM của BÁO CÁO THÁNG), Test không có FBM.
 */
export type DashboardSkuGroup = "win" | "test";
const SKU_GROUP_STATUS: Record<DashboardSkuGroup, string> = { win: "phát triển", test: "test" };

export interface DashboardSkuGroupData {
  group: DashboardSkuGroup;
  period: { startDate: string; endDate: string };
  /** Cùng dạng byStore của getAccountingDashboard nhưng chỉ cộng các SKU thuộc nhóm (previous = null). */
  byStore: DashboardStoreRow[];
  current: DashboardTotals;
}

/**
 * SKU FBA của nhóm trong BẢNG MÃ (accounting_sku_master, Loại FBA), khoá `${storeId}|FBA`.
 * Mỗi SKU lấy dòng đầu trong bảng (như KPI kinh doanh) rồi mới xét trạng thái. FBM không lọc theo Bảng mã.
 */
/**
 * SKU FBA của nhóm theo trạng thái Bảng mã. Có kpiMonth (YYYY-MM) thì chia như trang KPI kinh doanh:
 * SKU "Phát triển" có Tháng đánh giá ≥ kpiMonth tháng đó vẫn tính là Test (chưa lên Win).
 */
async function loadGroupSkus(storeIds: string[], group: DashboardSkuGroup, kpiMonth?: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!storeIds.length) return out;
  const sql = await getDatabaseClient();
  const status = SKU_GROUP_STATUS[group];
  const rows = await sql<{ store_id: string; sku: string; status: string; eval_month: string }[]>`
    SELECT store_id::text, sku, LOWER(TRIM(COALESCE(status, ''))) AS status, LEFT(COALESCE(thang_danh_gia, ''), 7) AS eval_month FROM (
      SELECT DISTINCT ON (store_id, sku) store_id, sku, status, thang_danh_gia
      FROM accounting_sku_master
      WHERE store_id::text IN ${sql(storeIds)} AND deleted_at IS NULL
        AND UPPER(TRIM(COALESCE(NULLIF(loai, ''), 'FBA'))) = 'FBA'
      ORDER BY store_id, sku, row_order NULLS LAST, updated_at DESC
    ) m
    WHERE LOWER(TRIM(COALESCE(status, ''))) IN (${SKU_GROUP_STATUS.win}, ${SKU_GROUP_STATUS.test})
  `;
  const fba = rows.filter((r) => {
    if (!kpiMonth) return r.status === status;
    const graduating = r.status === SKU_GROUP_STATUS.win && /^\d{4}-\d{2}$/.test(r.eval_month) && r.eval_month >= kpiMonth;
    return group === "win" ? r.status === SKU_GROUP_STATUS.win && !graduating : r.status === SKU_GROUP_STATUS.test || graduating;
  });
  for (const r of fba) {
    const key = `${r.store_id}|FBA`;
    if (!out.has(key)) out.set(key, new Set());
    out.get(key)!.add(r.sku);
  }
  return out;
}

/**
 * Tồn + Giá trị tồn theo store tại NGÀY CUỐI KỲ đang xem (dashboard-stock.ts): ảnh chụp Inventory Ledger FBA + AWD mới nhất
 * không quá ngày đó, ghép Bảng mã theo SKU, Giá trị = Tồn × Giá TB năm (như cột "Giá trị tồn" của BẢNG MÃ).
 * Truyền status để chỉ cộng SKU của nhóm (Win = "phát triển", Test = "test").
 */
async function loadStockValues(
  cache: DashboardCacheScope,
  storeIds: string[],
  asOf: string,
  status?: string,
): Promise<Map<string, StoreStockAt | null>> {
  if (!storeIds.length || !asOf) return new Map();
  // Cache theo từng store + ngày (đổi lựa chọn store không phải tính lại). Ledger / AWD / Inbound tăng phiên bản dữ liệu
  // (migration 150) nên stamp chỉ cần phiên bản dữ liệu (trước đây hết hạn mỗi 5 phút → hay phải tính lại).
  // Vẫn truy vấn riêng từng store: gộp nhiều store vào 1 truy vấn đo trên DB thật chậm hơn (~1,1 s so với ~0,5 s).
  const values = await stampedParts<StoreStockAt | null>(
    cache,
    storeIds.map((id) => ({
      id,
      key: `${DASHBOARD_CACHE_PREFIX}avail2-at:${id}:${asOf}:${status || "all"}`,
      stamp: recentStamp(cache),
    })),
    async (ids) => {
      const rows = await Promise.all(ids.map((id) => queryAvailableNowAt([id], asOf, status)));
      return new Map(ids.map((id, i) => [id, rows[i].get(id) ?? null]));
    },
    `avail2-at:${asOf}:${status || "all"}`,
  );
  return new Map(storeIds.map((id) => [id, values.get(id) ?? null]));
}

/** Các trường tồn của 1 dòng store / kênh: kênh FBA lấy số tại ngày cuối kỳ, FBM → null */
function stockFields(stock: Map<string, StoreStockAt | null>, storeId: string, isFba: boolean) {
  if (!isFba) return { stockValue: null, stockUnits: null, stockDate: null };
  const v = stock.get(storeId);
  return v ? { stockValue: v.value, stockUnits: v.units, stockDate: v.snapshotDate } : { stockValue: 0, stockUnits: null, stockDate: null };
}

/** Tổng của các SKU (cùng công thức SKU WIN / LỌC SKU CỐ ĐỊNH như Top sản phẩm). */
function skuTotals(items: SkuPerformance[]): DashboardTotals {
  let revenue = 0, quantity = 0, adsFee = 0, profit = 0, revenueAds = 0, basecost = 0;
  for (const i of items) {
    basecost += i.basecost || 0;
    revenue += i.revenue;
    quantity += i.units;
    adsFee += i.adsFee;
    profit += i.profit;
    revenueAds += i.revenueAds;
  }
  return {
    days: 0,
    revenue,
    quantity,
    orders: 0,
    adsFee,
    basecost,
    amazonFee: 0,
    tax: 0,
    promotion: 0,
    returnCost: 0,
    serviceCost: 0,
    profit,
    netProfit: profit,
    revenueAds,
    clicks: 0,
    margin: revenue > 0 ? profit / revenue : 0,
    netMargin: revenue > 0 ? profit / revenue : 0,
    roi: basecost > 0 ? profit / basecost : 0,
    tacos: revenue > 0 ? adsFee / revenue : 0,
    acos: revenueAds > 0 ? adsFee / revenueAds : 0,
  };
}

/**
 * Stores Performance chỉ tính SKU Win (Bảng mã trạng thái "Phát triển") hoặc SKU Test (trạng thái "Test"):
 * cộng số liệu từng SKU (SKU WIN cho FBA, LỌC SKU CỐ ĐỊNH cho FBM) của SKU thuộc nhóm, khớp Loại của Bảng mã với kênh.
 * Cùng bộ lọc store / team / phân quyền kênh với getAccountingDashboard.
 */
export async function getDashboardSkuGroup(options: {
  group: DashboardSkuGroup;
  startDate?: string;
  endDate?: string;
  storeIds?: string[];
  team?: string;
  allowedChannels?: DashboardAllowedChannels;
  /** YYYY-MM: chia Win / Test như trang KPI kinh doanh của tháng đó (SKU chưa tới Tháng đánh giá vẫn là Test) */
  kpiMonth?: string;
  /** Bỏ qua truy vấn tồn kho khi caller (vd Báo cáo tuần) tự tính tồn kho riêng */
  skipStock?: boolean;
}): Promise<DashboardSkuGroupData> {
  const [allStores, latestDate, cache] = await Promise.all([
    listStores(),
    getDashboardLatestDate(),
    getDashboardCacheScope(),
  ]);
  const requested = new Set((options.storeIds ?? []).filter(Boolean));
  const stores = allStores.filter(
    (s) =>
      (!requested.size || requested.has(s.id)) &&
      (!options.team || storeHasTeam(s.team, options.team)) &&
      storeChannels(s.team, options.team, options.allowedChannels?.(s.id)).length > 0,
  );
  const period = resolveDashboardPeriods(options.startDate ?? "", options.endDate ?? "", latestDate, "none").current;
  const [groupSkus, stockValues] = await Promise.all([
    loadGroupSkus(stores.map((s) => s.id), options.group, options.kpiMonth),
    options.skipStock
      ? Promise.resolve(new Map<string, StoreStockAt | null>())
      : loadStockValues(cache, stores.map((s) => s.id), period.endDate, SKU_GROUP_STATUS[options.group]),
  ]);

  const perStore = await Promise.all(
    stores.map(async (store) => {
      const channels = await Promise.all(
        storeChannels(store.team, options.team, options.allowedChannels?.(store.id)).map(async (channel) => {
          const label = channel === "Merchant" ? ("FBM" as const) : ("FBA" as const);
          // FBM: Win = toàn bộ FBM của store, Test = không có (như BÁO CÁO TUẦN)
          if (label === "FBM") {
            const items =
              options.group === "win" ? await loadStoreSkuPerformance(cache, store.id, period.startDate, period.endDate, channel) : [];
            return { channel: label, items };
          }
          const skus = groupSkus.get(`${store.id}|${label}`);
          const items = skus?.size
            ? (await loadStoreSkuPerformance(cache, store.id, period.startDate, period.endDate, channel)).filter((i) => skus.has(i.sku))
            : [];
          return { channel: label, items };
        }),
      );
      return { store, channels };
    }),
  );

  const byStore: DashboardStoreRow[] = perStore.map(({ store, channels }) => ({
    storeId: store.id,
    storeName: store.name,
    marketplace: store.marketplace,
    current: skuTotals(channels.flatMap((c) => c.items)),
    previous: null,
    channels: channels.map((c) => c.channel),
    byChannel:
      channels.length > 1
        ? channels.map((c) => ({
            channel: c.channel,
            current: skuTotals(c.items),
            previous: null,
            ...stockFields(stockValues, store.id, c.channel === "FBA"),
          }))
        : undefined,
    ...stockFields(stockValues, store.id, channels.some((c) => c.channel === "FBA")),
  }));
  return {
    group: options.group,
    period,
    byStore,
    current: skuTotals(perStore.flatMap((s) => s.channels.flatMap((c) => c.items))),
  };
}
