import "server-only";

// Tool của agent đối soát kế toán: 7 tool dùng chung cho MỌI chỉ số trong danh mục (lib/metrics/accounting).
// Thêm chỉ số mới = khai báo thêm trong definitions.ts, không cần thêm tool.

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import { storeChannelsFor } from "@/lib/accounting/access";
import type { DashboardCompareMode } from "@/lib/accounting/dashboard-periods";
import { getKpi } from "@/lib/accounting/kpi-db";
import { getKqkdAll } from "@/lib/accounting/kqkd-db";
import { queryLiveStock } from "@/lib/accounting/live-inventory";
import { getWeeklyReport } from "@/lib/accounting/weekly-report";
import { getDatabaseClient } from "@/lib/db";
import { accountingMetrics, type AccountingMetricRow } from "@/lib/metrics/accounting/definitions";
import {
  loadPnlSnapshot,
  loadSkuSegments,
  resolveAccountingQuery,
  type AccountingAgentScope,
  type AccountingQuery,
  type PnlSnapshot,
} from "@/lib/metrics/accounting/source";
import { ACCOUNTING_CHECK_IDS, runAccountingChecks } from "@/lib/metrics/accounting/checks";
import { TRACEABLE_METRICS, traceAccountingSource } from "@/lib/metrics/accounting/trace";
import { breakdownMetric, compareBreakdown, compareMetric, describeMetric, explainMetric, roundFor } from "@/lib/metrics/engine";
import type { MetricDefinition, MetricSegment } from "@/lib/metrics/types";

/** Phạm vi 1 lượt chạy: quyền của người hỏi + bộ nhớ đệm snapshot (các tool gọi lại cùng phạm vi không tính lại). */
export interface AccountingRunScope extends AccountingAgentScope {
  snapshots: Map<string, Promise<PnlSnapshot>>;
}

type Tool<I> = AgentTool<AccountingRunScope, I>;

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD");
const scopeFields = {
  storeNames: z
    .array(z.string().min(1).max(100))
    .max(30)
    .optional()
    .describe("Tên store (vd ['LIMIMA']). Bỏ trống = mọi store người hỏi được xem."),
  storeIds: z.array(z.string().max(64)).max(30).optional().describe("Id store (khi bối cảnh màn hình đã cho sẵn id)."),
  team: z.string().max(40).optional().describe("Lọc theo team như Dashboard, vd 'FBA 1', 'FBA 2', 'FBM'."),
  startDate: DATE.describe("Ngày đầu kỳ YYYY-MM-DD"),
  endDate: DATE.describe("Ngày cuối kỳ YYYY-MM-DD (tự cắt về ngày có dữ liệu mới nhất)"),
};
const metricField = z
  .string()
  .min(1)
  .max(60)
  .describe(`Mã chỉ số: ${accountingMetrics.list().map((m) => m.id).join(", ")} (nhận cả tên tiếng Việt).`);

function requireMetric(query: string): MetricDefinition<AccountingMetricRow> {
  const def = accountingMetrics.find(query);
  if (!def) {
    throw new Error(`Không có chỉ số "${query}". Chỉ số hợp lệ: ${accountingMetrics.list().map((m) => `${m.id} (${m.label})`).join(", ")}`);
  }
  return def;
}

function snapshot(scope: AccountingRunScope, query: AccountingQuery, compare: DashboardCompareMode = "none") {
  const resolved = resolveAccountingQuery(scope, query);
  const key = JSON.stringify([resolved, compare]);
  let promise = scope.snapshots.get(key);
  if (!promise) {
    promise = loadPnlSnapshot(scope, resolved, compare);
    scope.snapshots.set(key, promise);
    promise.catch(() => scope.snapshots.delete(key));
  }
  return promise;
}

/** Câu duy nhất agent được nói khi người không phải admin hỏi Payout (không giải thích ai được xem). */
export const PAYOUT_DENIED = "Tôi không có quyền đưa thông tin này cho bạn.";

function assertPayoutAllowed(scope: AccountingRunScope, def: MetricDefinition<AccountingMetricRow>) {
  if (def.id === "payout" && !scope.canViewPayout) throw new Error(PAYOUT_DENIED);
}

/**
 * Từng bước tính của 1 chỉ số, đi hết cây phụ thuộc (Margin → Profit, Revenue → Ad Spend, Base cost…):
 * mỗi bước = giá trị (nếu có dòng số liệu) + công thức + cách tính từ dữ liệu gốc theo kênh + nguồn dữ liệu.
 * Đây là phần "số này tính thế nào" để agent diễn giải cho kế toán.
 */
function calculationSteps(def: MetricDefinition<AccountingMetricRow>, channels: Set<string>, row?: AccountingMetricRow) {
  const order: string[] = [];
  const visit = (id: string) => {
    if (order.includes(id)) return;
    order.push(id);
    const m = accountingMetrics.require(id);
    if (m.kind === "derived") m.terms.forEach((t) => visit(t.metric));
    if (m.kind === "ratio") [m.numerator, m.denominator].forEach(visit);
  };
  visit(def.id);
  return order.map((id) => {
    const m = accountingMetrics.require(id);
    const how = [
      ...(m.rules?.common ?? []),
      ...(channels.has("FBA") ? (m.rules?.FBA ?? []).map((r) => `[FBA] ${r}`) : []),
      ...(channels.has("FBM") ? (m.rules?.FBM ?? []).map((r) => `[FBM] ${r}`) : []),
    ];
    return {
      label: m.label,
      ...(row ? { value: roundFor(m.unit, m.value(row)) } : {}),
      ...(m.kind !== "base" ? { formula: m.formula } : {}),
      ...(how.length ? { howCalculated: how } : {}),
      ...(m.sources?.length ? { source: m.sources } : {}),
    };
  });
}

/** Các kiểm tra dữ liệu liên quan tới 1 chỉ số: gộp theo cả cây công thức (Margin → Profit → Ad Spend…) + độ mới dữ liệu. */
export function relatedChecksOf(def: MetricDefinition<AccountingMetricRow>): string[] {
  const out = new Set<string>(["data_lag"]);
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const m = accountingMetrics.require(id);
    m.checks?.forEach((c) => out.add(c));
    if (m.kind === "derived") m.terms.forEach((t) => visit(t.metric));
    if (m.kind === "ratio") [m.numerator, m.denominator].forEach(visit);
  };
  visit(def.id);
  return [...out];
}

const channelsOf = (snap: PnlSnapshot) => new Set(snap.storeChannels.flatMap((s) => s.channels));
const periodInfo = (snap: PnlSnapshot) => ({
  period: snap.period,
  latestDataDate: snap.latestDate,
  stores: snap.stores.map((s) => s.name),
  dataLag: snap.dataLag?.stores ?? null,
});

async function segmentsFor(
  snap: PnlSnapshot,
  by: "store" | "channel" | "day" | "sku",
  which: "current" | "previous",
): Promise<MetricSegment<AccountingMetricRow>[]> {
  if (by === "store") return which === "current" ? snap.byStore : snap.previousByStore;
  if (by === "channel") return which === "current" ? snap.byChannel : snap.previousByChannel;
  if (by === "day") return which === "current" ? snap.byDay : [];
  const period = which === "current" ? snap.period : snap.previousPeriod;
  if (!period) return [];
  return loadSkuSegments(snap, period);
}

function allowedChannelSet(scope: AccountingRunScope): Set<string> {
  if (scope.access.full) return new Set(["FBA", "FBM"]);
  return new Set(scope.stores.flatMap((s) => storeChannelsFor(scope.access, s.id)));
}

function splitChannelStoreIds(
  targets: AccountingRunScope["stores"],
  scope: AccountingRunScope,
  requestedChannel?: "FBA" | "FBM",
) {
  const fbaIds: string[] = [];
  const fbmIds: string[] = [];
  for (const s of targets) {
    const ch = scope.access.full ? (["FBA", "FBM"] as const) : storeChannelsFor(scope.access, s.id);
    if ((!requestedChannel || requestedChannel === "FBA") && ch.includes("FBA")) fbaIds.push(s.id);
    if ((!requestedChannel || requestedChannel === "FBM") && ch.includes("FBM")) fbmIds.push(s.id);
  }
  return { fbaIds, fbmIds };
}

const listStores: Tool<Record<string, never>> = {
  name: "list_stores",
  label: "Xem danh sách store",
  permission: "read",
  description: "Danh sách store người hỏi được xem số kế toán, kèm kênh (FBA/FBM) được phân quyền.",
  input: z.object({}),
  async run(_input, ctx) {
    return ctx.scope.stores.map((s) => ({
      id: s.id,
      name: s.name,
      channels: storeChannelsFor(ctx.scope.access, s.id),
      marketplace: s.marketplace,
    }));
  },
};

