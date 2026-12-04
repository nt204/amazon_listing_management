import test from "node:test";
import assert from "node:assert/strict";

import { classifyLarkMessage, isShortFollowUp } from "../lib/agents/router";

const route = (text: string) => {
  const r = classifyLarkMessage(text);
  return r.kind === "legacy" ? "legacy" : r.agent;
};

test("câu hỏi cách dùng có tên màn → agent hướng dẫn đúng màn", () => {
  assert.equal(route("làm sao để lên camp Sale KW"), "ppc-salekw-guide");
  assert.equal(route("cách duyệt negative keyword ở đâu"), "ppc-negative-guide");
  assert.equal(route("hướng dẫn chỉnh bid tay"), "ppc-manualbid-guide");
  assert.equal(route("auto bid dùng thế nào"), "ppc-autobid-guide");
  assert.equal(route("cách tạo mockup"), "auto-mockup-guide");
  assert.equal(route("làm thế nào để import file vào kế toán"), "acc-dashboard-guide");
  assert.equal(route("lên camp cho sku mới làm sao"), "ppc-newcamp-guide");
});

test("hỏi cách dùng nhưng không rõ màn → bot cũ", () => {
  assert.equal(route("làm sao để dùng cái này"), "legacy");
});

test("giải thích / đối soát số → agent kế toán", () => {
  assert.equal(route("profit tháng này tính thế nào"), "accounting-reconciliation");
  assert.equal(route("vì sao lợi nhuận dashboard lệch với KQKD"), "accounting-reconciliation");
  assert.equal(route("số phí FBA của LIMIMA có đúng không"), "accounting-reconciliation");
  assert.equal(route("công thức margin là gì"), "accounting-reconciliation");
});

test("câu số liệu chung và lệnh thao tác PPC → bot cũ", () => {
  assert.equal(route("doanh thu hôm qua của BOZSPACER"), "legacy");
  assert.equal(route("store nào cần chú ý hôm nay"), "legacy");
  assert.equal(route("xác nhận"), "legacy");
  assert.equal(route("giảm bid cho target abc 20%"), "legacy");
  assert.equal(route("thêm negative cho keyword free"), "legacy");
});

test("câu nối tiếp ngắn", () => {
  assert.equal(isShortFollowUp("còn LIMIMA thì sao"), true);
  assert.equal(isShortFollowUp("tháng trước?"), true);
  assert.equal(isShortFollowUp("doanh thu hôm qua của BOZSPACER"), false);
});
