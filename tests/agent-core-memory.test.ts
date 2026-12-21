import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import { extractMemoryScopeKeys, formatMemoryBlock } from "../lib/agent-core/memory-format";
import { runAgent } from "../lib/agent-core/runner";
import type { ModelClient, ModelRequest, ModelResponse } from "../lib/agent-core/model-gateway";
import type { AgentDefinition } from "../lib/agent-core/types";

test("extractMemoryScopeKeys: rút userId và các trường bối cảnh hợp lệ", () => {
  const keys = extractMemoryScopeKeys(
    { userId: "u-1" },
    { screen: "ppc-negative", storeName: "MALFIRST", extra: 123, empty: "   " },
  );
  assert.deepEqual(keys, ["user:u-1", "screen:ppc-negative", "store:MALFIRST"]);
});

test("formatMemoryBlock: trả null khi rỗng và giới hạn ký tự khi dài", () => {
  assert.equal(formatMemoryBlock([]), null);
  assert.equal(formatMemoryBlock(["   "]), null);

  const block = formatMemoryBlock(["Không nhắc tên bảng SQL", "Store A chỉ chạy FBM"]);
  assert.ok(block?.includes("[GHI NHỚ DÀI HẠN"));
  assert.ok(block?.includes("- Không nhắc tên bảng SQL"));
  assert.ok(block?.includes("- Store A chỉ chạy FBM"));

  const capped = formatMemoryBlock(["A".repeat(40), "B".repeat(200)], 130);
  assert.ok(capped?.includes("A".repeat(40)));
  assert.ok(!capped?.includes("B".repeat(200)));
});

test("runAgent: tự động chèn memories vào cuối system prompt", async () => {
  const requests: ModelRequest[] = [];
  const client: ModelClient = {
    async complete(req) {
      requests.push(req);
      return { content: "Đã rõ", toolCalls: [], model: "fake", promptTokens: 5, completionTokens: 2 } satisfies ModelResponse;
    },
  };
  const agent: AgentDefinition<Record<string, never>> = {
    name: "mem-test",
    title: "Mem Test",
    envPrefix: "AGENT_MEM_TEST",
    defaultModel: "fake",
    instructions: () => "Bạn là trợ lý.",
    tools: [
      {
        name: "noop",
        label: "Noop",
        description: "Noop",
        permission: "read",
        input: z.object({}),
        async run() {
          return null;
        },
      },
    ],
    allowedPermissions: ["read"],
  };

  await runAgent({
    agent,
    client,
    history: [],
    message: "Xin chào",
    memories: ["Luôn trả lời ngắn gọn"],
    ctx: {
      actor: { teamId: "t", userId: "u", displayName: "U", role: "admin" },
      scope: {},
      runId: "run-1",
      emit: () => undefined,
    },
  });

  const systemMsg = requests[0].messages[0];
  assert.equal(systemMsg.role, "system");
  assert.ok(typeof systemMsg.content === "string" && systemMsg.content.startsWith("Bạn là trợ lý."));
  assert.ok(typeof systemMsg.content === "string" && systemMsg.content.includes("- Luôn trả lời ngắn gọn"));
});