const getDefinition: Tool<{ metric: string }> = {
  name: "get_metric_definition",
  label: "Tra công thức chỉ số",
  permission: "read",
  description:
    "Công thức, quy tắc tính (theo kênh FBA/FBM được xem), nguồn dữ liệu và các kiểm tra liên quan của 1 chỉ số. Dùng cho câu hỏi 'X tính thế nào', không cần số liệu.",
  input: z.object({ metric: metricField }),
  async run({ metric }, ctx) {
    const def = requireMetric(metric);
    assertPayoutAllowed(ctx.scope, def);
    return {
      ...describeMetric(def),
      inputs:
        def.kind === "derived"
          ? def.terms.map((t) => `${t.sign === 1 ? "+" : "−"} ${accountingMetrics.require(t.metric).label}`)
          : def.kind === "ratio"
            ? [`tử: ${accountingMetrics.require(def.numerator).label}`, `mẫu: ${accountingMetrics.require(def.denominator).label}`]
            : undefined,
      calculation: calculationSteps(def, allowedChannelSet(ctx.scope)),
      relatedChecks: def.checks,
    };
  },
};

const explain: Tool<{ metric: string } & AccountingQuery> = {
  name: "explain_metric",
  label: "Bóc tách công thức",
  permission: "read",
  description:
    "Giá trị của 1 chỉ số trong phạm vi (đúng số Dashboard), công thức, giá trị theo từng store, và `calculation`: TỪNG BƯỚC TÍNH (mỗi khoản: giá trị, công thức, cách tính từ dữ liệu gốc theo kênh FBA/FBM, nguồn dữ liệu). Bước đầu tiên khi giải thích một con số.",
  input: z.object({ metric: metricField, ...scopeFields }),
  async run({ metric, ...query }, ctx) {
    const def = requireMetric(metric);
    assertPayoutAllowed(ctx.scope, def);
    const snap = await snapshot(ctx.scope, query);
    return {
      ...periodInfo(snap),
      ...explainMetric(accountingMetrics, def, snap.total),
      byStore:
        snap.byStore.length > 1 && def.id !== "payout"
          ? snap.byStore.map((s) => ({ store: s.label, value: roundFor(def.unit, def.value(s.row)) }))
          : undefined,
      calculation: calculationSteps(def, channelsOf(snap), snap.total),
      relatedChecks: def.checks,
    };
  },
};

const compare: Tool<
  { metric: string; compareWith: "prev" | "yoy" | "custom"; compareStartDate?: string; compareEndDate?: string; segmentBy: "store" | "channel" | "sku" | "none"; top: number } & AccountingQuery
> = {
  name: "compare_metric",
  label: "So sánh với kỳ trước",
  permission: "read",
  description:
    "So sánh 1 chỉ số giữa kỳ hiện tại và kỳ so sánh, chia mức thay đổi về từng thành phần công thức (drivers) và về từng store / kênh / SKU (segments). Tổng đóng góp = mức thay đổi. Dùng cho câu hỏi 'tại sao tăng / giảm'.",
  input: z.object({
    metric: metricField,
    ...scopeFields,
    compareWith: z
      .enum(["prev", "yoy", "custom"])
      .default("prev")
      .describe("prev = kỳ liền trước cùng độ dài (như Dashboard), yoy = cùng kỳ năm trước, custom = tự chọn"),
    compareStartDate: DATE.optional().describe("Bắt buộc khi compareWith = custom"),
    compareEndDate: DATE.optional().describe("Bắt buộc khi compareWith = custom"),
    segmentBy: z.enum(["store", "channel", "sku", "none"]).default("store").describe("Tách mức thay đổi theo store / kênh / SKU"),
    top: z.number().int().min(1).max(30).default(10),
  }),
  async run({ metric, compareWith, compareStartDate, compareEndDate, segmentBy, top, ...query }, ctx) {
    const def = requireMetric(metric);
    assertPayoutAllowed(ctx.scope, def);
    let current: PnlSnapshot;
    let previous: { total: AccountingMetricRow; snap: PnlSnapshot; period: { startDate: string; endDate: string } };
    if (compareWith === "custom") {
      if (!compareStartDate || !compareEndDate) throw new Error("compareWith = custom cần compareStartDate và compareEndDate.");
      current = await snapshot(ctx.scope, query);
      const prevSnap = await snapshot(ctx.scope, { ...query, startDate: compareStartDate, endDate: compareEndDate });
      previous = { total: prevSnap.total, snap: prevSnap, period: prevSnap.period };
    } else {
      current = await snapshot(ctx.scope, query, compareWith);
      if (!current.previousTotal || !current.previousPeriod) throw new Error("Không xác định được kỳ so sánh.");
      previous = { total: current.previousTotal, snap: current, period: current.previousPeriod };
    }

    let segments: unknown;
    if (segmentBy !== "none" && def.id !== "payout") {
      const cur = await segmentsFor(current, segmentBy, "current");
      const prev =
        compareWith === "custom"
          ? await segmentsFor(previous.snap, segmentBy, "current")
          : await segmentsFor(current, segmentBy, "previous");
      segments = compareBreakdown(accountingMetrics, def, cur, prev, { current: current.total, previous: previous.total }, top);
    }
    return {
      ...periodInfo(current),
      comparePeriod: previous.period,
      ...compareMetric(accountingMetrics, def, current.total, previous.total),
      segments,
      segmentNote:
        segmentBy === "sku"
          ? "Theo SKU dùng công thức tab SKU WIN / LỌC SKU CỐ ĐỊNH; tổng SKU có thể lệch nhẹ so với tổng P&L."
          : undefined,
      relatedChecks: def.checks,
    };
  },
};

const breakdown: Tool<{ metric: string; by: "store" | "channel" | "day" | "sku"; top: number; storeName?: string } & AccountingQuery> = {
  name: "breakdown_metric",
  label: "Tách theo store / SKU / ngày",
  permission: "read",
  description:
    "Tách 1 chỉ số theo store / kênh / ngày / SKU: chỉ số cộng được thì trả giá trị + tỷ trọng; tỷ lệ (Margin, TACOS…) thì trả mức kéo lên / kéo xuống (impact) so với trung bình. Dùng để tìm store / SKU / ngày bất thường.",
  input: z.object({
    metric: metricField,
    ...scopeFields,
    by: z.enum(["store", "channel", "day", "sku"]),
    top: z.number().int().min(1).max(40).default(15),
  }),
  async run({ metric, by, top, ...query }, ctx) {
    const def = requireMetric(metric);
    if (def.id === "payout") throw new Error("Payout chỉ có tổng theo kỳ — dùng trace_source_rows để xem từng lần giải ngân.");
    const snap = await snapshot(ctx.scope, query);
    const segments = await segmentsFor(snap, by, "current");
    return {
      ...periodInfo(snap),
      by,
      ...breakdownMetric(accountingMetrics, def, segments, snap.total, top),
      note:
        by === "sku"
          ? "Theo SKU dùng công thức tab SKU WIN (FBA) / LỌC SKU CỐ ĐỊNH (FBM). 'unallocated' = phần tổng P&L không gán được cho SKU nào (Ads không khớp SKU, SKU ngoài Bảng mã, phí dịch vụ…)."
          : undefined,
    };
  },
};

const checks: Tool<{ metric?: string; checks?: string[] } & AccountingQuery> = {
  name: "check_data_quality",
  label: "Kiểm tra dữ liệu",
  permission: "read",
  description: `Kiểm tra dữ liệu có đủ / đúng không trong phạm vi: ${ACCOUNTING_CHECK_IDS.join(", ")}. Truyền metric để CHỈ chạy các kiểm tra ảnh hưởng tới chỉ số đó (nên dùng). Mỗi kiểm tra trả status ok / warning / info, summary, impact (ảnh hưởng tới chỉ số nào) và ví dụ.`,
  input: z.object({
    ...scopeFields,
    metric: metricField.optional().describe("Chỉ số đang giải thích — chỉ chạy kiểm tra liên quan tới chỉ số này"),
    checks: z.array(z.enum(ACCOUNTING_CHECK_IDS)).optional().describe("Chỉ định cụ thể; bỏ trống = theo metric, hoặc tất cả"),
  }),
  async run({ metric, checks: ids, ...query }, ctx) {
    const snap = await snapshot(ctx.scope, query);
    const selected = ids?.length ? ids : metric ? relatedChecksOf(requireMetric(metric)) : undefined;
    const results = await runAccountingChecks(snap, { checks: selected });
    // Chỉ trả kiểm tra có vấn đề cho model (đỡ token, đỡ bị nhắc lại "không có vấn đề gì" dài dòng)
    return { ...periodInfo(snap), checked: results.map((r) => r.id), issues: results.filter((r) => r.status !== "ok") };
  },
};

