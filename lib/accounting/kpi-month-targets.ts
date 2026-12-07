import "server-only";

import { getKpi } from "@/lib/accounting/kpi-db";
import { computeTarget, targetGroupOf } from "@/lib/accounting/kpi-calc";
import { addProgressTotals, kpiWindowWeights, type KpiProgressTotals, type KpiWindow } from "@/lib/accounting/kpi-progress";

// Mục tiêu tháng của 1 store: ưu tiên mục tiêu tổng team nạp từ tab BÁO CÁO THÁNG của file KPI (ô "[Target] SKU WIN T…",
// đúng số sheet BÁO CÁO TUẦN dùng); nhóm chưa có tổng team thì cộng mục tiêu từng SKU theo công thức của store
// (computeTarget) như trang KPI kinh doanh. Cộng từng SKU có thể lệch tổng của file (giá / giá vốn / return lấy theo web,
// vd. MALFIRST T11: 23,010.3 so với 23,095.0 của file).

export interface StoreKpiTargets {
  dev: KpiProgressTotals | null;
  test: KpiProgressTotals | null;
}

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<StoreKpiTargets> }>();

async function computeMonthTargets(storeId: string, period: string): Promise<StoreKpiTargets> {
  const data = await getKpi(storeId, period);
  const out: StoreKpiTargets = { dev: null, test: null };
  for (const s of data.skus) {
    const unit = { price: s.price, basecost_unit: s.basecost_unit, amazon_fee_unit: s.amazon_fee_unit, referral_pct: s.referral_pct };
    // Như giao diện KPI: Return "theo thực tế" của mục tiêu tháng đang xem = Return thực tế tháng trước
    const t = computeTarget(s.target.cur, unit, data.targetFormula, s.actual.prev ? Math.abs(s.actual.prev.return_amount) : null);
    // Cộng theo nhóm của SKU trong tháng (giống nhóm tính kết quả, có SKU Hủy còn đang test)
    const tg = targetGroupOf(s, "cur");
    if (!t || !tg) continue;
    out[tg] = addProgressTotals(out[tg], { revenue: t.revenue, quantity: t.quantity, profit: t.profit });
  }
  for (const g of ["dev", "test"] as const) {
    const team = data.teamTargets?.cur[g];
    if (team && (team.revenue || team.profit)) out[g] = { revenue: team.revenue ?? 0, quantity: team.quantity ?? 0, profit: team.profit ?? 0 };
  }
  return out;
}

/** Mục tiêu tháng của store (có cache 10 phút) */
export function getStoreMonthTargets(storeId: string, period: string): Promise<StoreKpiTargets> {
  const key = `${storeId}:${period}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = computeMonthTargets(storeId, period).catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

const scale = (t: KpiProgressTotals | null, w: number): KpiProgressTotals | null =>
  t ? { revenue: t.revenue * w, quantity: t.quantity * w, profit: t.profit * w } : null;

/** Mục tiêu của store trong khung tuần / tháng = Σ KPI tháng × tỷ trọng số ngày */
export async function getStoreWindowTargets(storeId: string, window: KpiWindow): Promise<StoreKpiTargets> {
  const out: StoreKpiTargets = { dev: null, test: null };
  for (const [period, weight] of kpiWindowWeights(window)) {
    const m = await getStoreMonthTargets(storeId, period);
    out.dev = addProgressTotals(out.dev, scale(m.dev, weight));
    out.test = addProgressTotals(out.test, scale(m.test, weight));
  }
  return out;
}
