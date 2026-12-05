// Test use case KPI kinh doanh theo đúng quy trình hằng tháng của team:
//   mùng 3 đánh giá SKU test trong Bảng mã (Trạng thái + Tháng đánh giá) → lập mục tiêu tháng mới trên app →
//   trong tháng sửa gì thì sửa. Yêu cầu: tháng nào tính theo danh sách SKU của tháng đó, tháng cũ không bị đổi.
// Dùng đúng code của app: skuInMonth (getKpi xếp nhóm SKU) + summarizeKpi (cộng tổng như màn Tổng quan tháng).
import test from "node:test";
import assert from "node:assert/strict";

import { summarizeKpi, type KpiSkuLike } from "../lib/accounting/lark-insights-calc";
import {
  DEFAULT_TARGET_FORMULA,
  computeTarget,
  emptyMetrics,
  shiftPeriod,
  skuInMonth,
  type KpiMetrics,
  type KpiTargetInput,
} from "../lib/accounting/kpi-calc";

const m = (p: Partial<KpiMetrics>): KpiMetrics => ({ ...emptyMetrics(), ...p });

/** SKU mẫu: Bảng mã (status, Tháng đánh giá), doanh thu từng tháng, mục tiêu từng tháng */
interface SkuCase {
  sku: string;
  status: string;
  evalMonth: string | null;
  sales: Record<string, number>;
  targets: Record<string, KpiTargetInput>;
}

const PRICE = 20;
const UNIT = { price: PRICE, basecost_unit: 5, amazon_fee_unit: 4, referral_pct: null };

/** Dựng dòng SKU đúng như getKpi trả về cho tháng `period` (null = SKU không nằm trong danh sách tháng đó) */
function row(c: SkuCase, period: string): KpiSkuLike | null {
  const get = (p: string) => (c.sales[p] != null ? m({ revenue: c.sales[p], quantity: c.sales[p] / PRICE, profit: c.sales[p] / 10 }) : null);
  const x = skuInMonth(c.status, c.evalMonth, period, {
    prev: get(shiftPeriod(period, -1)),
    cur: get(period),
    ly: get(shiftPeriod(period, -12)),
    lyNext: get(shiftPeriod(period, -11)),
  });
  if (!x) return null;
  return {
    sku: c.sku,
    ...UNIT,
    group: x.group,
    actual: x.actual,
    targetGroup: x.targetGroup,
    target: { cur: c.targets[period] ?? null, next: c.targets[shiftPeriod(period, 1)] ?? null },
  };
}

function report(cases: SkuCase[], period: string, teamTargets: Parameters<typeof summarizeKpi>[0]["teamTargets"] = { cur: {}, next: {} }) {
  const skus = cases.map((c) => row(c, period)).filter((s): s is KpiSkuLike => s != null);
  return summarizeKpi({
    skus,
    teamTargets,
    targetFormula: DEFAULT_TARGET_FORMULA,
    storeFees: { prev: null, cur: null, ly: null, lyNext: null },
    sources: { prev: "closed", cur: "closed", ly: "closed", lyNext: "closed" },
  });
}

const t = (units: number): KpiTargetInput => ({ units, tacos: 0.1, price: PRICE, storage_fee: 0 });

/**
 * Store mẫu, trạng thái ngày 2/12 (chưa đánh giá):
 *  W — WIN từ lâu (Phát triển, đánh giá 06/2026)
 *  A — đang test, Tháng đánh giá 11/2026 → ngày 3/12 cho lên Phát triển
 *  B — đang test, Tháng đánh giá 11/2026 → ngày 3/12 cho Hủy
 *  C — đang test tới 12/2026
 */
function store(): Record<"W" | "A" | "B" | "C", SkuCase> {
  return {
    W: { sku: "W", status: "Phát triển", evalMonth: "2026-06", sales: { "2026-10": 1000, "2026-11": 1100, "2026-12": 1200 }, targets: { "2026-11": t(50), "2026-12": t(60) } },
    A: { sku: "A", status: "Test", evalMonth: "2026-11", sales: { "2026-10": 100, "2026-11": 200, "2026-12": 300 }, targets: { "2026-11": t(10), "2026-12": t(20) } },
    B: { sku: "B", status: "Test", evalMonth: "2026-11", sales: { "2026-10": 50, "2026-11": 60 }, targets: { "2026-11": t(5) } },
    C: { sku: "C", status: "Test", evalMonth: "2026-12", sales: { "2026-11": 10, "2026-12": 20 }, targets: { "2026-11": t(1), "2026-12": t(2) } },
  };
}
/** Ngày 3/12 team đánh giá: A lên Phát triển, B Hủy (Tháng đánh giá giữ 11/2026 = tháng có số liệu được đánh giá) */
function evaluate(s: ReturnType<typeof store>) {
  s.A.status = "Phát triển";
  s.B.status = "Hủy";
  return s;
}

