import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AWD_MONTHLY_RATE,
  daysInMonth,
  fbaMonthlyRate,
  inferCuftPerUnit,
  seasonFactorForDate,
} from "../lib/accounting/dashboard-storage-math";

describe("dashboard-storage math", () => {
  it("uses $0.78 for Jan–Sep and $2.40 for Oct–Dec", () => {
    assert.equal(fbaMonthlyRate(1), 0.78);
    assert.equal(fbaMonthlyRate(9), 0.78);
    assert.equal(fbaMonthlyRate(10), 2.4);
    assert.equal(fbaMonthlyRate(12), 2.4);
    assert.equal(AWD_MONTHLY_RATE, 0.48);
  });

  it("computes seasonal adjustment for Dec (next=Jan) and Sep (next=Oct)", () => {
    // Dec snapshot has next-month (Jan) rate $0.78, Dec actual rate is $2.40
    const decFactor = seasonFactorForDate("2026-12-15", "2026-12-15");
    assert.ok(Math.abs(decFactor - 2.4 / 0.78) < 1e-9);

    // Sep snapshot has next-month (Oct) rate $2.40, Sep actual rate is $0.78
    const sepFactor = seasonFactorForDate("2026-09-15", "2026-09-15");
    assert.ok(Math.abs(sepFactor - 0.78 / 2.4) < 1e-9);

    // Nov snapshot has next-month (Dec) rate $2.40, Nov actual rate is $2.40
    assert.equal(seasonFactorForDate("2026-11-15", "2026-11-15"), 1);
  });

  it("infers cu.ft/unit accurately from estimated-storage-cost-next-month", () => {
    // In Dec, next-month rate is Jan ($0.78). 100 units * 0.1 cuft * $0.78 = $7.80
    const cuft = inferCuftPerUnit(7.8, 100, "2026-12-15");
    assert.ok(cuft != null && Math.abs(cuft - 0.1) < 1e-9);
    assert.equal(daysInMonth(2026, 12), 31);
  });
});
