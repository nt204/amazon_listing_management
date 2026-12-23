import test from "node:test";
import assert from "node:assert/strict";

import { classifyLarkMessage, isShortFollowUp } from "../lib/agents/router";

const route = (text: string) => {
  const r = classifyLarkMessage(text);
  if (r.kind === "legacy") return "legacy";
  return r.kind === "guide" ? `guide:${r.screen ?? "?"}` : r.agent;
};

test("câu hỏi cách dùng có tên màn → agent Hướng dẫn, đúng gói kiến thức của màn", () => {
  assert.equal(route("làm sao để lên camp Sale KW"), "guide:ppc-salekw");
  assert.equal(route("cách duyệt negative keyword ở đâu"), "guide:ppc-negative");
  assert.equal(route("hướng dẫn chỉnh bid tay"), "guide:ppc-manualbid");
  assert.equal(route("auto bid dùng thế nào"), "guide:ppc-autobid");
  assert.equal(route("cách tạo mockup"), "guide:auto-mockup");
  assert.equal(route("làm thế nào để import file vào kế toán"), "guide:acc-dashboard");
  assert.equal(route("lên camp cho sku mới làm sao"), "guide:ppc-newcamp");
});

test("hỏi cách dùng nhưng không rõ màn → agent Hướng dẫn hỏi lại màn", () => {
  assert.equal(route("làm sao để dùng cái này"), "guide:?");
});

test("giải thích / đối soát số → agent kế toán", () => {
  assert.equal(route("profit tháng này tính thế nào"), "accounting-reconciliation");
  assert.equal(route("vì sao lợi nhuận dashboard lệch với KQKD"), "accounting-reconciliation");
  assert.equal(route("số phí FBA của LIMIMA có đúng không"), "accounting-reconciliation");
  assert.equal(route("công thức margin là gì"), "accounting-reconciliation");
});

test("câu số liệu chung → agent Điều phối", () => {
  assert.equal(route("doanh thu hôm qua của BOZSPACER"), "legacy");
  assert.equal(route("store nào cần chú ý hôm nay"), "legacy");
  assert.equal(route("xác nhận"), "legacy");
});

test("xem quảng cáo và lệnh PPC → agent PPC", () => {
  for (const text of [
    "giảm bid cho target abc 20%", "thêm negative cho keyword free", "đề xuất bid LIMIMA", "keyword nào nên phủ định",
    "search term nào đốt tiền ở BOZSPACER", "keyword nào lên được camp Sale KW", "PPC LIMIMA nên làm gì trước",
    "duyệt số 1", "duyệt tất cả", "số 2 đặt bid 0.65", "AI review số 3", "phủ định số 1, 2", "lên camp số 1",
  ]) assert.equal(route(text), "ppc", text);
});

test("câu có cả quảng cáo và mảng khác → agent Điều phối tự hỏi agent PPC", () => {
  for (const text of ["doanh thu và bid của LIMIMA tuần này", "SKU nào hết hàng mà vẫn chạy ppc", "target KPI tháng này của LIMIMA"])
    assert.equal(route(text), "legacy", text);
});

test("vừa hỏi vì sao vừa cần PPC / việc nên làm → agent điều phối, không đi thẳng agent kế toán", () => {
  assert.equal(route("vì sao profit LIMIMA giảm và nên chỉnh bid thế nào"), "legacy");
  assert.equal(route("vì sao lợi nhuận BOZSPACER lệch, cần nhập hàng gì không"), "legacy");
  assert.equal(route("vì sao lợi nhuận dashboard lệch với KQKD"), "accounting-reconciliation");
});

test("câu nối tiếp ngắn", () => {
  assert.equal(isShortFollowUp("còn LIMIMA thì sao"), true);
  assert.equal(isShortFollowUp("tháng trước?"), true);
  assert.equal(isShortFollowUp("số 2"), true);
  assert.equal(isShortFollowUp("xem thêm"), true);
  assert.equal(isShortFollowUp("doanh thu hôm qua của BOZSPACER"), false);
});

test("lệnh vận hành crawler → agent Vận hành; câu hỏi số liệu tồn kho vẫn về bot cũ", () => {
  assert.equal(route("tải kế toán BOZSPACER hôm qua"), "ops-runner");
  assert.equal(route("crawl kế toán xong chưa"), "ops-runner");
  assert.equal(route("chạy bù tồn kho AWD"), "ops-runner");
  assert.equal(route("hủy lệnh crawl đang chạy"), "ops-runner");
  assert.equal(route("trạng thái crawler sao rồi"), "ops-runner");
  assert.equal(route("tồn kho LIMIMA bao nhiêu"), "legacy");
  assert.equal(route("kế toán tháng này lãi bao nhiêu"), "legacy");
  assert.equal(route("xác nhận"), "legacy");
});