const trace: Tool<{ metric: (typeof TRACEABLE_METRICS)[number]; storeName: string; channel: "FBA" | "FBM"; startDate: string; endDate: string; sku?: string; limit: number }> = {
  name: "trace_source_rows",
  label: "Truy dòng dữ liệu gốc",
  permission: "read",
  description:
    "Lấy dòng dữ liệu gốc của 1 thành phần cho 1 store + 1 kênh (đơn hàng đã tính lại từng dòng, dòng ADS, refund, giải ngân, phí dịch vụ) và TỔNG của toàn bộ dòng để đối chiếu với số Dashboard. Có thể lọc 1 SKU.",
  input: z.object({
    metric: z.enum(TRACEABLE_METRICS).describe("Thành phần cần truy (không truy được chỉ số tổng hợp như profit — hãy truy từng thành phần)"),
    storeName: z.string().min(1).max(100),
    channel: z.enum(["FBA", "FBM"]),
    startDate: DATE,
    endDate: DATE,
    sku: z.string().max(120).optional(),
    limit: z.number().int().min(1).max(100).default(25),
  }),
  async run({ storeName, metric, ...rest }, ctx) {
    const def = requireMetric(metric);
    assertPayoutAllowed(ctx.scope, def);
    const snap = await snapshot(ctx.scope, { storeNames: [storeName], startDate: rest.startDate, endDate: rest.endDate });
    const storeId = snap.stores[0]?.id;
    if (!storeId) throw new Error(`Store ${storeName} không có số liệu trong phạm vi.`);
    return traceAccountingSource(snap, {
      metric,
      storeId,
      channel: rest.channel,
      startDate: snap.period.startDate,
      endDate: snap.period.endDate,
      sku: rest.sku,
      limit: rest.limit,
    });
  },
};

const getWeeklyReportTool: Tool<{ date?: string }> = {
  name: "get_weekly_report",
  label: "Đang đọc Báo cáo tuần (Prepaid / Cashflow / Payout tuần)",
  description: "Đọc số liệu Báo cáo tuần (Chủ nhật → Thứ 7): doanh số/lãi tuần theo store, hàng trả trước (Prepaid), dòng tiền tuần (Cashflow), Payout tuần (nếu có quyền) và ghi chú tuần.",
  permission: "read",
  input: z.object({
    date: DATE.optional().describe("Ngày bất kỳ trong tuần cần xem (YYYY-MM-DD). Bỏ trống = tuần mới nhất."),
  }),
  async run(input, ctx) {
    const date = input.date || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
    const report = await getWeeklyReport({
      date,
      allowedChannels: ctx.scope.access.full ? undefined : (id: string) => storeChannelsFor(ctx.scope.access, id),
      canViewPayout: ctx.scope.canViewPayout,
      canEditPrepaid: ctx.scope.canViewPayout,
    });
    return {
      week: report.week,
      previousWeek: report.previousWeek,
      dataThrough: report.dataThrough,
      brands: report.brands,
      stockPrepaid: report.stock.map((s) => ({
        store: s.label,
        stockUnits: s.units,
        stockValue: s.value,
        prepaidUnits: s.prepaidUnits,
        prepaidValue: s.prepaidValue,
      })),
      cashflow: ctx.scope.canViewPayout ? report.cashflow : null,
      payout: ctx.scope.canViewPayout ? report.payout : null,
      note: report.note,
    };
  },
};

const getKpiSummaryTool: Tool<{ storeName?: string; period?: string; limit?: number }> = {
  name: "get_kpi_summary",
  label: "Đang đọc KPI tháng của team",
  description: "Đọc mục tiêu và kết quả KPI tháng (YYYY-MM) theo store: tổng mục tiêu Win/Test, kết quả tháng hiện tại & tháng trước, và top SKU.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional().describe("Tên store cần xem (bỏ trống = mọi store được xem)"),
    period: z.string().regex(/^\d{4}-\d{2}$/, "Kỳ dạng YYYY-MM").optional().describe("Tháng cần xem YYYY-MM (bỏ trống = tháng hiện tại)"),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const period = input.period || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).slice(0, 7);
    const targets = input.storeName
      ? ctx.scope.stores.filter((s) => s.name.toLowerCase() === input.storeName!.trim().toLowerCase())
      : ctx.scope.stores;
    if (!targets.length) throw new Error(input.storeName ? `Không có quyền hoặc không tìm thấy store "${input.storeName}".` : "Không có store nào trong phạm vi.");
    const limit = input.limit ?? 8;
    const results = await Promise.all(
      targets.slice(0, 10).map(async (store) => {
        const kpi = await getKpi(store.id, period);
        const topSkus = [...kpi.skus]
          .sort((a, b) => (b.actual.cur?.revenue ?? 0) - (a.actual.cur?.revenue ?? 0))
          .slice(0, limit)
          .map((s) => ({
            sku: s.sku,
            status: s.status,
            revenue: s.actual.cur?.revenue ?? 0,
            quantity: s.actual.cur?.quantity ?? 0,
            profit: s.actual.cur?.profit ?? 0,
            targetUnits: s.target.cur?.units ?? null,
            targetPrice: s.target.cur?.price ?? null,
          }));
        return {
          store: store.name,
          team: store.team,
          period: kpi.period,
          teamTargets: kpi.teamTargets.cur,
          skuCount: kpi.skus.length,
          topSkus,
          note: kpi.note?.note ?? null,
        };
      }),
    );
    return { period, stores: results };
  },
};

function resolveTargetStores(scope: AccountingRunScope, storeName?: string) {
  const targets = storeName
    ? scope.stores.filter((s) => s.name.toLowerCase() === storeName.trim().toLowerCase())
    : scope.stores;
  if (!targets.length) {
    throw new Error(storeName ? `Không có quyền hoặc không tìm thấy store "${storeName}".` : "Không có store nào trong phạm vi.");
  }
  return {
    targets,
    storeIds: targets.map((s) => s.id),
    storeNameById: new Map(targets.map((s) => [s.id, s.name])),
  };
}

const getStockDetailsTool: Tool<{ storeName?: string; sku?: string; limit?: number }> = {
  name: "get_stock_details",
  label: "Đang đọc chi tiết tồn kho theo SKU",
  description: "Đọc tồn kho thực tế (FBA available, inbound, reserved, AWD, giá trị tồn) của 1 store hoặc tất cả store được xem theo từng SKU.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional().describe("Tên store cần kiểm tra tồn kho (bỏ trống = tất cả store được xem)"),
    sku: z.string().max(80).optional().describe("Lọc theo mã SKU (tìm gần đúng)"),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  async run(input, ctx) {
    const { targets } = resolveTargetStores(ctx.scope, input.storeName);
    const fbaTargets = ctx.scope.access.full
      ? targets
      : targets.filter((s) => storeChannelsFor(ctx.scope.access, s.id).includes("FBA"));
    if (!fbaTargets.length) {
      throw new Error("Bạn không có quyền xem tồn kho FBA/AWD của store này (tài khoản chỉ thuộc kênh FBM).");
    }
    const q = (input.sku ?? "").trim().toUpperCase();
    const snaps = await Promise.all(
      fbaTargets.slice(0, 12).map(async (store) => ({
        store: store.name,
        snap: await queryLiveStock(store.id),
      })),
    );
    const all = snaps.flatMap(({ store, snap }) =>
      Array.from(snap.bySku.entries()).map(([sku, item]) => ({ store, sku, ...item })),
    );
    const matched = q ? all.filter((item) => item.sku.includes(q)) : all;
    const sorted = matched.sort((a, b) => b.total - a.total).slice(0, input.limit ?? 20);
    return {
      stores: snaps.map((s) => ({
        store: s.store,
        fbaUpdatedAt: s.snap.fbaAt,
        awdUpdatedAt: s.snap.awdAt,
      })),
      totalSkus: all.length,
      matchedSkus: matched.length,
      totalAvailable: matched.reduce((s, x) => s + x.available, 0),
      totalInbound: matched.reduce((s, x) => s + x.fbaInbound, 0),
      totalReserved: matched.reduce((s, x) => s + x.fbaReserved, 0),
      totalAwd: matched.reduce((s, x) => s + x.awd, 0),
      totalValue: matched.reduce((s, x) => s + (x.value ?? 0), 0),
      items: sorted,
    };
  },
};

