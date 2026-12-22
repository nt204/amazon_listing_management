import test from "node:test";
import assert from "node:assert/strict";

import { isWithinAgentBidLimit, limitAgentBid } from "../lib/ppc/bid-limit";
import { executeLarkAgentTool } from "../lib/accounting/lark-agent-service";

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
