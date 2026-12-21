import "server-only";

import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { readSpreadsheetMeta, readSpreadsheetRange } from "@/lib/google/sheets";
import { teamMonthResult } from "@/lib/accounting/kpi-db";
import {
  emptyPlan,
  halfMonths,
  PLAN_KEYS,
  type PlanHalf,
  type PlanKey,
  type PlanMetrics,
  type PlanMonth,
  type StorePlanData,
} from "@/lib/accounting/kpi-plan-calc";

// Tab "Plan" của KPI kinh doanh — mô phỏng file "THEO DÕI KẾ HOẠCH CÁC STORE":
//   mỗi store 1 tab (tên tab = tên store), mỗi kỳ 1 khối: dòng tiêu đề "KỲ I/2026" / "MỤC TIÊU KỲ II/2026",
//   dòng dưới là "T7 | Result | T8 | Result | … | TOTAL | Result", các dòng chỉ tiêu Revenue … MARGIN.
// Cột kế hoạch lưu ở accounting_kpi_store_plans; cột Result = kết quả tổng team của Tổng quan tháng
// (SKU phát triển + SKU test, Profit = Gross Profit của báo cáo tháng), không có dữ liệu thì dùng Result của sheet nếu có.

const PLAN_SHEET_URL_KEY = "accounting:kpi_plan_sheet_url";
const INITIAL_PLAN_SHEET_URL_KEY = "accounting:kpi_initial_plan_sheet_url";
export const DEFAULT_INITIAL_PLAN_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1HV3asVjMPHGY87snBVd4CH5KMtx7z1hLsr5Yq0YnFDs/edit?gid=0#gid=0";

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

function readPlan(v: unknown): PlanMetrics | null {
  if (!v || typeof v !== "object") return null;
  const obj = v as Record<string, unknown>;
  if (!PLAN_KEYS.some((k) => obj[k] != null)) return null;
  const out = emptyPlan();
  for (const k of PLAN_KEYS) out[k] = n(obj[k]);
  return out;
}

/**
 * Mục tiêu tháng theo team (SKU phát triển + SKU test, nạp từ file "KẾ HOẠCH KINH DOANH" của từng store) cộng lại
 * thành mục tiêu cả store — dùng cho tháng chưa có kế hoạch kỳ riêng ở accounting_kpi_store_plans.
 */
export async function teamTargetPlans(storeId: string, months: string[]): Promise<Map<string, PlanMetrics>> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ period: string; metrics: unknown }[]>`
    SELECT period, metrics FROM accounting_kpi_team_targets WHERE store_id = ${storeId} AND period = ANY(${months})
  `;
  const out = new Map<string, PlanMetrics>();
  for (const r of rows) {
    const m = readPlan(r.metrics);
    if (!m) continue;
    const cur = out.get(r.period);
    if (!cur) out.set(r.period, m);
    else for (const k of PLAN_KEYS) cur[k] += m[k];
  }
  return out;
}

export async function getPlanSheetUrl(): Promise<string | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM app_settings WHERE key = ${PLAN_SHEET_URL_KEY} LIMIT 1`;
  const v = row?.value;
  const url = typeof v === "string" ? v : v && typeof v === "object" ? (v as { url?: unknown }).url : null;
  return typeof url === "string" && url ? url : null;
}

export async function getInitialPlanSheetUrl(): Promise<string> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM app_settings WHERE key = ${INITIAL_PLAN_SHEET_URL_KEY} LIMIT 1`;
  const v = row?.value;
  const url = typeof v === "string" ? v : v && typeof v === "object" ? (v as { url?: unknown }).url : null;
  return typeof url === "string" && url ? url : DEFAULT_INITIAL_PLAN_SHEET_URL;
}