const inspectSkuMasterTool: Tool<{ sku: string; storeName?: string }> = {
  name: "inspect_sku_master",
  label: "Đang tra Bảng mã SKU & giá vốn",
  description: "Tra thông tin 1 SKU trong Bảng mã FBA / FBM (trạng thái Phát triển/Test/Bỏ, phí FBA/unit, % Referral, Basecost TB, product_type) và Basecost tháng mới nhất.",
  permission: "read",
  input: z.object({
    sku: z.string().trim().min(1).max(80).describe("Mã SKU cần tra (khớp chính xác hoặc gần đúng)"),
    storeName: z.string().max(100).optional().describe("Tên store (bỏ trống = mọi store được xem)"),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds, fbmIds } = splitChannelStoreIds(targets, ctx.scope);
    const q = input.sku.trim().toUpperCase();
    const sql = await getDatabaseClient();
    const [fbaRows, fbmRows, monthlyRows] = await Promise.all([
      fbaIds.length
        ? sql<{
            store_id: string;
            sku: string;
            asin: string | null;
            status: string | null;
            product_type: string | null;
            loai: string | null;
            amazon_fee: number | null;
            referral_fee_pct: number | null;
            basecost_tb: number | null;
          }[]>`
            SELECT store_id, sku, asin, status, product_type, loai,
              amazon_fee::float, referral_fee_pct::float, basecost_tb::float
            FROM accounting_sku_master
            WHERE store_id = ANY(${fbaIds}) AND deleted_at IS NULL AND UPPER(TRIM(sku)) LIKE ${`%${q}%`}
            ORDER BY (UPPER(TRIM(sku)) = ${q}) DESC, updated_at DESC
            LIMIT 12
          `
        : Promise.resolve([]),
      fbmIds.length
        ? sql<{
            store_id: string;
            sku: string;
            asin: string | null;
            loai: string | null;
            referral_fee_pct: number | null;
            total_cost: number | null;
          }[]>`
            SELECT store_id, sku, asin, loai, referral_fee_pct::float, total_cost::float
            FROM accounting_sku_master_fbm
            WHERE store_id = ANY(${fbmIds}) AND deleted_at IS NULL AND UPPER(TRIM(sku)) LIKE ${`%${q}%`}
            ORDER BY (UPPER(TRIM(sku)) = ${q}) DESC
            LIMIT 12
          `
        : Promise.resolve([]),
      fbaIds.length
        ? sql<{
            store_id: string;
            sku: string;
            year: number;
            month: number;
            basecost_thang: number | null;
            sl_ton_dau_ky: number | null;
            basecost_dau_ky: number | null;
            sl_nhap: number | null;
            gtri_nhap: number | null;
            calculation_rule: string | null;
            is_overridden: boolean | null;
          }[]>`
            SELECT store_id, sku, year, month,
              basecost_thang::float, sl_ton_dau_ky::float, basecost_dau_ky::float,
              sl_nhap::float, gtri_nhap::float, calculation_rule, is_overridden
            FROM accounting_monthly_base_cost
            WHERE store_id = ANY(${fbaIds}) AND deleted_at IS NULL AND UPPER(TRIM(sku)) LIKE ${`%${q}%`}
            ORDER BY year DESC, month DESC
            LIMIT 12
          `
        : Promise.resolve([]),
    ]);
    return {
      query: q,
      fbaMaster: fbaRows.map((r) => ({ ...r, store: storeNameById.get(r.store_id) ?? r.store_id })),
      fbmMaster: fbmRows.map((r) => ({ ...r, store: storeNameById.get(r.store_id) ?? r.store_id })),
      monthlyBaseCost: monthlyRows.map((r) => ({ ...r, store: storeNameById.get(r.store_id) ?? r.store_id })),
    };
  },
};

const getMonthlyKqkdTool: Tool<{ storeName?: string; year?: number; month?: number; includeTestingSkus?: boolean }> = {
  name: "get_monthly_kqkd",
  label: "Đang đọc Báo cáo tháng chốt (KQKD) & SKU Testing",
  description: "Đọc số liệu Báo cáo tháng đã chốt (KQKD từ Transaction report: doanh thu, lãi thật, phí lưu kho, placement, lưu kho dài hạn, AWD, removal) và danh sách SKU Testing.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional().describe("Tên store (bỏ trống = mọi store được xem)"),
    year: z.number().int().min(2020).max(2035).optional().describe("Năm (mặc định năm hiện tại)"),
    month: z.number().int().min(1).max(12).optional().describe("Tháng 1–12 (bỏ trống = tất cả các tháng đã chốt trong năm)"),
    includeTestingSkus: z.boolean().optional().describe("Có trả thêm top SKU Testing trong năm không"),
  }),
  async run(input, ctx) {
    const now = new Date();
    const year = input.year ?? now.getFullYear();
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds: storeIds } = splitChannelStoreIds(targets, ctx.scope, "FBA");
    if (!storeIds.length) {
      throw new Error("Bạn không có quyền xem Báo cáo tháng chốt KQKD kênh FBA cho store này.");
    }
    const sql = await getDatabaseClient();
    const monthlyRows = await sql<Record<string, unknown>[]>`
      SELECT store_id, year, month,
        total_revenue::float, total_profit::float, total_ads_fee::float,
        total_storage_fee::float, total_placement_fee::float, total_long_term_fee::float,
        total_fba_customer_return_fee::float, total_removal::float, total_liquidations::float,
        awd_subscription_fees::float, total_adjustment::float
      FROM accounting_monthly_store_summary
      WHERE store_id = ANY(${storeIds}) AND year = ${year}
        ${input.month ? sql`AND month = ${input.month}` : sql``}
      ORDER BY month DESC, store_id ASC
      LIMIT 36
    `;
    let testingSkus: Array<Record<string, unknown>> | undefined;
    if (input.includeTestingSkus) {
      const kqkd = await getKqkdAll(storeIds, year);
      testingSkus = [...kqkd.skus]
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 12)
        .map((s) => ({
          sku: s.sku,
          status: s.status,
          productType: s.product_type,
          listingMonth: s.listing_month,
          evalMonth: s.eval_month,
          revenue: s.revenue,
          quantity: s.quantity,
          adsFee: s.ads_fee,
          profit: s.profit,
          winWindow: s.win_window ?? null,
        }));
    }
    return {
      year,
      monthlySummary: monthlyRows.map((r) => ({ ...r, store: storeNameById.get(String(r.store_id)) ?? r.store_id })),
      ...(testingSkus ? { testingSkus } : {}),
    };
  },
};

