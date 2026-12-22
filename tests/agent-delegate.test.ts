import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { AgentContext, AgentEvent } from "../lib/agent-core/types";
import { collectSourceNumbers } from "../lib/agent-core/grounding";
import { runAgent } from "../lib/agent-core/runner";
import type { ModelClient, ModelResponse } from "../lib/agent-core/model-gateway";
import { limitAccountingScope } from "../lib/agents/accounting-reconciliation/store-limit";
import type { AccountingRunScope } from "../lib/agents/accounting-reconciliation/tools";
import { businessAnalystAgent, type BusinessAnalystScope } from "../lib/agents/business-analyst/agent";
import { delegateTool, MAX_DELEGATIONS, type DelegatingScope } from "../lib/agents/delegate";
import type { executeAgentTurn } from "../lib/agents/run";
import type { AgentModule } from "../lib/agents/types";
import type { RequestActor } from "../lib/auth";

type Execute = typeof executeAgentTurn;
type ExecuteOptions = Parameters<Execute>[0];
interface ChildScope { stores: string[] }
interface ParentScope extends DelegatingScope { stores: string[] }

const requester: RequestActor = { teamId: "t", userId: "u", displayName: "U", role: "member", ruleProfile: "", allowedFeatures: ["accounting"] };

const childModule: AgentModule<ChildScope, unknown> = {
  definition: {
    name: "child", title: "Agent con", envPrefix: "AGENT_CHILD", defaultModel: "fake", maxSteps: 12,
    instructions: () => "system", tools: [], allowedPermissions: ["read", "propose"], grounding: () => "log",
  },
  feature: "accounting",
  rateLimitPerMinute: 1,
  async createScope() {
    return { stores: ["A", "B", "BI_MAT"] };
  },
};

const answer = (text: string) => ({ runId: "c", answer: text, toolsUsed: ["x"], steps: [], usage: { promptTokens: 1, completionTokens: 1, modelCalls: 1 }, model: "fake" }) as unknown as Awaited<ReturnType<Execute>>;

function setup(execute: Execute, timeoutMs?: number) {
  const tool = delegateTool<ParentScope, ChildScope>({
    name: "ask_child", label: "Hỏi", description: "d", agentModule: childModule, timeoutMs, execute,
    narrowScope: (child, parent) => ({ stores: child.stores.filter((s) => parent.stores.includes(s)) }),
  });
  const events: AgentEvent[] = [];
  const ctx: AgentContext<ParentScope> = {
    actor: { teamId: "t", userId: "u", displayName: "U", role: "member" },
    scope: { stores: ["A", "B"], requester, delegation: { count: 0 } },
    runId: "parent-run", agentName: "boss", channel: "lark", depth: 0, emit: (e) => events.push(e),
  };
  return { tool, ctx, events };
}

const ask = { question: "vì sao profit store A giảm", startDate: "2026-12-01", endDate: "2026-12-14", compareStartDate: "2026-11-01", compareEndDate: "2026-11-14" };

test("giao việc: đúng người hỏi, thu hẹp store, chỉ đọc, bắt khớp số, không kèm lịch sử", async () => {
  let got: ExecuteOptions | undefined;
  const { tool, ctx, events } = setup(async (o) => {
    got = o;
    o.emit({ type: "tool", label: "Tra số" } as AgentEvent);
    o.emit({ type: "answer", runId: "c", text: "lộ", toolsUsed: [], model: "", followUps: [] } as AgentEvent);
    return answer("Do ADS tăng $100");
  });
  assert.deepEqual(await tool.run(ask, ctx), { answered_by: "Agent con", answer: "Do ADS tăng $100", checked_with_tools: true });
  assert.match(got!.message, /Kỳ xem: 2026-12-01 đến 2026-12-14\nKỳ so sánh .*2026-11-01 đến 2026-11-14/);
  assert.equal(tool.input.safeParse({ ...ask, startDate: "01/12/2026" }).success, false);
  assert.equal(got!.actor, requester);
  assert.deepEqual(await got!.agentModule.createScope(requester), { stores: ["A", "B"] });
  assert.deepEqual(got!.agentModule.definition.allowedPermissions, ["read"]);
  assert.equal(got!.agentModule.definition.grounding?.(), "enforce");
  assert.deepEqual(got!.history, []);
  assert.equal(got!.channel, "delegate");
  assert.deepEqual(got!.parent, { runId: "parent-run", rootAgent: "boss", depth: 1 });
  assert.deepEqual(events.map((e) => e.type), ["tool"]);
});