export async function getStorePlan(storeId: string, year: number, half: PlanHalf): Promise<StorePlanData> {
  const sql = await getDatabaseClient();
  const months = halfMonths(year, half);
  const currentPeriod = new Date().toISOString().slice(0, 7);
  const [plans, teamPlans] = await Promise.all([
    sql<{ period: string; plan: unknown; initial_plan: unknown; sheet_result: unknown; source: string | null; updated_by: string | null; updated_at: Date | null }[]>`
      SELECT period, plan, initial_plan, sheet_result, source, updated_by, updated_at
      FROM accounting_kpi_store_plans WHERE store_id = ${storeId} AND period = ANY(${months})
    `,
    teamTargetPlans(storeId, months),
  ]);
  const planBy = new Map(plans.map((p) => [p.period, p]));
  // Result = kết quả tổng team của Tổng quan tháng (SKU phát triển + SKU test). Chạy tuần tự để tháng đang chạy
  // (tính trực tiếp bằng công thức Lọc SKU Win) không chạy song song nhiều truy vấn nặng.
  const resultBy = new Map<string, { metrics: PlanMetrics; source: PlanMonth["resultSource"] }>();
  for (const p of months.filter((x) => x <= currentPeriod)) {
    const r = await teamMonthResult(storeId, p).catch(() => null);
    if (!r) continue;
    const m = r.metrics;
    resultBy.set(p, {
      metrics: {
        revenue: m.revenue,
        quantity: m.quantity,
        ads_fee: m.ads_fee,
        basecost: m.basecost,
        amazon_fee: m.amazon_fee,
        ads_tax: m.ads_tax,
        tncn_tax: m.tncn_tax,
        ref_tax: m.ref_tax,
        return_amount: m.return_amount,
        storage_fee: m.storage_fee,
        profit: r.gross,
      },
      source: r.source === "closed" ? "closed" : r.source === "live" ? (p === currentPeriod ? "running" : "live") : "sheet",
    });
  }
  let latest: (typeof plans)[number] | null = null;
  for (const p of plans) if (!latest || (p.updated_at && latest.updated_at && p.updated_at > latest.updated_at)) latest = p;
  return {
    storeId,
    year,
    half,
    months: months.map((period) => {
      const row = planBy.get(period);
      const team = resultBy.get(period) ?? null;
      const sheetResult = team ? null : readPlan(row?.sheet_result);
      return {
        period,
        // Chưa có kế hoạch kỳ riêng → lấy tổng mục tiêu tháng của team (dev + test)
        plan: readPlan(row?.plan) ?? teamPlans.get(period) ?? null,
        initialPlan: readPlan(row?.initial_plan),
        result: team?.metrics ?? sheetResult,
        resultSource: team?.source ?? (sheetResult ? "sheet" : null),
      };
    }),
    source: latest?.source ?? null,
    updatedBy: latest?.updated_by ?? null,
    updatedAt: latest?.updated_at ? new Date(latest.updated_at).toISOString() : null,
  };
}

/** Sửa tay 1 ô kế hoạch (value null = xoá ô). */
export async function setStorePlanCell(storeId: string, period: string, key: PlanKey, value: number | null, actor: string) {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ plan: unknown }[]>`
    SELECT plan FROM accounting_kpi_store_plans WHERE store_id = ${storeId} AND period = ${period} LIMIT 1
  `;
  const existing = row?.plan as Record<string, unknown> | undefined;
  // Tháng đang hiện mục tiêu team (chưa có kế hoạch riêng) → sửa 1 ô thì giữ nguyên các ô còn lại của mục tiêu team
  const base = existing && readPlan(existing) ? existing : ((await teamTargetPlans(storeId, [period])).get(period) ?? existing ?? {});
  const plan = { ...(base as Record<string, unknown>) };
  if (value == null) delete plan[key];
  else plan[key] = value;
  await sql`
    INSERT INTO accounting_kpi_store_plans (store_id, period, plan, source, updated_by, updated_at)
    VALUES (${storeId}, ${period}, ${sql.json(plan as never)}, 'Sửa tay', ${actor}, NOW())
    ON CONFLICT (store_id, period) DO UPDATE
      SET plan = EXCLUDED.plan, source = 'Sửa tay', updated_by = EXCLUDED.updated_by, updated_at = NOW()
  `;
}