const queryOrdersTool: Tool<{
  channel?: "FBA" | "FBM";
  storeName?: string;
  sku?: string;
  orderId?: string;
  startDate?: string;
  endDate?: string;
  sort?: "oldest" | "newest" | "largest";
  includeCancelled?: boolean;
  limit?: number;
}> = {
  name: "query_orders",
  label: "Đang tra cứu đơn hàng FBA / FBM",
  description: "Tìm đơn hàng cụ thể trong file Orders (đơn đầu tiên, đơn mới nhất, đơn lớn nhất, theo kênh FBA/FBM, store, SKU, hoặc Order ID).",
  permission: "read",
  input: z.object({
    channel: z.enum(["FBA", "FBM"]).optional().describe("Kênh (FBA hoặc FBM)"),
    storeName: z.string().max(100).optional().describe("Tên store (bỏ trống = mọi store được xem)"),
    sku: z.string().max(80).optional().describe("Lọc theo SKU"),
    orderId: z.string().max(60).optional().describe("Tìm theo Amazon Order ID"),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    sort: z.enum(["oldest", "newest", "largest"]).optional().describe("oldest = đơn đầu tiên/cũ nhất; newest = mới nhất; largest = giá trị lớn nhất"),
    includeCancelled: z.boolean().optional().describe("Có gồm đơn hủy Cancelled không (mặc định false)"),
    limit: z.number().int().min(1).max(20).optional(),
  }),
  async run(input, ctx) {
    const targets = input.storeName
      ? ctx.scope.stores.filter((s) => s.name.toLowerCase() === input.storeName!.trim().toLowerCase())
      : ctx.scope.stores;
    if (!targets.length) throw new Error(input.storeName ? `Không có quyền hoặc không tìm thấy store "${input.storeName}".` : "Không có store nào.");
    const storeNameById = new Map(targets.map((s) => [s.id, s.name]));
    const fbaIds: string[] = [];
    const fbmIds: string[] = [];
    for (const s of targets) {
      const channels = ctx.scope.access.full ? (["FBA", "FBM"] as const) : storeChannelsFor(ctx.scope.access, s.id);
      if ((!input.channel || input.channel === "FBA") && channels.includes("FBA")) fbaIds.push(s.id);
      if ((!input.channel || input.channel === "FBM") && channels.includes("FBM")) fbmIds.push(s.id);
    }
    if (!fbaIds.length && !fbmIds.length) {
      throw new Error(`Bạn không có quyền xem đơn hàng kênh ${input.channel ?? "FBA/FBM"} của store này.`);
    }
    const sql = await getDatabaseClient();
    const channelCond =
      fbaIds.length && fbmIds.length
        ? sql`((o.store_id = ANY(${fbaIds}) AND o.fulfillment_channel = 'Amazon') OR (o.store_id = ANY(${fbmIds}) AND o.fulfillment_channel = 'Merchant'))`
        : fbaIds.length
          ? sql`(o.store_id = ANY(${fbaIds}) AND o.fulfillment_channel = 'Amazon')`
          : sql`(o.store_id = ANY(${fbmIds}) AND o.fulfillment_channel = 'Merchant')`;
    const orderBy =
      input.sort === "oldest"
        ? sql`o.date ASC, o.id ASC`
        : input.sort === "largest"
          ? sql`(COALESCE(o.item_price, 0) + COALESCE(o.shipping_price, 0)) DESC, o.date DESC`
          : sql`o.date DESC, o.id DESC`;
    const skuQ = (input.sku ?? "").trim().toUpperCase();
    const orderQ = (input.orderId ?? "").trim();
    const rows = await sql<{
      store_id: string;
      date: string;
      amazon_order_id: string;
      fulfillment_channel: string;
      sku: string;
      asin: string | null;
      product_name: string | null;
      quantity: number | null;
      item_price: number | null;
      shipping_price: number | null;
      currency: string | null;
      order_status: string | null;
    }[]>`
      SELECT o.store_id, o.date::text AS date, o.amazon_order_id, o.fulfillment_channel,
        o.sku, o.asin, o.product_name, o.quantity::int, o.item_price::float,
        o.shipping_price::float, o.currency, o.order_status
      FROM accounting_orders o
      WHERE ${channelCond}
        ${input.includeCancelled ? sql`` : sql`AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')`}
        ${skuQ ? sql`AND UPPER(TRIM(o.sku)) LIKE ${`%${skuQ}%`}` : sql``}
        ${orderQ ? sql`AND o.amazon_order_id ILIKE ${`%${orderQ}%`}` : sql``}
        ${input.startDate ? sql`AND o.date >= ${input.startDate}::date` : sql``}
        ${input.endDate ? sql`AND o.date <= ${input.endDate}::date` : sql``}
      ORDER BY ${orderBy}
      LIMIT ${input.limit ?? 10}
    `;
    return {
      count: rows.length,
      orders: rows.map((r) => ({
        date: r.date,
        orderId: r.amazon_order_id,
        store: storeNameById.get(r.store_id) ?? r.store_id,
        channel: r.fulfillment_channel === "Merchant" ? "FBM" : "FBA",
        sku: r.sku,
        asin: r.asin,
        productName: r.product_name,
        quantity: r.quantity,
        itemPrice: r.item_price,
        shippingPrice: r.shipping_price,
        currency: r.currency,
        status: r.order_status,
      })),
    };
  },
};

const queryReturnsTool: Tool<{
  storeName?: string;
  channel?: "FBA" | "FBM";
  sku?: string;
  orderId?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}> = {
  name: "query_returns",
  label: "Đang tra cứu hoàn hàng (Returns / Refund)",
  description: "Tra cứu chi tiết hoàn hàng từ dữ liệu hoàn hàng (Returns) theo store, kênh (FBA/FBM), SKU, Order ID hoặc khoảng ngày.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    channel: z.enum(["FBA", "FBM"]).optional(),
    sku: z.string().max(80).optional(),
    orderId: z.string().max(60).optional(),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds, fbmIds } = splitChannelStoreIds(targets, ctx.scope, input.channel);
    if (!fbaIds.length && !fbmIds.length) {
      throw new Error(`Không có quyền xem hoàn hàng kênh ${input.channel ?? "FBA/FBM"} của store này.`);
    }
    const sql = await getDatabaseClient();
    const chWhere =
      fbaIds.length && fbmIds.length
        ? sql`((store_id = ANY(${fbaIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBA') OR (store_id = ANY(${fbmIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBM'))`
        : fbaIds.length
          ? sql`(store_id = ANY(${fbaIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBA')`
          : sql`(store_id = ANY(${fbmIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBM')`;
    const skuQ = (input.sku ?? "").trim().toUpperCase();
    const orderQ = (input.orderId ?? "").trim();
    const [aggRows, rows] = await Promise.all([
      sql<{ count: number; total_amount: number | null; total_fees: number | null; total_after_cost: number | null }[]>`
        SELECT COUNT(*)::int AS count,
          SUM(total)::float AS total_amount,
          SUM(amazon_fees)::float AS total_fees,
          SUM(return_sau_basecost)::float AS total_after_cost
        FROM accounting_returns
        WHERE ${chWhere}
          ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
          ${orderQ ? sql`AND order_id ILIKE ${`%${orderQ}%`}` : sql``}
          ${input.startDate ? sql`AND date >= ${input.startDate}::date` : sql``}
          ${input.endDate ? sql`AND date <= ${input.endDate}::date` : sql``}
      `,
      sql<{
        store_id: string;
        date: string;
        order_id: string;
        sku: string | null;
        loai: string | null;
        transaction_type: string | null;
        transaction_status: string | null;
        total: number | null;
        amazon_fees: number | null;
        basecost: number | null;
        return_sau_basecost: number | null;
        product_details: string | null;
      }[]>`
        SELECT store_id, date::text AS date, order_id, sku, loai, transaction_type, transaction_status,
          total::float, amazon_fees::float, basecost::float, return_sau_basecost::float, product_details
        FROM accounting_returns
        WHERE ${chWhere}
          ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
          ${orderQ ? sql`AND order_id ILIKE ${`%${orderQ}%`}` : sql``}
          ${input.startDate ? sql`AND date >= ${input.startDate}::date` : sql``}
          ${input.endDate ? sql`AND date <= ${input.endDate}::date` : sql``}
        ORDER BY date DESC, id DESC
        LIMIT ${input.limit ?? 15}
      `,
    ]);
    return {
      summary: aggRows[0] ?? { count: 0, total_amount: 0, total_fees: 0, total_after_cost: 0 },
      items: rows.map((r) => ({ ...r, store: storeNameById.get(r.store_id) ?? r.store_id })),
    };
  },
};

const queryServiceFeesTool: Tool<{
  storeName?: string;
  keyword?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}> = {
  name: "query_service_fees",
  label: "Đang tra cứu phí dịch vụ Amazon (Transaction Service Fees)",
  description: "Tra cứu chi tiết phí dịch vụ Amazon (lưu kho, placement, removal, AWD, subscription, adjustment…) từ Transaction report.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    keyword: z.string().max(80).optional().describe("Từ khóa lọc theo mô tả hoặc loại phí (vd 'Storage', 'Placement', 'AWD', 'Removal')"),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds: storeIds } = splitChannelStoreIds(targets, ctx.scope, "FBA");
    if (!storeIds.length) {
      throw new Error("Bạn không có quyền xem phí dịch vụ FBA của store này (tài khoản chỉ thuộc kênh FBM).");
    }
    const kw = (input.keyword ?? "").trim();
    const sql = await getDatabaseClient();
    const [byType, rows] = await Promise.all([
      sql<{ transaction_type: string | null; count: number; total_amount: number | null }[]>`
        SELECT transaction_type, COUNT(*)::int AS count, SUM(total)::float AS total_amount
        FROM accounting_service_fees
        WHERE store_id = ANY(${storeIds})
          ${kw ? sql`AND (product_details ILIKE ${`%${kw}%`} OR transaction_type ILIKE ${`%${kw}%`})` : sql``}
          ${input.startDate ? sql`AND date >= ${input.startDate}::date` : sql``}
          ${input.endDate ? sql`AND date <= ${input.endDate}::date` : sql``}
        GROUP BY transaction_type
        ORDER BY ABS(COALESCE(SUM(total), 0)) DESC
        LIMIT 15
      `,
      sql<{
        store_id: string;
        date: string;
        transaction_type: string | null;
        transaction_status: string | null;
        order_id: string | null;
        product_details: string | null;
        amazon_fees: number | null;
        other: number | null;
        total: number | null;
      }[]>`
        SELECT store_id, date::text AS date, transaction_type, transaction_status, order_id,
          product_details, amazon_fees::float, other::float, total::float
        FROM accounting_service_fees
        WHERE store_id = ANY(${storeIds})
          ${kw ? sql`AND (product_details ILIKE ${`%${kw}%`} OR transaction_type ILIKE ${`%${kw}%`})` : sql``}
          ${input.startDate ? sql`AND date >= ${input.startDate}::date` : sql``}
          ${input.endDate ? sql`AND date <= ${input.endDate}::date` : sql``}
        ORDER BY date DESC, id DESC
        LIMIT ${input.limit ?? 15}
      `,
    ]);
    return {
      byType,
      items: rows.map((r) => ({ ...r, store: storeNameById.get(r.store_id) ?? r.store_id })),
    };
  },
};

const querySkuMonthlyTransactionTool: Tool<{
  storeName?: string;
  channel?: "FBA" | "FBM";
  year?: number;
  month?: number;
  sku?: string;
  limit?: number;
}> = {
  name: "query_sku_monthly_transaction",
  label: "Đang đối soát Transaction Report theo SKU",
  description: "Đọc số liệu đối soát Transaction Report theo từng SKU trong tháng (doanh thu, phí thật amazon_fee_trans, phí chưa nhận diện, hoàn hàng, lưu kho, ads, basecost, lãi thật) cho FBA và FBM.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    channel: z.enum(["FBA", "FBM"]).optional(),
    year: z.number().int().min(2020).max(2035).optional(),
    month: z.number().int().min(1).max(12).optional(),
    sku: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const year = input.year ?? new Date().getFullYear();
    const skuQ = (input.sku ?? "").trim().toUpperCase();
    const limit = input.limit ?? 15;
    const fbaIds: string[] = [];
    const fbmIds: string[] = [];
    for (const s of targets) {
      const ch = ctx.scope.access.full ? (["FBA", "FBM"] as const) : storeChannelsFor(ctx.scope.access, s.id);
      if ((!input.channel || input.channel === "FBA") && ch.includes("FBA")) fbaIds.push(s.id);
      if ((!input.channel || input.channel === "FBM") && ch.includes("FBM")) fbmIds.push(s.id);
    }
    const sql = await getDatabaseClient();
    const [fbaRows, fbmRows] = await Promise.all([
      fbaIds.length
        ? sql<Record<string, unknown>[]>`
            SELECT store_id, year, month, sku, status, product_type, quantity::int,
              revenue::float, ads_fee::float, basecost::float,
              amazon_fee_trans::float, amazon_fee_unrecognized::float,
              return_amount::float, storage_fee::float, placement_fee::float,
              long_term_fee::float, removal::float, adjustment::float, profit::float
            FROM accounting_sku_monthly
            WHERE store_id = ANY(${fbaIds}) AND year = ${year}
              ${input.month ? sql`AND month = ${input.month}` : sql``}
              ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
            ORDER BY revenue DESC
            LIMIT ${limit}
          `
        : Promise.resolve([]),
      fbmIds.length
        ? sql<Record<string, unknown>[]>`
            SELECT store_id, year, month, sku, status, product_type, quantity::int,
              revenue::float, ads_fee::float, basecost::float,
              amazon_fee_trans::float, amazon_fee_unrecognized::float,
              return_amount::float, a_to_z_claim::float, chargeback_refund::float, profit::float
            FROM accounting_fbm_sku_monthly
            WHERE store_id = ANY(${fbmIds}) AND year = ${year}
              ${input.month ? sql`AND month = ${input.month}` : sql``}
              ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
            ORDER BY revenue DESC
            LIMIT ${limit}
          `
        : Promise.resolve([]),
    ]);
    return {
      year,
      month: input.month ?? null,
      fbaSkus: fbaRows.map((r) => ({ ...r, store: storeNameById.get(String(r.store_id)) ?? r.store_id })),
      fbmSkus: fbmRows.map((r) => ({ ...r, store: storeNameById.get(String(r.store_id)) ?? r.store_id })),
    };
  },
};

const queryInboundShipmentsTool: Tool<{
  storeName?: string;
  sku?: string;
  shipmentId?: string;
  status?: string;
  limit?: number;
}> = {
  name: "query_inbound_shipments",
  label: "Đang tra cứu lô hàng Inbound đang về",
  description: "Tra cứu các lô hàng gửi đi Amazon từ Chi tiết đi hàng (Inbound): số lượng gửi, số lượng Amazon nhận, chênh lệch (discrepancy), ngày đi/ngày đến, trạng thái và giá vốn lô.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    sku: z.string().max(80).optional(),
    shipmentId: z.string().max(80).optional(),
    status: z.string().max(60).optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds: storeIds } = splitChannelStoreIds(targets, ctx.scope, "FBA");
    if (!storeIds.length) {
      throw new Error("Bạn không có quyền xem lô hàng Inbound FBA của store này (tài khoản chỉ thuộc kênh FBM).");
    }
    const skuQ = (input.sku ?? "").trim().toUpperCase();
    const shipQ = (input.shipmentId ?? "").trim();
    const statusQ = (input.status ?? "").trim();
    const sql = await getDatabaseClient();
    const rows = await sql<Record<string, unknown>[]>`
      SELECT store_id, sku, ten_lo_hang, shipment_id, quantity::int,
        amazon_received::int, so_luong_amazon_nhan::int, discrepancy::int,
        final_basecost::float, total_basecost::float,
        ngay_di, ngay_den, status, tinh_trang_hang_den_kho, note
      FROM accounting_inbound_shipments
      WHERE store_id = ANY(${storeIds})
        ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
        ${shipQ ? sql`AND shipment_id ILIKE ${`%${shipQ}%`}` : sql``}
        ${statusQ ? sql`AND (status ILIKE ${`%${statusQ}%`} OR tinh_trang_hang_den_kho ILIKE ${`%${statusQ}%`})` : sql``}
      ORDER BY updated_at DESC
      LIMIT ${input.limit ?? 20}
    `;
    return {
      count: rows.length,
      shipments: rows.map((r) => ({ ...r, store: storeNameById.get(String(r.store_id)) ?? r.store_id })),
    };
  },
};

const queryAdsBreakdownTool: Tool<{
  storeName?: string;
  sku?: string;
  portfolio?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}> = {
  name: "query_ads_breakdown",
  label: "Đang tra cứu chi tiết Ads theo Portfolio / SKU",
  description: "Tra cứu chi tiết chi phí quảng cáo từ file ADS theo store, portfolio, SKU và khoảng ngày: spend, sales, orders, ACOS, ROAS.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    sku: z.string().max(80).optional(),
    portfolio: z.string().max(120).optional(),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const { targets, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const { fbaIds, fbmIds } = splitChannelStoreIds(targets, ctx.scope);
    if (!fbaIds.length && !fbmIds.length) {
      throw new Error("Không có quyền xem dữ liệu Ads của store này.");
    }
    const skuQ = (input.sku ?? "").trim().toUpperCase();
    const portQ = (input.portfolio ?? "").trim();
    const sql = await getDatabaseClient();
    const chWhere =
      fbaIds.length && fbmIds.length
        ? sql`((store_id = ANY(${fbaIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBA') OR (store_id = ANY(${fbmIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBM'))`
        : fbaIds.length
          ? sql`(store_id = ANY(${fbaIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBA')`
          : sql`(store_id = ANY(${fbmIds}) AND UPPER(COALESCE(loai, 'FBA')) = 'FBM')`;
    const rows = await sql<{
      store_id: string;
      portfolio: string;
      sku: string | null;
      spend: number | null;
      sales: number | null;
      orders: number | null;
      clicks: number | null;
      impressions: number | null;
    }[]>`
      SELECT store_id, portfolio, MAX(sku) AS sku,
        SUM(spend)::float AS spend,
        SUM(sales)::float AS sales,
        SUM(orders)::float AS orders,
        SUM(clicks)::float AS clicks,
        SUM(impressions)::float AS impressions
      FROM accounting_ads
      WHERE ${chWhere}
        ${skuQ ? sql`AND UPPER(TRIM(sku)) LIKE ${`%${skuQ}%`}` : sql``}
        ${portQ ? sql`AND portfolio ILIKE ${`%${portQ}%`}` : sql``}
        ${input.startDate ? sql`AND date >= ${input.startDate}::date` : sql``}
        ${input.endDate ? sql`AND date <= ${input.endDate}::date` : sql``}
      GROUP BY store_id, portfolio
      ORDER BY SUM(spend) DESC
      LIMIT ${input.limit ?? 20}
    `;
    const totalSpend = rows.reduce((s, r) => s + (r.spend ?? 0), 0);
    const totalSales = rows.reduce((s, r) => s + (r.sales ?? 0), 0);
    return {
      totalSpend,
      totalSales,
      acos: totalSales > 0 ? (totalSpend / totalSales) * 100 : null,
      items: rows.map((r) => ({
        store: storeNameById.get(r.store_id) ?? r.store_id,
        portfolio: r.portfolio,
        sku: r.sku,
        spend: r.spend ?? 0,
        sales: r.sales ?? 0,
        orders: r.orders ?? 0,
        acos: r.sales && r.sales > 0 ? ((r.spend ?? 0) / r.sales) * 100 : null,
      })),
    };
  },
};

const queryPayoutDisbursementsTool: Tool<{
  storeName?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}> = {
  name: "query_payout_disbursements",
  label: "Đang tra cứu lịch sử giải ngân (Payout Disbursements)",
  description: "Tra cứu các đợt giải ngân / tiền về (Disbursements) theo store và khoảng ngày (chỉ Admin và Kế toán).",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional(),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    if (!ctx.scope.canViewPayout) throw new Error(PAYOUT_DENIED);
    const { targets } = resolveTargetStores(ctx.scope, input.storeName);
    const storeNames = targets.map((s) => s.name);
    const sql = await getDatabaseClient();
    const rows = await sql<Record<string, unknown>[]>`
      SELECT store_name, currency, payout_amount::float, payout_status,
        acknowledged_date::text AS acknowledged_date,
        period_start::text AS period_start,
        period_end::text AS period_end,
        period_raw, settlement_group, trace_id
      FROM accounting_payout_disbursements
      WHERE LOWER(store_name) = ANY(${storeNames.map((n) => n.toLowerCase())})
        ${input.startDate ? sql`AND acknowledged_date >= ${input.startDate}::date` : sql``}
        ${input.endDate ? sql`AND acknowledged_date <= ${input.endDate}::date` : sql``}
      ORDER BY acknowledged_date DESC NULLS LAST, created_at DESC
      LIMIT ${input.limit ?? 20}
    `;
    return { count: rows.length, disbursements: rows };
  },
};