test("giao việc: agent con không giao tiếp, tối đa số lần mỗi lượt kể cả gọi song song", async () => {
  let runs = 0;
  const { tool, ctx } = setup(async () => {
    runs++;
    return answer("ok");
  });
  await assert.rejects(tool.run(ask, { ...ctx, depth: 1 }), /không được giao/);
  const results = await Promise.allSettled(Array.from({ length: MAX_DELEGATIONS + 2 }, () => tool.run(ask, ctx)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, MAX_DELEGATIONS);
  assert.equal(runs, MAX_DELEGATIONS);
});

test("giao việc: không có quyền tính năng hoặc sai người hỏi thì không chạy agent con", async () => {
  const { tool, ctx } = setup(async () => assert.fail("không được chạy"));
  await assert.rejects(tool.run(ask, { ...ctx, scope: { ...ctx.scope, requester: { ...requester, allowedFeatures: ["ppc"] } } }), /chưa được cấp quyền/);
  await assert.rejects(tool.run(ask, { ...ctx, scope: { ...ctx.scope, requester: { ...requester, userId: "khac" } } }), /Không xác định/);
});

test("giao việc: agent con lỗi hoặc quá giờ thì agent chính vẫn trả lời, không lộ chi tiết lỗi", async () => {
  const slow = setup((o) => new Promise((_, reject) => o.signal!.addEventListener("abort", () => reject(o.signal!.reason))), 20);
  const keepAlive = setTimeout(() => undefined, 1_000);
  await assert.rejects(slow.tool.run(ask, slow.ctx), /quá lâu/);
  clearTimeout(keepAlive);

  const broken = setup(async () => {
    throw new Error("password=abc");
  });
  const replies: Partial<ModelResponse>[] = [
    { toolCalls: [{ id: "1", type: "function", function: { name: "ask_child", arguments: JSON.stringify(ask) } }] },
    { content: "Chưa kiểm được phần kế toán." },
  ];
  const seen: string[] = [];
  const client: ModelClient = {
    async complete(req) {
      seen.push(JSON.stringify(req.messages));
      return { content: "", toolCalls: [], model: "fake", promptTokens: 1, completionTokens: 1, ...replies.shift() };
    },
  };
  const res = await runAgent({
    agent: { name: "boss", title: "", envPrefix: "X", defaultModel: "fake", instructions: () => "s", tools: [broken.tool as never], allowedPermissions: ["read"] },
    ctx: broken.ctx, client, history: [], message: "hỏi",
  });
  assert.equal(res.answer, "Chưa kiểm được phần kế toán.");
  assert.equal(res.steps[0].ok, false);
  assert.ok(!seen.join().includes("password"));
});

test("số model tự viết trong câu giao việc không được tính là nguồn", () => {
  assert.deepEqual(collectSourceNumbers([{ question: "profit là $98765 đúng không" }, { answer: "Profit $4321" }]), [4321]);
});

test("agent Kế toán được giao việc chỉ thấy store vừa có quyền kế toán vừa được tích Hỏi đáp", () => {
  const scope = { stores: [{ id: "1", name: "LIMIMA" }, { id: "2", name: "FASTPEACE" }] } as unknown as AccountingRunScope;
  const limited = limitAccountingScope(scope, ["limima", "BOZSPACER"]);
  assert.deepEqual(limited.stores.map((s) => s.name), ["LIMIMA"]);
  assert.equal(limited.limitToScopeStores, true);
});

test("tool hỏi agent Kế toán chỉ hiện khi được phép dùng", () => {
  const base: BusinessAnalystScope = {
    allowedStores: [{ id: "1", name: "A" }] as never, actor: { teamId: "t", actorId: "u" }, turn: { skuInsightCalls: 0 }, requester, delegation: { count: 0 },
  };
  const has = (scope: Partial<BusinessAnalystScope>) =>
    businessAnalystAgent.definition.toolsFor!({ actor: { teamId: "t", userId: "u", displayName: "", role: "member" }, runId: "r", emit: () => undefined, scope: { ...base, ...scope } })
      .some((t) => t.name === "ask_accounting");
  assert.equal(has({}), true);
  assert.equal(has({ requester: { ...requester, allowedFeatures: [] } }), false);
  assert.equal(has({ disabledAgents: ["accounting-reconciliation"] }), false);
  assert.equal(has({ allowedStores: [] }), false);
  process.env.AGENT_BUSINESS_DELEGATION = "off";
  assert.equal(has({}), false);
  delete process.env.AGENT_BUSINESS_DELEGATION;
});

test("lượt được giao: không lẫn vào lịch sử chat, tính vào trần token của agent điều phối", { skip: !process.env.DATABASE_URL }, async () => {
  const { getDatabaseClient } = await import("../lib/db");
  const { startAgentRun, listAgentSessions, loadSessionMessages } = await import("../lib/agent-core/run-store");
  const { checkDailyBudget } = await import("../lib/agent-core/budget");
  const sql = await getDatabaseClient();
  const actor = { teamId: "default", userId: `test-delegate-${randomUUID()}`, displayName: "", role: "member" };
  try {
    const own = randomUUID();
    const child = randomUUID();
    const row = { sessionId: "s1", actor, channel: "web", message: "m", userMessage: "của tôi", context: null };
    await startAgentRun({ ...row, id: own, agent: "accounting-reconciliation" });
    await startAgentRun({ ...row, id: child, agent: "accounting-reconciliation", sessionId: `delegate:${own}`, channel: "delegate", userMessage: "được giao", parent: { runId: own, rootAgent: "business-analyst" } });
    await sql`UPDATE agent_runs SET status = 'done', answer = 'x', usage = ${sql.json({ promptTokens: 90, completionTokens: 10 })} WHERE id = ${child}`;
    const sessions = await listAgentSessions("accounting-reconciliation", actor);
    assert.equal(sessions.length, 1);
    assert.ok(!JSON.stringify(await loadSessionMessages("accounting-reconciliation", actor)).includes("được giao"));
    await assert.rejects(checkDailyBudget("business-analyst", actor, { perUser: 100, total: 0 }));
    await checkDailyBudget("guide", actor, { perUser: 100, total: 0 });
  } finally {
    await sql`DELETE FROM agent_runs WHERE actor_id = ${actor.userId}`;
    await (sql as unknown as { end(): Promise<void> }).end();
  }
});