// ───────────────────────── Nạp từ Google Sheet ─────────────────────────

/** Tên dòng của sheet → khoá (TACOS / ROI / MARGIN tự tính nên bỏ qua). */
function rowKey(label: string): PlanKey | null {
  const s = label.trim().toLowerCase();
  if (!s) return null;
  if (/^(revenue|doanh thu)/.test(s)) return "revenue";
  if (/^(quantity|số lượng)/.test(s)) return "quantity";
  if (/ads tax/.test(s)) return "ads_tax";
  if (/^(ads fee|chi phí quảng cáo)/.test(s)) return "ads_fee";
  if (/^basecost/.test(s)) return "basecost";
  if (/^(amazon fee|amz fee)/.test(s)) return "amazon_fee";
  if (/tncn/.test(s)) return "tncn_tax";
  if (/ref tax/.test(s)) return "ref_tax";
  if (/^return/.test(s)) return "return_amount";
  if (/lưu kho/.test(s)) return "storage_fee";
  if (/profit/.test(s)) return "profit";
  return null;
}

function cellNum(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[$,\s]/g, "");
  const neg = /^\(.*\)$/.test(s);
  const x = Number(s.replace(/[()]/g, ""));
  return Number.isFinite(x) ? (neg ? -x : x) : null;
}

/** Tiêu đề khối kỳ: "KỲ II/2025", "KỲ I/2026", "MỤC TIÊU KỲ II/2026" */
function blockHalf(text: unknown): { year: number; half: PlanHalf } | null {
  const m = String(text ?? "").toUpperCase().match(/K[ỲY]\s*(II|I)\s*[/\-–]\s*(\d{4})/);
  if (!m) return null;
  return { year: Number(m[2]), half: m[1] === "II" ? 2 : 1 };
}

interface ParsedMonth {
  period: string;
  plan: Partial<PlanMetrics>;
  result: Partial<PlanMetrics>;
}

/** Đọc mọi khối kỳ của 1 tab store. */
export function parsePlanTab(rows: (string | number | null)[][]): ParsedMonth[] {
  const out = new Map<string, ParsedMonth>();
  for (let i = 0; i < rows.length; i++) {
    const block = blockHalf(rows[i]?.[0]);
    if (!block) continue;
    const header = rows[i + 1] ?? [];
    // Cột kế hoạch "T7" / "T8 (kế hoạch)", cột ngay sau là "Result" của tháng đó
    const cols: { col: number; period: string; kind: "plan" | "result" }[] = [];
    let lastPeriod: string | null = null;
    for (let c = 1; c < header.length; c++) {
      const label = String(header[c] ?? "").trim();
      const mm = label.match(/^T\s*(\d{1,2})\b/i);
      if (mm) {
        const month = Number(mm[1]);
        const okMonth = block.half === 1 ? month >= 1 && month <= 6 : month >= 7 && month <= 12;
        lastPeriod = okMonth ? `${block.year}-${String(month).padStart(2, "0")}` : null;
        if (lastPeriod) cols.push({ col: c, period: lastPeriod, kind: "plan" });
      } else if (/^result/i.test(label) && lastPeriod) {
        cols.push({ col: c, period: lastPeriod, kind: "result" });
        lastPeriod = null;
      } else {
        lastPeriod = null;
      }
    }
    for (let r = i + 2; r < rows.length; r++) {
      const label = rows[r]?.[0];
      if (blockHalf(label)) break;
      if (label == null || String(label).trim() === "") break;
      const key = rowKey(String(label));
      if (!key) continue;
      for (const { col, period, kind } of cols) {
        const v = cellNum(rows[r]?.[col]);
        if (v == null) continue;
        const m = out.get(period) ?? { period, plan: {}, result: {} };
        m[kind][key] = v;
        out.set(period, m);
      }
    }
  }
  return Array.from(out.values()).sort((a, b) => a.period.localeCompare(b.period));
}

