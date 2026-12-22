import test from "node:test";
import assert from "node:assert/strict";

import { AGENT_MODULES } from "../lib/agents/registry";
import { effectiveDailyLimits } from "../lib/agents/settings";

test("mọi agent đều có trần token mỗi ngày", () => {
  for (const agentModule of Object.values(AGENT_MODULES)) {
    const limits = effectiveDailyLimits(agentModule);
    assert.ok(limits && limits.perUser > 0 && limits.total >= limits.perUser, agentModule.definition.name);
  }
});

test("trần admin chỉnh được ưu tiên, kể cả 0 = không giới hạn; trường chưa chỉnh giữ mặc định", () => {
  const agentModule = AGENT_MODULES["accounting-reconciliation"];
  const base = effectiveDailyLimits(agentModule)!;
  assert.deepEqual(effectiveDailyLimits(agentModule, { tokensPerUser: 0 }), { perUser: 0, total: base.total });
  assert.deepEqual(effectiveDailyLimits(agentModule, { tokensTotal: 5 }), { perUser: base.perUser, total: 5 });
});

test("agent trả lời số liệu mặc định chặn số không có nguồn", () => {
  const saved = { a: process.env.AGENT_ACCOUNTING_GROUNDING, b: process.env.AGENT_BUSINESS_GROUNDING };
  delete process.env.AGENT_ACCOUNTING_GROUNDING;
  delete process.env.AGENT_BUSINESS_GROUNDING;
  try {
    assert.equal(AGENT_MODULES["accounting-reconciliation"].definition.grounding?.(), "enforce");
    assert.equal(AGENT_MODULES["business-analyst"].definition.grounding?.(), "enforce");
  } finally {
    if (saved.a !== undefined) process.env.AGENT_ACCOUNTING_GROUNDING = saved.a;
    if (saved.b !== undefined) process.env.AGENT_BUSINESS_GROUNDING = saved.b;
  }
});