test("UC1 — đánh giá SKU ngày 3/12 KHÔNG làm đổi báo cáo tháng 10, 11 (mục tiêu, thực tế, tháng trước)", () => {
  const before = store();
  const after = evaluate(store());
  for (const p of ["2026-10", "2026-11"]) {
    const b = report(Object.values(before), p).report;
    const a = report(Object.values(after), p).report;
    // Cột "Mục tiêu tháng sau" của tháng 11 = kế hoạch tháng 12 → được phép đổi theo nhóm tháng 12
    const strip = (r: typeof a) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v, tNextDev: 0, tNextTest: 0, tNextGrowth: 0 }]));
    assert.deepEqual(strip(a), strip(b), `báo cáo ${p} bị đổi sau khi đánh giá`);
  }
});

test("UC2 — tháng 11: A, B còn đang test → tính vào TEST (mục tiêu + thực tế + tháng trước)", () => {
  const r = report(Object.values(evaluate(store())), "2026-11").report;
  assert.equal(r.revenue.cur, 1100); // WIN = chỉ W
  assert.equal(r.revenue.curTest, 200 + 60 + 10); // A + B + C
  assert.equal(r.revenue.prev, 1000); // tháng trước của nhóm WIN tháng 11 = W tháng 10
  assert.equal(r.revenue.tCur, 50 * PRICE);
  assert.equal(r.revenue.tCurTest, (10 + 5 + 1) * PRICE);
});

test("UC3 — tháng 12: A lên WIN, B (Hủy) ra khỏi danh sách, C vẫn TEST", () => {
  const s = evaluate(store());
  assert.equal(row(s.B, "2026-12"), null);
  const r = report(Object.values(s), "2026-12").report;
  assert.equal(r.revenue.cur, 1200 + 300); // W + A
  assert.equal(r.revenue.curTest, 20); // C
  assert.equal(r.revenue.tCur, (60 + 20) * PRICE);
  assert.equal(r.revenue.tCurTest, 2 * PRICE);
  // Cột tháng trước của báo cáo tháng 12 so trên cùng tập SKU WIN tháng 12: W + A của tháng 11
  assert.equal(r.revenue.prev, 1100 + 200);
});

test("UC4 — lập kế hoạch tháng 12 trên app: cột Mục tiêu tháng sau của tháng 11 chia đúng nhóm tháng 12", () => {
  const r = report(Object.values(evaluate(store())), "2026-11").report;
  assert.equal(r.revenue.tNextDev, (60 + 20) * PRICE); // W + A (A thành WIN từ tháng 12)
  assert.equal(r.revenue.tNextTest, 2 * PRICE); // C
});

test("UC5 — ghi nhầm Tháng đánh giá = tháng ngồi đánh giá (12/2026) → A còn TEST hết tháng 12, sang tháng 1 mới WIN", () => {
  const s = evaluate(store());
  s.A.evalMonth = "2026-12";
  assert.equal(report(Object.values(s), "2026-12").report.revenue.curTest, 20 + 300);
  assert.equal(row(s.A, "2027-01")?.targetGroup?.cur, "dev");
});

test("UC6 — ô tổng nhóm: không có số tổng nạp từ sheet → cộng từ SKU; có số tổng → dùng số tổng", () => {
  const s = Object.values(evaluate(store()));
  assert.equal(report(s, "2026-12").report.revenue.tCur, (60 + 20) * PRICE);
  const withTeam = report(s, "2026-12", { cur: { dev: m({ revenue: 9999, profit: 1 }) }, next: {} });
  assert.equal(withTeam.report.revenue.tCur, 9999);
});

test("UC7 — mục tiêu đã chốt giá bán / giá vốn / phí Amazon: sửa Bảng mã, có đơn giá mới không làm đổi mục tiêu", () => {
  const locked: KpiTargetInput = { units: 100, tacos: 0.1, price: 20, storage_fee: 0, basecost_unit: 5, amazon_fee_unit: 4 };
  const unitBefore = { price: 20, basecost_unit: 5, amazon_fee_unit: 4, referral_pct: null };
  const unitAfter = { price: 25, basecost_unit: 7, amazon_fee_unit: 6, referral_pct: null };
  assert.deepEqual(computeTarget(locked, unitAfter), computeTarget(locked, unitBefore));
  // Dòng chưa chốt (dữ liệu cũ) thì đổi theo — đây là lý do app chốt lúc lưu
  const loose: KpiTargetInput = { units: 100, tacos: 0.1, price: null, storage_fee: 0 };
  assert.notDeepEqual(computeTarget(loose, unitAfter), computeTarget(loose, unitBefore));
});

test("UC8 — GIỚI HẠN ĐÃ BIẾT: đổi SKU đã WIN từ trước sang Hủy làm nó biến mất khỏi các tháng cũ", () => {
  const s = evaluate(store());
  s.W.status = "Hủy"; // không lưu lịch sử trạng thái → app không biết tháng 11 W còn là WIN
  assert.equal(row(s.W, "2026-11"), null);
  // Cách dùng đúng: SKU WIN muốn bỏ thì giữ Phát triển, chỉ ngừng điền mục tiêu
});
