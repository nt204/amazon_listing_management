import test from "node:test";
import assert from "node:assert/strict";

import { checkGrounding, extractNumbers } from "../lib/agent-core/grounding";
import { checkPeriods } from "../lib/agent-core/period-check";

const wrong = (answer: string, ...outputs: unknown[]) => checkPeriods(answer, outputs.map((output) => ({ input: {}, output }))).mismatched;
const day = { khoang_ngay: { tu: "2026-12-14", den: "2026-12-14" }, skus: [{ sku: "A", profit: 265.26 }] };
const month = { period: { startDate: "2026-12-01", endDate: "2026-12-14" }, previousPeriod: { startDate: "2026-11-01", endDate: "2026-11-14" } };

test("kỳ: bắt đúng lỗi lãi SKU một ngày nhưng ghi cả tháng, mọi cách viết", () => {
  for (const text of ["từ **01/12/2026** đến **14/12/2026**", "01/12 - 14/12/2026", "01/12–14/12", "01 - 14/12/2026", "2026-12-01 đến 2026-12-14"]) {
    assert.equal(wrong(`Top SKU ${text}: lãi $265.26`, day).length, 1, text);
    assert.deepEqual(wrong(`Profit ${text}`, month), [], text);
  }
});

test("kỳ: sai kỳ so sánh bị bắt, đúng thì qua", () => {
  assert.deepEqual(wrong("01/12/2026 - 14/12/2026 so với 01/11/2026 - 14/11/2026", month), []);
  assert.deepEqual(wrong("01/12/2026 - 14/12/2026 so với 17/11/2026 - 30/11/2026", month), ["17/11/2026 - 30/11/2026"]);
});

test("kỳ: không báo nhầm khi không đủ căn cứ, kế hoạch tương lai, dòng theo ngày, nhắc lại kỳ được hỏi", () => {
  assert.deepEqual(wrong("tồn kho 01/12 - 14/12", { skus: 3 }), []);
  assert.deepEqual(wrong("Theo dõi tiếp từ 23/12/2026 đến 30/12/2026", month), []);
  assert.deepEqual(wrong("Dữ liệu 01/12/2026 đến 14/12/2026 (bạn hỏi 01/12/2026 đến 22/12/2026)", month), []);
  const rows = { ...month, days: ["03", "04", "05", "06"].map((d) => ({ date: `2026-12-${d}` })) };
  assert.deepEqual(wrong("Giảm mạnh 03/12/2026 - 06/12/2026", rows), []);
  assert.deepEqual(wrong("KPI 01/12/2026 đến 14/12/2026", { ...day }, { ky: "2026-12" }), []);
  assert.deepEqual(wrong("Theo agent Kế toán, 01/12/2026 đến 14/12/2026", day, { answer: "Profit từ 01/12/2026 đến 14/12/2026 là $1" }), []);
});

test("số kiểu Việt: 49,8% và 1.234.567 đọc đúng, không bị coi là bịa", () => {
  assert.deepEqual(extractNumbers("tăng 49,8% và 1.234.567 đơn, $1,234").map((t) => t.value), [49.8, 1234567, 1234]);
  assert.deepEqual(checkGrounding("tăng +49,8%", [{ pct: 49.83 }]).ungrounded, []);
  assert.equal(checkGrounding("tăng +49,8%", [{ pct: 12 }]).ungrounded.length, 1);
  assert.deepEqual(extractNumbers("lãi $30.227,98, phí 1.234.567,5 và $49.529, giá $0.125").map((t) => t.value), [30227.98, 1234567.5, 49529, 0.125]);
  assert.deepEqual(checkGrounding("lãi $30.227,98 từ 1.234 đơn", [{ profit: 30227.98, orders: 1234 }]).ungrounded, []);
  assert.deepEqual(checkGrounding("lãi $30.227,98", [{ profit: 30100 }]).ungrounded, ["$30.227,98"]);
});