const getReconciliationLinkTool: Tool<{
  page: "overview" | "financials_day" | "financials_week" | "financials_month" | "kqkd" | "import" | "inventory" | "kpi" | "payout";
  subtab?: string;
  channel?: "FBA" | "FBM";
  status?: "win" | "loss" | "test";
  search?: string;
  storeName?: string;
  year?: number;
  skus?: string[];
  label?: string;
}> = {
  name: "get_reconciliation_link",
  label: "Đang tạo link đối soát trên web",
  description:
    "Tạo đường dẫn (relative URL) mở đúng màn hình đối soát trên NCE Hub và lọc sẵn tab con / kênh theo quyền / trạng thái (win/loss/test) / từ khóa tìm kiếm / store / năm / SKU nếu có. Dùng khi người hỏi muốn 'đưa link để đối soát' hoặc cần chỉ chỗ đối chiếu.",
  permission: "read",
  input: z.object({
    page: z
      .enum(["overview", "financials_day", "financials_week", "financials_month", "kqkd", "import", "inventory", "kpi", "payout"])
      .describe("Màn hình cần mở: overview (Dashboard P&L), financials_day/week/month (Báo cáo ngày/tuần/tháng), kqkd (KQKD tháng & SKU Testing), import (Đầu vào Orders/Ads/Returns/Service Fees), inventory (Tồn kho & Bảng mã & Inbound), kpi (KPI tháng), payout (Payout)"),
    subtab: z
      .string()
      .max(50)
      .optional()
      .describe(
        "Tab con cần mở sẵn: inventory ('sku', 'monthly_base_cost', 'inbound', 'check_shipment', 'ton'); kqkd ('overview', 'skus'); import ('orders', 'ads', 'return', 'service_fee'); financials (vd 'sku_monthly', 'fbm_orders', 'returns', 'service_fees', 'weekly', 'fbm_daily').",
      ),
    channel: z.enum(["FBA", "FBM"]).optional().describe("Kênh cần lọc sẵn (nếu bỏ trống sẽ tự suy theo quyền của người hỏi)."),
    status: z.enum(["win", "loss", "test"]).optional().describe("Lọc trạng thái SKU (dùng cho kqkd SKU Testing: 'win' = SKU đạt/Phát triển, 'loss' = Hủy, 'test' = Đang test)."),
    search: z.string().max(100).optional().describe("Từ khóa / mã SKU cần điền sẵn vào ô tìm kiếm trên màn hình."),
    storeName: z.string().max(100).optional().describe("Tên store cần lọc sẵn"),
    year: z.number().int().min(2020).max(2035).optional().describe("Năm (dùng cho kqkd)"),
    skus: z.array(z.string().max(80)).max(10).optional().describe("Danh sách SKU cần lọc sẵn (dùng cho kqkd)"),
    label: z.string().max(100).optional().describe("Nhãn hiển thị của link"),
  }),
  async run(input, ctx) {
    if (input.page === "payout" && !ctx.scope.canViewPayout) {
      throw new Error(PAYOUT_DENIED);
    }
    let resolvedStore: string | undefined;
    let resolvedStoreId: string | undefined;
    if (input.storeName) {
      const match = ctx.scope.stores.find((s) => s.name.toLowerCase() === input.storeName!.trim().toLowerCase());
      if (!match) throw new Error(`Không có quyền hoặc không tìm thấy store "${input.storeName}".`);
      resolvedStore = match.name;
      resolvedStoreId = match.id;
    }
    // Tự suy kênh theo quyền của người hỏi (nếu chỉ xem được 1 kênh FBA hoặc FBM)
    const allowedChannels = resolvedStoreId
      ? storeChannelsFor(ctx.scope.access, resolvedStoreId)
      : [...new Set(ctx.scope.stores.flatMap((s) => storeChannelsFor(ctx.scope.access, s.id)))];
    const resolvedChannel =
      input.channel && allowedChannels.includes(input.channel)
        ? input.channel
        : allowedChannels.length === 1
          ? allowedChannels[0]
          : undefined;

    const searchTerm = input.search?.trim() || (input.page !== "kqkd" && input.skus?.length === 1 ? input.skus[0].trim() : "");
    const params = new URLSearchParams({ view: "accounting" });
    if (input.page === "financials_day" || input.page === "financials_week" || input.page === "financials_month") {
      params.set("section", "financials");
      params.set("subtab", input.subtab?.trim() || input.page.replace("financials_", ""));
      if (resolvedStore) params.set("store", resolvedStore);
    } else if (input.page === "kqkd") {
      params.set("section", "kqkd");
      if (input.subtab === "skus" || input.subtab === "overview") params.set("kqkd_tab", input.subtab);
      else if (input.status) params.set("kqkd_tab", "skus");
      if (resolvedStoreId) params.set("kqkd_store", resolvedStoreId);
      if (input.year) params.set("kqkd_year", String(input.year));
      if (input.status) params.set("kqkd_status", input.status);
      if (searchTerm) params.set("kqkd_search", searchTerm);
      if (input.skus?.length) params.set("kqkd_skus", input.skus.map((s) => s.trim()).filter(Boolean).join(","));
      if (input.label?.trim()) params.set("kqkd_label", input.label.trim());
    } else if (input.page === "payout") {
      params.set("section", "reports");
      if (resolvedStore) params.set("store", resolvedStore);
    } else if (input.page === "overview") {
      if (resolvedStore) params.set("store", resolvedStore);
    } else {
      params.set("section", input.page);
      if (input.subtab?.trim()) params.set("subtab", input.subtab.trim());
      if (resolvedStore) params.set("store", resolvedStore);
      if (searchTerm) params.set("search", searchTerm);
      if (resolvedChannel && input.page === "inventory") params.set("channel", resolvedChannel.toLowerCase());
    }
    const url = `/?${params.toString()}`;
    const label = input.label?.trim() || "Mở trang đối soát";
    return {
      url,
      markdownLink: `[${label}](${url})`,
      preFiltered: {
        store: resolvedStore ?? null,
        year: input.year ?? null,
        skus: input.skus ?? null,
      },
    };
  },
};

