import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import { evaluateBudget, resolveDailyLimits } from "../lib/agent-core/budget";
import { checkGrounding, extractNumbers, redactUngrounded, UNVERIFIED_MARK } from "../lib/agent-core/grounding";
import type { ModelClient, ModelResponse } from "../lib/agent-core/model-gateway";
import { runAgent } from "../lib/agent-core/runner";
import type { AgentDefinition, AgentTool, GroundingMode } from "../lib/agent-core/types";
import { businessAnalystAgent } from "../lib/agents/business-analyst/agent";

const bad = (answer: string, ...sources: unknown[]) => checkGrounding(answer, sources).ungrounded;

test("đọc số: tiền, %, k/triệu, số âm; bỏ qua ngày, link, mã SKU, số thứ tự", () => {
  const values = extractNumbers("1. **BOZ**: $18,749 (24.5%), -$1.2k ngày 14/12/2026, tháng 12/2026, 2026-12-14, SKU GOL110601, FBA19S870Z0D [xem](https://a.b/?id=999)");
  assert.deepEqual(values.map((t) => [t.kind, t.value]), [["money", 18749], ["percent", 24.5], ["money", 1200]]);
});

test("số khớp kết quả tool thì đạt, kể cả làm tròn, tỷ lệ 0.x và số trong chuỗi", () => {
  const tool = { totals: { revenue: 98518.4, tacos: 0.2184, profit: -1421 }, note: "Ads $4,930.61" };
  assert.deepEqual(bad("Revenue $98,518, TACOS 21.8%, Profit -$1,421, Ads $4,931, khoảng $98.5k", tool), []);
});

test("số bịa bị bắt; số lệch dù chỉ một chút cũng bị bắt", () => {
  const tool = { revenue: 98518, profit: 21065 };
  assert.deepEqual(bad("Revenue $98,518, Profit $23,257", tool), ["$23,257"]);
  assert.deepEqual(bad("Revenue $98,618", tool), ["$98,618"]);
  assert.deepEqual(bad("Tồn 5,000 units", tool), ["5,000"]);
});

test("số suy ra từ số có nguồn trong câu trả lời thì đạt: hiệu, tổng, %, trung bình ngày", () => {
  const tool = { a: 98518, b: 57537 };
  assert.deepEqual(bad("Từ $57,537 lên $98,518, tăng $40,981 (+71.2%), cộng lại $156,055. Trung bình 14 ngày là $7,037/ngày.", tool), []);
  assert.deepEqual(bad("Từ $57,537 lên $98,518, tăng 85%", tool), ["85%"]);
});

test("số người dùng nêu và số nguyên nhỏ không bị coi là bịa; lời dặn trình bày không phải nguồn", () => {
  assert.deepEqual(bad("Không phải $50,000; có 3 SKU trong 14 ngày", "phải là $50,000 chứ", {}), []);
  assert.deepEqual(bad("Lãng phí $777", { instructions: "ví dụ $777" }), ["$777"]);
});

test("bỏ số không có nguồn, giữ phần còn lại", () => {
  const answer = "Revenue $98,518, Profit $23,257.";
  const text = redactUngrounded(answer, checkGrounding(answer, [{ r: 98518 }]).tokens);
  assert.ok(text.startsWith(`Revenue $98,518, Profit ${UNVERIFIED_MARK}.`));
});

const tool: AgentTool<null> = {
  name: "get", label: "Tra", description: "", permission: "read", input: z.object({}).loose(),
  async run() { return { revenue: 98518 }; },
};
async function run(mode: GroundingMode | null, replies: string[]) {
  const seen: string[] = [];
  const queue: Partial<ModelResponse>[] = [
    { toolCalls: [{ id: "1", type: "function", function: { name: "get", arguments: "{}" } }] },
    ...replies.map((content) => ({ content })),
  ];
  const client: ModelClient = {
    async complete(request) {
      seen.push(String(request.messages.at(-1)?.content));
      return { content: "", toolCalls: [], model: "fake", promptTokens: 10, completionTokens: 5, ...queue.shift() };
    },
  };
  const agent: AgentDefinition<null> = {
    name: "t", title: "t", envPrefix: "T", defaultModel: "x", instructions: () => "Ví dụ: $23,257", tools: [tool],
    allowedPermissions: ["read"], maxSteps: 5, grounding: () => mode,
  };
  let usage = 0;
  const result = await runAgent({
    agent, client, history: [], message: "doanh thu?", onUsage: (u) => { usage = u.promptTokens; },
    ctx: { actor: { teamId: "t", userId: "u", displayName: "", role: "admin" }, scope: null, runId: "r", emit: () => undefined },
  });
  return { ...result, seen, usageSeen: usage };
}

test("runner log: không sửa câu trả lời, chỉ ghi số không khớp", async () => {
  const r = await run("log", ["Revenue $23,257"]);
  assert.equal(r.answer, "Revenue $23,257");
  assert.deepEqual(r.checks?.grounding, { mode: "log", checked: 1, ungrounded: ["$23,257"], retried: false, redacted: false });
  assert.equal(r.usageSeen, 20);
});

test("runner enforce: bắt làm lại; vẫn sai thì bỏ số", async () => {
  const fixed = await run("enforce", ["Revenue $23,257", "Revenue $98,518"]);
  assert.equal(fixed.answer, "Revenue $98,518");
  assert.equal(fixed.checks?.grounding?.retried, true);
  assert.match(fixed.seen.at(-1)!, /\$23,257/);
  const stubborn = await run("enforce", ["Revenue $23,257", "Revenue $23,257"]);
  assert.ok(!stubborn.answer.includes("23,257"));
  assert.equal(stubborn.checks?.grounding?.redacted, true);
});

test("trần token: chặn khi hết, cảnh báo từ 80%, 0 = không giới hạn", () => {
  const limits = { perUser: 100, total: 1000 };
  assert.deepEqual(evaluateBudget({ user: 10, total: 10 }, limits), { blocked: null, warning: null });
  assert.match(evaluateBudget({ user: 85, total: 85 }, limits).warning!, /85%/);
  assert.ok(evaluateBudget({ user: 100, total: 100 }, limits).blocked);
  assert.ok(evaluateBudget({ user: 0, total: 1000 }, limits).blocked);
  assert.equal(evaluateBudget({ user: 1e9, total: 1e9 }, { perUser: 0, total: 0 }).blocked, null);
  process.env.T_X_DAILY_TOKENS_PER_USER = "0";
  assert.deepEqual(resolveDailyLimits("T_X", limits), { perUser: 0, total: 1000 });
  delete process.env.T_X_DAILY_TOKENS_PER_USER;
});

test("lời dặn agent Phân tích kinh doanh là chữ thật, không phải [object Promise]", { skip: !process.env.DATABASE_URL }, async () => {
  const text = await businessAnalystAgent.definition.instructions({
    actor: { teamId: "default", userId: "test", displayName: "", role: "admin" }, runId: "test", emit: () => undefined,
    scope: { allowedStores: [{ id: "1", name: "STORE_THU" }] as never, actor: { teamId: "default", actorId: "test" }, turn: { skuInsightCalls: 0 },
      requester: { teamId: "default", userId: "test", displayName: "", role: "admin", ruleProfile: "", allowedFeatures: [] }, delegation: { count: 0 } },
  });
  assert.ok(!text.includes("[object Promise]"));
  assert.match(text, /PHẠM VI STORE ĐƯỢC CẤP QUYỀN: STORE_THU/);
  assert.match(text, /Hôm nay là: \d{4}-\d{2}-\d{2}/);
});
