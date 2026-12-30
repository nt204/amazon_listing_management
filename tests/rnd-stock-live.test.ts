import assert from "node:assert/strict";
import test from "node:test";
import { withStock } from "../lib/rnd/store-agent/stock-live";
import { stockNote, type StockPace } from "../lib/rnd/store-agent/stock";
import type { AppReport } from "../lib/rnd/store-agent/app-report";

const pace = (x: Partial<StockPace>): StockPace => ({ sku: "A", asOf: "2026-12-26", on: 250, held: 0, inbound: 80, emptySince: null, neverSince: null, firstIn: null, gaps: [], months: [], sold30: 69, usual: 100, daysLeft: 65, ...x });
const report = (note: string) => ({ stock: null, ideas: [{ niche: "Emt", phoi: "stone", gates: { own: { state: "pass", note } } }] }) as unknown as AppReport;

test("chỉ câu kho đổi theo số mới, phần trước và sau giữ nguyên", () => {
  for (const old of [pace({}), pace({ emptySince: "2026-12-10" }), pace({ sold30: 1469, inbound: 0 })]) {
    const next = stockNote([pace({ asOf: "2026-12-30", on: 1200 })]);
    const out = withStock(report(`Cặp gốc của store đang WIN. ${stockNote([old])}. Khách gõ đúng nhóm này: 3 đơn`), { alerts: [], notes: { "emt|stone": next } });
    assert.equal(out.ideas[0].gates.own.note, `Cặp gốc của store đang WIN. ${next}. Khách gõ đúng nhóm này: 3 đơn`);
  }
});

test("chưa có số kho hằng ngày, hoặc ý không có câu kho, thì để nguyên", () => {
  const r = report("Chưa bán cặp này");
  assert.equal(withStock(r, null), r);
  assert.equal(withStock(r, { alerts: [], notes: { "emt|stone": "Kho 30/12: x" } }).ideas[0].gates.own.note, "Chưa bán cặp này");
});