const checkCrawlerAndImportLogsTool: Tool<{
  storeName?: string;
  days?: number;
}> = {
  name: "check_crawler_and_import_logs",
  label: "Đang kiểm tra trạng thái crawler & import",
  description:
    "Kiểm tra lịch sử chạy crawler kế toán (accounting_daily/monthly/inventory_ledger/awd_ledger), trạng thái máy Mac worker, các job import Excel gần đây và ngày dữ liệu mới nhất theo từng store. Dùng khi người hỏi thắc mắc vì sao hôm nay chưa có số, thiếu ngày, crawler lỗi hay file import đã xong chưa.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional().describe("Tên store cần kiểm tra (bỏ trống = mọi store được xem)."),
    days: z.number().int().min(1).max(14).optional().describe("Số ngày gần đây cần xem log (mặc định 3)."),
  }),
  async run(input, ctx) {
    const { targets, storeIds, storeNameById } = resolveTargetStores(ctx.scope, input.storeName);
    const storeNamesLower = targets.map((s) => s.name.toLowerCase());
    const days = input.days ?? 3;
    const sql = await getDatabaseClient();

    const [workers, crawlerJobs, importJobs, latestDates] = await Promise.all([
      sql<Record<string, unknown>[]>`
        SELECT worker_id, last_seen_at::text,
               last_seen_at > NOW() - INTERVAL '60 seconds' AS online,
               info->>'hostname' AS hostname
        FROM accounting_crawler_workers
        ORDER BY last_seen_at DESC
        LIMIT 5
      `.catch(() => []),
      sql<Record<string, unknown>[]>`
        SELECT crawler, store_name, target_date::text, status, current_step, error_message,
               created_at::text, completed_at::text
        FROM accounting_crawler_jobs
        WHERE created_at >= NOW() - ${days} * INTERVAL '1 day'
          AND (store_name IS NULL OR LOWER(store_name) = ANY(${storeNamesLower}))
        ORDER BY created_at DESC
        LIMIT 25
      `.catch(() => []),
      sql<Record<string, unknown>[]>`
        SELECT store_id, file_name, status, stage, progress_pct, error_message,
               created_at::text, completed_at::text
        FROM accounting_import_jobs
        WHERE team_id = ${ctx.actor.teamId}
          AND store_id = ANY(${storeIds})
          AND created_at >= NOW() - ${days} * INTERVAL '1 day'
        ORDER BY created_at DESC
        LIMIT 20
      `.catch(() => []),
      sql<{ store_id: string; latest_order_date: string | null }[]>`
        SELECT store_id, MAX(date)::text AS latest_order_date
        FROM accounting_orders
        WHERE store_id = ANY(${storeIds})
        GROUP BY store_id
      `.catch(() => []),
    ]);

    return {
      workers,
      crawlerJobs,
      importJobs: importJobs.map((j) => ({
        ...j,
        store_name: storeNameById.get(String(j.store_id)) ?? j.store_id,
      })),
      latestOrderDates: targets.map((s) => ({
        store: s.name,
        latestOrderDate: latestDates.find((d) => d.store_id === s.id)?.latest_order_date ?? null,
      })),
    };
  },
};