export interface PlanImportResult {
  title: string;
  stores: { store: string; tab: string; months: number; periods: string[] }[];
  skippedTabs: string[];
}

export type PlanImportTarget = "current" | "initial";

/**
 * Nạp kế hoạch mọi store có tab cùng tên trong file. Chỉ ghi các store trong allowedStoreIds.
 * target="current": nạp vào cột plan (Bảng 1 — kế hoạch thực tế đã điều chỉnh).
 * target="initial": nạp vào cột initial_plan (Bảng 2 — kế hoạch mục tiêu đầu năm), không đụng vào plan của Bảng 1.
 */
export async function importPlansFromSheet(
  url: string,
  stores: { id: string; name: string }[],
  actor: string,
  target: PlanImportTarget = "current",
): Promise<PlanImportResult> {
  const meta = await readSpreadsheetMeta(url);
  const sql = await getDatabaseClient();
  const result: PlanImportResult = { title: meta.title, stores: [], skippedTabs: [] };
  for (const tab of meta.tabs) {
    const store = stores.find((s) => s.name.trim().toUpperCase() === tab.trim().toUpperCase());
    if (!store) {
      result.skippedTabs.push(tab);
      continue;
    }
    const rows = await readSpreadsheetRange(meta.spreadsheetId, `'${tab.replace(/'/g, "''")}'!A1:P200`);
    const months = parsePlanTab(rows).filter((m) => Object.keys(m.plan).length || Object.keys(m.result).length);
    for (const m of months) {
      const plan = Object.keys(m.plan).length ? m.plan : null;
      const sheetResult = Object.keys(m.result).length ? m.result : null;
      if (target === "initial") {
        await sql`
          INSERT INTO accounting_kpi_store_plans (store_id, period, plan, initial_plan, sheet_result, initial_source, initial_updated_by, initial_updated_at)
          VALUES (${store.id}, ${m.period}, ${sql.json({} as never)}, ${plan ? sql.json(plan as never) : null}, ${sheetResult ? sql.json(sheetResult as never) : null},
                  ${meta.title}, ${actor}, NOW())
          ON CONFLICT (store_id, period) DO UPDATE SET
            initial_plan = CASE WHEN ${plan != null} THEN EXCLUDED.initial_plan ELSE accounting_kpi_store_plans.initial_plan END,
            sheet_result = COALESCE(accounting_kpi_store_plans.sheet_result, EXCLUDED.sheet_result),
            initial_source = EXCLUDED.initial_source,
            initial_updated_by = EXCLUDED.initial_updated_by,
            initial_updated_at = NOW()
        `;
      } else {
        await sql`
          INSERT INTO accounting_kpi_store_plans (store_id, period, plan, sheet_result, source, updated_by, updated_at)
          VALUES (${store.id}, ${m.period}, ${sql.json((plan ?? {}) as never)}, ${sheetResult ? sql.json(sheetResult as never) : null},
                  ${meta.title}, ${actor}, NOW())
          ON CONFLICT (store_id, period) DO UPDATE SET
            plan = CASE WHEN ${plan != null} THEN EXCLUDED.plan ELSE accounting_kpi_store_plans.plan END,
            sheet_result = EXCLUDED.sheet_result,
            source = EXCLUDED.source, updated_by = EXCLUDED.updated_by, updated_at = NOW()
        `;
      }
    }
    result.stores.push({ store: store.name, tab, months: months.length, periods: months.map((m) => m.period) });
  }
  if (!result.stores.length) {
    throw new ApiError(`Không có tab nào trùng tên store bạn được sửa. Các tab trong file: ${meta.tabs.join(", ")}`, 400);
  }
  const urlKey = target === "initial" ? INITIAL_PLAN_SHEET_URL_KEY : PLAN_SHEET_URL_KEY;
  await sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${urlKey}, ${sql.json({ url } as never)}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `;
  return result;
}
