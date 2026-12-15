import "server-only";

import { getDatabaseClient } from "@/lib/db";
import {
  AWD_MONTHLY_RATE,
  daysInMonth,
  fbaMonthlyRate,
  inferCuftPerUnit,
  nextCalendarMonth,
  parseYmd,
  seasonFactorForDate,
  type DashboardStorageSummary,
} from "./dashboard-storage-math";

export type { DashboardStorageSummary };

function listDaysInRange(startYmd: string, endYmd: string): string[] {
  const out: string[] = [];
  const cur = new Date(`${startYmd}T00:00:00Z`);
  const end = new Date(`${endYmd}T00:00:00Z`);
  // Giới hạn an toàn tối đa 400 ngày (1 năm + đệm)
  for (let i = 0; i < 400 && cur <= end; i++) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

let hasAisColumnCache: boolean | null = null;
export async function hasAisColumn(): Promise<boolean> {
  if (hasAisColumnCache != null) return hasAisColumnCache;
  try {
    const sql = await getDatabaseClient();
    const [row] = await sql<{ exists: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'accounting_live_inventory' AND column_name = 'estimated_ais_cost'
      ) AS exists
    `;
    hasAisColumnCache = Boolean(row?.exists);
  } catch {
    hasAisColumnCache = false;
  }
  return hasAisColumnCache;
}

/**
 * Ước lượng chi phí lưu kho (FBA + AWD + Aged Inventory Surcharge) cho toàn bộ SKU của các store trong kỳ [startDate..endDate].
 * Chỉ dùng để hiển thị theo dõi trên Dashboard (không trừ vào Profit/Net Profit).
 */
export async function queryDashboardStorageEstimate(
  storeIds: string[],
  startDate: string,
  endDate: string,
): Promise<DashboardStorageSummary | null> {
  if (!storeIds.length || !startDate || !endDate) return null;
  const sql = await getDatabaseClient();
  const withAis = await hasAisColumn();

  const [liveRows, masterRows, dailyRows] = await Promise.all([
    sql<{
      store_id: string;
      source: "FBA" | "AWD";
      sku: string;
      stored_units: number;
      estimated_storage_cost: string | null;
      estimated_ais_cost: string | null;
      snapshot_date: string;
    }[]>`
      SELECT store_id::text, source, sku,
             (available + reserved)::int AS stored_units,
             estimated_storage_cost::text,
             ${withAis ? sql`estimated_ais_cost::text` : sql`NULL::text AS estimated_ais_cost`},
             ((imported_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1)::text AS snapshot_date
      FROM accounting_live_inventory
      WHERE store_id = ANY(${storeIds}::uuid[])
        AND (available + reserved > 0 OR COALESCE(estimated_storage_cost, 0) > 0)
    `,
    sql<{ store_id: string; sku: string; product_type: string | null }[]>`
      SELECT DISTINCT ON (store_id, sku) store_id::text, sku, LOWER(TRIM(product_type)) AS product_type
      FROM accounting_sku_master
      WHERE store_id = ANY(${storeIds}::uuid[]) AND product_type IS NOT NULL AND TRIM(product_type) <> ''
      ORDER BY store_id, sku, updated_at DESC NULLS LAST
    `,
    sql<{
      store_id: string;
      source: "FBA" | "AWD";
      snapshot_date: string;
      sku: string;
      stored_units: number;
    }[]>`
      WITH baseline AS (
        SELECT DISTINCT ON (store_id, source) store_id, source, snapshot_date
        FROM accounting_live_inventory_daily
        WHERE store_id = ANY(${storeIds}::uuid[]) AND snapshot_date <= ${startDate}::date
        ORDER BY store_id, source, snapshot_date DESC
      )
      SELECT d.store_id::text, d.source, d.snapshot_date::text, d.sku,
             (d.available + d.reserved)::int AS stored_units
      FROM accounting_live_inventory_daily d
      WHERE d.store_id = ANY(${storeIds}::uuid[])
        AND (
          (d.snapshot_date >= ${startDate}::date AND d.snapshot_date <= ${endDate}::date)
          OR EXISTS (
            SELECT 1 FROM baseline b
            WHERE b.store_id = d.store_id AND b.source = d.source AND b.snapshot_date = d.snapshot_date
          )
        )
        AND (d.available + d.reserved) > 0
      ORDER BY d.snapshot_date ASC
    `,
  ]);

  if (liveRows.length === 0 && dailyRows.length === 0) return null;

  // Map (storeId|sku) → product_type
  const typeBySku = new Map<string, string>();
  for (const r of masterRows) {
    if (r.product_type) typeBySku.set(`${r.store_id}|${r.sku}`, r.product_type);
  }

  // Tính cu.ft/unit cho từng SKU từ ảnh chụp FBA mới nhất, đồng thời gom trung bình theo product_type
  const cuftBySku = new Map<string, number>();
  const typeCuftSum = new Map<string, { sum: number; count: number }>();
  let globalCuftSum = 0;
  let globalCuftCount = 0;
  let latestSnapshotDate: string | null = null;

  for (const r of liveRows) {
    if (!latestSnapshotDate || r.snapshot_date > latestSnapshotDate) latestSnapshotDate = r.snapshot_date;
    if (r.source !== "FBA") continue;
    const est = r.estimated_storage_cost != null ? Number(r.estimated_storage_cost) : 0;
    const cuft = inferCuftPerUnit(est, r.stored_units, r.snapshot_date);
    if (cuft == null) continue;
    const key = `${r.store_id}|${r.sku}`;
    cuftBySku.set(key, cuft);
    globalCuftSum += cuft;
    globalCuftCount += 1;
    const pt = typeBySku.get(key);
    if (pt) {
      const acc = typeCuftSum.get(pt) ?? { sum: 0, count: 0 };
      acc.sum += cuft;
      acc.count += 1;
      typeCuftSum.set(pt, acc);
    }
  }

  const fallbackCuft = globalCuftCount > 0 ? globalCuftSum / globalCuftCount : 0;
  const resolveCuft = (storeId: string, sku: string): number => {
    const key = `${storeId}|${sku}`;
    const direct = cuftBySku.get(key);
    if (direct != null) return direct;
    const pt = typeBySku.get(key);
    if (pt) {
      const acc = typeCuftSum.get(pt);
      if (acc && acc.count > 0) return acc.sum / acc.count;
    }
    return fallbackCuft;
  };

  // 1. Nhịp hiện tại/ngày & Dự báo tháng sau từ ảnh chụp mới nhất (accounting_live_inventory)
  const endParts = parseYmd(endDate);
  const endMonthDays = daysInMonth(endParts.year, endParts.month);
  const endMonthRate = fbaMonthlyRate(endParts.month);
  let fbaDailyNow = 0;
  let awdDailyNow = 0;
  let aisDailyNow = 0;
  let nextMonthForecast = 0;

  for (const r of liveRows) {
    const cuft = resolveCuft(r.store_id, r.sku);
    if (r.source === "FBA") {
      const est = r.estimated_storage_cost != null ? Number(r.estimated_storage_cost) : 0;
      const ais = r.estimated_ais_cost != null ? Number(r.estimated_ais_cost) : 0;
      if (ais > 0) {
        aisDailyNow += ais / endMonthDays;
        nextMonthForecast += ais;
      }
      if (est > 0) {
        nextMonthForecast += est;
        fbaDailyNow += (est * seasonFactorForDate(r.snapshot_date, endDate)) / endMonthDays;
      } else if (cuft > 0 && r.stored_units > 0) {
        const nextM = nextCalendarMonth(endParts.year, endParts.month);
        nextMonthForecast += r.stored_units * cuft * fbaMonthlyRate(nextM.month);
        fbaDailyNow += (r.stored_units * cuft * endMonthRate) / endMonthDays;
      }
    } else if (r.source === "AWD" && cuft > 0 && r.stored_units > 0) {
      const awdMonthly = r.stored_units * cuft * AWD_MONTHLY_RATE;
      nextMonthForecast += awdMonthly;
      awdDailyNow += awdMonthly / endMonthDays;
    }
  }

  // 2. Tổng kỳ [startDate..endDate] từ lịch sử tồn từng ngày (accounting_live_inventory_daily)
  // Gom theo (storeId|source) → các ngày có snapshot để carry-forward khi 1 ngày thiếu ảnh chụp
  const snapsByChannel = new Map<string, Map<string, Array<{ sku: string; units: number }>>>();
  for (const r of dailyRows) {
    const chKey = `${r.store_id}|${r.source}`;
    let byDate = snapsByChannel.get(chKey);
    if (!byDate) {
      byDate = new Map();
      snapsByChannel.set(chKey, byDate);
    }
    let arr = byDate.get(r.snapshot_date);
    if (!arr) {
      arr = [];
      byDate.set(r.snapshot_date, arr);
    }
    arr.push({ sku: r.sku, units: r.stored_units });
  }

  // Nếu chưa có lịch sử daily cho 1 kênh, dùng ảnh chụp live hiện tại làm baseline
  for (const r of liveRows) {
    const chKey = `${r.store_id}|${r.source}`;
    if (!snapsByChannel.has(chKey)) {
      const byDate = new Map<string, Array<{ sku: string; units: number }>>();
      byDate.set(startDate, liveRows.filter((x) => `${x.store_id}|${x.source}` === chKey).map((x) => ({ sku: x.sku, units: x.stored_units })));
      snapsByChannel.set(chKey, byDate);
    }
  }

  let fbaPeriod = 0;
  let awdPeriod = 0;
  const days = listDaysInRange(startDate, endDate);

  for (const [chKey, byDate] of snapsByChannel.entries()) {
    const [storeId, source] = chKey.split("|") as [string, "FBA" | "AWD"];
    const sortedDates = Array.from(byDate.keys()).sort();
    let ptr = 0;
    let activeSnap: Array<{ sku: string; units: number }> | null = null;
    for (const d of days) {
      while (ptr < sortedDates.length && sortedDates[ptr] <= d) {
        activeSnap = byDate.get(sortedDates[ptr]) ?? activeSnap;
        ptr += 1;
      }
      if (!activeSnap) continue;
      const p = parseYmd(d);
      const mDays = daysInMonth(p.year, p.month);
      const rate = source === "FBA" ? fbaMonthlyRate(p.month) : AWD_MONTHLY_RATE;
      let dayCost = 0;
      for (const item of activeSnap) {
        const cuft = resolveCuft(storeId, item.sku);
        if (cuft > 0) dayCost += (item.units * cuft * rate) / mDays;
      }
      if (source === "FBA") fbaPeriod += dayCost;
      else awdPeriod += dayCost;
    }
  }

  const aisPeriod = aisDailyNow * days.length;
  const dailyRateNow = fbaDailyNow + awdDailyNow + aisDailyNow;
  return {
    periodTotal: fbaPeriod + awdPeriod + aisPeriod,
    fbaPeriod,
    awdPeriod,
    aisPeriod,
    dailyRateNow,
    fbaDailyNow,
    awdDailyNow,
    aisDailyNow,
    thisMonthProjected: dailyRateNow * endMonthDays,
    nextMonthForecast,
    snapshotDate: latestSnapshotDate,
  };
}

export interface SkuStorageMetrics {
  daily: number;
  monthly: number;
  nextMonth: number;
}

/**
 * Tính phí lưu kho (ngày, tháng đang xem, tháng sau) theo từng SKU của 1 store tại ngày `asOfDate`.
 * Dùng cho tab Financials → Day → SKU Tổng hợp / Win / Test.
 */
export async function loadStoreSkuStorageMap(
  storeId: string,
  asOfDate: string,
): Promise<{ stockDate: string; bySku: Map<string, SkuStorageMetrics> } | null> {
  if (!storeId) return null;
  const sql = await getDatabaseClient();
  const dateCap = /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : "9999-12-31";
  const withAis = await hasAisColumn();

  const [latestRow] = await sql<{ fba: string | null; awd: string | null }[]>`
    SELECT
      (SELECT MAX(snapshot_date)::text FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'FBA' AND snapshot_date <= ${dateCap}::date) AS fba,
      (SELECT MAX(snapshot_date)::text FROM accounting_live_inventory_daily
        WHERE store_id = ${storeId} AND source = 'AWD' AND snapshot_date <= ${dateCap}::date) AS awd
  `;
  const stockDate = latestRow?.fba ?? null;
  if (!stockDate) return null;
  const awdDate = latestRow?.awd ?? null;

  const [snapRows, liveFbaRows, masterRows] = await Promise.all([
    sql<{ source: "FBA" | "AWD"; sku: string; asin: string | null; stored_units: number }[]>`
      SELECT source, UPPER(TRIM(sku)) AS sku, NULLIF(UPPER(TRIM(asin)), '') AS asin,
             (available + reserved)::int AS stored_units
      FROM accounting_live_inventory_daily
      WHERE store_id = ${storeId}
        AND (
          (source = 'FBA' AND snapshot_date = ${stockDate}::date)
          OR (${awdDate}::date IS NOT NULL AND source = 'AWD' AND snapshot_date = ${awdDate}::date)
        )
        AND (available + reserved) > 0
    `,
    sql<{
      sku: string;
      asin: string | null;
      stored_units: number;
      estimated_storage_cost: string | null;
      estimated_ais_cost: string | null;
      snapshot_date: string;
    }[]>`
      SELECT UPPER(TRIM(sku)) AS sku, NULLIF(UPPER(TRIM(asin)), '') AS asin,
             (available + reserved)::int AS stored_units,
             estimated_storage_cost::text,
             ${withAis ? sql`estimated_ais_cost::text` : sql`NULL::text AS estimated_ais_cost`},
             ((imported_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1)::text AS snapshot_date
      FROM accounting_live_inventory
      WHERE store_id = ${storeId} AND source = 'FBA'
        AND (available + reserved > 0 OR COALESCE(estimated_storage_cost, 0) > 0)
    `,
    sql<{ sku: string; asin: string | null; product_type: string | null }[]>`
      SELECT DISTINCT ON (sku) UPPER(TRIM(sku)) AS sku, NULLIF(UPPER(TRIM(asin)), '') AS asin,
             NULLIF(LOWER(TRIM(product_type)), '') AS product_type
      FROM accounting_sku_master
      WHERE store_id = ${storeId} AND deleted_at IS NULL
      ORDER BY sku, updated_at DESC NULLS LAST
    `,
  ]);

  const typeBySku = new Map<string, string>();
  const typeByAsin = new Map<string, string>();
  for (const m of masterRows) {
    if (m.product_type) {
      typeBySku.set(m.sku, m.product_type);
      if (m.asin) typeByAsin.set(m.asin, m.product_type);
    }
  }

  const cuftBySku = new Map<string, number>();
  const cuftByAsin = new Map<string, number>();
  const aisBySku = new Map<string, number>();
  const aisByAsin = new Map<string, number>();
  const typeCuft = new Map<string, { sum: number; count: number }>();
  let allCuftSum = 0;
  let allCuftCount = 0;

  for (const lf of liveFbaRows) {
    const ais = lf.estimated_ais_cost != null ? Number(lf.estimated_ais_cost) : 0;
    if (ais > 0) {
      aisBySku.set(lf.sku, (aisBySku.get(lf.sku) ?? 0) + ais);
      if (lf.asin) aisByAsin.set(lf.asin, (aisByAsin.get(lf.asin) ?? 0) + ais);
    }
    const est = lf.estimated_storage_cost != null ? Number(lf.estimated_storage_cost) : 0;
    const cuft = inferCuftPerUnit(est, lf.stored_units, lf.snapshot_date);
    if (cuft == null) continue;
    cuftBySku.set(lf.sku, cuft);
    if (lf.asin) cuftByAsin.set(lf.asin, cuft);
    allCuftSum += cuft;
    allCuftCount += 1;
    const pt = typeBySku.get(lf.sku) ?? (lf.asin ? typeByAsin.get(lf.asin) : undefined);
    if (pt) {
      const acc = typeCuft.get(pt) ?? { sum: 0, count: 0 };
      acc.sum += cuft;
      acc.count += 1;
      typeCuft.set(pt, acc);
    }
  }

  const fallbackCuft = allCuftCount > 0 ? allCuftSum / allCuftCount : 0;
  const fbaBySku = new Map<string, number>();
  const awdBySku = new Map<string, number>();
  const asinBySku = new Map<string, string>();
  for (const s of snapRows) {
    if (s.asin) asinBySku.set(s.sku, s.asin);
    if (s.source === "FBA") fbaBySku.set(s.sku, (fbaBySku.get(s.sku) ?? 0) + s.stored_units);
    else awdBySku.set(s.sku, (awdBySku.get(s.sku) ?? 0) + s.stored_units);
  }

  const parts = parseYmd(stockDate);
  const monthDays = daysInMonth(parts.year, parts.month);
  const curFbaRate = fbaMonthlyRate(parts.month);
  const nextFbaRate = fbaMonthlyRate(nextCalendarMonth(parts.year, parts.month).month);

  const bySku = new Map<string, SkuStorageMetrics>();
  for (const m of masterRows) {
    const fba = fbaBySku.get(m.sku) ?? 0;
    const awd = awdBySku.get(m.sku) ?? 0;
    const asin = m.asin ?? asinBySku.get(m.sku) ?? null;
    const pt = m.product_type ?? (asin ? typeByAsin.get(asin) : undefined);
    const cuft =
      cuftBySku.get(m.sku) ??
      (asin ? cuftByAsin.get(asin) : undefined) ??
      (pt && typeCuft.get(pt)?.count ? typeCuft.get(pt)!.sum / typeCuft.get(pt)!.count : fallbackCuft);
    const ais = aisBySku.get(m.sku) ?? (asin ? aisByAsin.get(asin) ?? 0 : 0);
    if (cuft <= 0 && ais <= 0) {
      bySku.set(m.sku, { daily: 0, monthly: 0, nextMonth: 0 });
      continue;
    }
    const monthly = fba * cuft * curFbaRate + awd * cuft * AWD_MONTHLY_RATE + ais;
    const nextMonth = fba * cuft * nextFbaRate + awd * cuft * AWD_MONTHLY_RATE + ais;
    bySku.set(m.sku, { daily: monthly / monthDays, monthly, nextMonth });
  }
  return { stockDate, bySku };
}