const getReconciliationExportLinkTool: Tool<{
  reportType: "fee_discrepancy" | "missing_cost" | "missing_fee" | "sku_monthly";
  storeName?: string;
  startDate?: string;
  endDate?: string;
  year?: number;
  month?: number;
  label?: string;
}> = {
  name: "get_reconciliation_export_link",
  label: "Đang tạo link tải file đối soát CSV",
  description:
    "Tạo link tải file CSV (mở được trực tiếp bằng Excel tiếng Việt) cho danh sách đối soát dài: fee_discrepancy (SKU lệch phí FBA ước tính vs thật), missing_cost (SKU thiếu giá vốn), missing_fee (SKU thiếu phí FBA Bảng mã), sku_monthly (Transaction Report theo SKU tháng). Dùng khi có nhiều SKU cần tải về kiểm tra hoặc người dùng xin xuất file.",
  permission: "read",
  input: z.object({
    reportType: z.enum(["fee_discrepancy", "missing_cost", "missing_fee", "sku_monthly"]),
    storeName: z.string().max(100).optional(),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    year: z.number().int().min(2020).max(2035).optional(),
    month: z.number().int().min(1).max(12).optional(),
    label: z.string().max(100).optional(),
  }),
  async run(input, ctx) {
    let resolvedStore: string | undefined;
    if (input.storeName) {
      const { targets } = resolveTargetStores(ctx.scope, input.storeName);
      resolvedStore = targets[0].name;
    }
    const params = new URLSearchParams({ type: input.reportType });
    if (resolvedStore) params.set("store", resolvedStore);
    if (input.startDate) params.set("startDate", input.startDate);
    if (input.endDate) params.set("endDate", input.endDate);
    if (input.year) params.set("year", String(input.year));
    if (input.month) params.set("month", String(input.month));

    const url = `/api/accounting/reconciliation-export?${params.toString()}`;
    const defaultLabels: Record<typeof input.reportType, string> = {
      fee_discrepancy: "Tải danh sách SKU lệch phí FBA (.csv)",
      missing_cost: "Tải danh sách SKU thiếu giá vốn (.csv)",
      missing_fee: "Tải danh sách SKU thiếu phí FBA (.csv)",
      sku_monthly: "Tải bảng đối soát Transaction Report theo SKU (.csv)",
    };
    const label = input.label?.trim() || defaultLabels[input.reportType];
    return {
      url,
      markdownLink: `[${label}](${url})`,
      reportType: input.reportType,
      store: resolvedStore ?? "Tất cả store được xem",
    };
  },
};

const getReconciliationImageLinkTool: Tool<{
  reportType: "fee_discrepancy" | "missing_cost" | "missing_fee" | "sku_monthly";
  storeName?: string;
  startDate?: string;
  endDate?: string;
  year?: number;
  month?: number;
  label?: string;
}> = {
  name: "get_reconciliation_image_link",
  label: "Đang tạo ảnh bảng đối soát PNG",
  description:
    "Tạo ảnh PNG bảng đối soát (hiển thị trực tiếp trong chat và có link tải về) cho top 25 SKU lệch phí, thiếu giá vốn, thiếu phí FBA hoặc KQKD tháng. Dùng khi người dùng muốn 'xuất ảnh', 'gửi ảnh bảng đối soát' hoặc xem trực quan.",
  permission: "read",
  input: z.object({
    reportType: z.enum(["fee_discrepancy", "missing_cost", "missing_fee", "sku_monthly"]),
    storeName: z.string().max(100).optional(),
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    year: z.number().int().min(2020).max(2035).optional(),
    month: z.number().int().min(1).max(12).optional(),
    label: z.string().max(100).optional(),
  }),
  async run(input, ctx) {
    let resolvedStore: string | undefined;
    if (input.storeName) {
      const { targets } = resolveTargetStores(ctx.scope, input.storeName);
      resolvedStore = targets[0].name;
    }
    const params = new URLSearchParams({ type: input.reportType });
    if (resolvedStore) params.set("store", resolvedStore);
    if (input.startDate) params.set("startDate", input.startDate);
    if (input.endDate) params.set("endDate", input.endDate);
    if (input.year) params.set("year", String(input.year));
    if (input.month) params.set("month", String(input.month));

    const url = `/api/accounting/reconciliation-image?${params.toString()}`;
    const downloadUrl = `${url}&download=1`;
    const label = input.label?.trim() || "Ảnh bảng đối soát";
    return {
      url,
      downloadUrl,
      markdownImage: `![${label}](${url})`,
      markdownLink: `[Tải ảnh đối soát (.png)](${downloadUrl})`,
      reportType: input.reportType,
      store: resolvedStore ?? "Tất cả store được xem",
    };
  },
};

export const accountingReconciliationTools: AgentTool<AccountingRunScope>[] = [
  listStores,
  getDefinition,
  explain,
  compare,
  breakdown,
  checks,
  trace,
  queryOrdersTool,
  getWeeklyReportTool,
  getKpiSummaryTool,
  getStockDetailsTool,
  inspectSkuMasterTool,
  getMonthlyKqkdTool,
  queryReturnsTool,
  queryServiceFeesTool,
  querySkuMonthlyTransactionTool,
  queryInboundShipmentsTool,
  queryAdsBreakdownTool,
  queryPayoutDisbursementsTool,
  getReconciliationLinkTool,
  checkCrawlerAndImportLogsTool,
  getReconciliationExportLinkTool,
  getReconciliationImageLinkTool,
];
