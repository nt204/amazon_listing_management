import test, { after } from "node:test";
import assert from "node:assert/strict";

import { getDatabaseClient } from "../lib/db";
import { getRedisClient } from "../lib/redis";
import { ppcAgent, type PpcAgentScope } from "../lib/agents/ppc/agent";
import { AGENT_MAX_SALE_KW_BID, AGENT_MAX_SALE_KW_BUDGET, isWithinAgentBidLimit, limitAgentBid, limitAgentSaleKw } from "../lib/ppc/bid-limit";
import { executeLarkAgentTool } from "../lib/accounting/lark-agent-service";
import { setLastBidRecommendations } from "../lib/accounting/lark-conversation-memory";

// Đóng kết nối, nếu không tiến trình test treo mãi.
after(async () => {
  getRedisClient()?.disconnect();
  if (process.env.DATABASE_URL) await (await getDatabaseClient()).end({ timeout: 2 });
});

test("bid qua agent: trong 20% giữ nguyên, vượt thì kéo về đúng trần", () => {
  assert.deepEqual(limitAgentBid(1, 1.2), { bid: 1.2, limited: false });
  assert.deepEqual(limitAgentBid(1, 0.8), { bid: 0.8, limited: false });
  assert.deepEqual(limitAgentBid(1, 20), { bid: 1.2, limited: true });
  assert.deepEqual(limitAgentBid(0.65, 0.1), { bid: 0.52, limited: true });
});

test("bid qua agent: làm tròn không bao giờ vượt 20%", () => {
  for (let cents = 2; cents <= 500; cents++) {
    const current = cents / 100;
    for (const wanted of [0.01, 20]) {
      const result = limitAgentBid(current, wanted)!;
      assert.ok(isWithinAgentBidLimit(current, result.bid), `${current} → ${result.bid}`);
    }
  }
});

test("bid qua agent: không biết bid hiện tại thì không cho đổi", () => {
  assert.equal(limitAgentBid(0, 1), null);
  assert.equal(isWithinAgentBidLimit(0, 1), false);
});

test("tạo yêu cầu PPC mà không rõ người hỏi thì bị từ chối", async () => {
  for (const tool of ["requestBidAction", "requestNegativeKeywordAction", "requestLaunchSaleKwAction"]) {
    const result = JSON.parse(await executeLarkAgentTool(tool, "{}", "test-session"));
    assert.match(result.error, /Không xác định được tài khoản/);
  }
});

test("Sale KW qua agent: ngân sách và bid không vượt trần, có báo khi bị hạ", () => {
  const high = limitAgentSaleKw(100, 9);
  assert.equal(high.budget, AGENT_MAX_SALE_KW_BUDGET);
  assert.equal(high.bid, AGENT_MAX_SALE_KW_BID);
  assert.equal(high.notes.length, 2);
  const normal = limitAgentSaleKw(10, 0.8);
  assert.deepEqual([normal.budget, normal.bid, normal.notes.length], [10, 0.8, 0]);
});

const toolNames = (scope: Partial<PpcAgentScope>) =>
  ppcAgent.definition.toolsFor!({ scope: { allowedStores: [], actor: { teamId: "t", actorId: "a" }, turn: { skuInsightCalls: 0 }, mode: "read", canSeeProfit: true, ...scope } } as never)
    .map((tool) => tool.name);

test("agent PPC trên web và khi được giao việc: không có tool tạo yêu cầu", () => {
  const read = toolNames({ mode: "read" });
  assert.ok(read.includes("listBidRecommendations"));
  assert.deepEqual(read.filter((name) => /^request|^reviewBid/.test(name)), []);
  const lark = toolNames({ mode: "lark" });
  for (const name of ["requestBidAction", "requestNegativeKeywordAction", "requestLaunchSaleKwAction"]) assert.ok(lark.includes(name), name);
});

test("agent PPC: không có quyền kế toán thì không thấy tool doanh thu / lãi SKU", () => {
  const names = toolNames({ canSeeProfit: false });
  for (const name of ["getSkuInsight", "getSkuWatchlist", "getSkuProfit"]) assert.ok(!names.includes(name), name);
});

test("chọn theo số thứ tự: store lấy từ danh sách vừa hiện, không theo tên model điền", async () => {
  const session = `guard-test-${Date.now()}`;
  const stores = [{ id: "store-a", name: "AAA" }, { id: "store-b", name: "BBB" }];
  const actor = { teamId: "default", actorId: "khong-co-that" };
  const call = async (tool: string, args: object) =>
    JSON.parse(await executeLarkAgentTool(tool, JSON.stringify(args), session, { skuInsightCalls: 0 }, stores, actor));
  assert.match((await call("requestBidAction", { itemIndices: [1] })).error, /Chưa có danh sách/);
  await setLastBidRecommendations(session, [{ id: "r1", storeId: "store-a", storeName: "AAA" }] as never);
  // Nhiều store được xem vẫn không hỏi lại store: đi thẳng tới bước kiểm quyền thao tác
  const own = await call("requestBidAction", { itemIndices: [1] });
  assert.equal(own.needsStoreClarification, undefined);
  assert.ok(own.error);
  assert.match((await call("requestBidAction", { itemIndices: [1], storeQuery: "BBB" })).error, /của store AAA/);
  await setLastBidRecommendations(session, [{ id: "r2", storeId: "store-c", storeName: "CCC" }] as never);
  assert.match((await call("reviewBidWithAi", { stt: 1 })).error, /không có quyền/);
  await setLastBidRecommendations(session, []);
});
