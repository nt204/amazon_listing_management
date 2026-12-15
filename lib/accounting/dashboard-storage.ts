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
