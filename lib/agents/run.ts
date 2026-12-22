import "server-only";

import { randomUUID } from "node:crypto";
import type { RequestActor } from "@/lib/auth";
import { createModelClient, resolveModelConfig, type ModelClient } from "@/lib/agent-core/model-gateway";
import { checkDailyBudget } from "@/lib/agent-core/budget";
import { effectiveDailyLimits, getAgentSettings } from "@/lib/agents/settings";
import { runAgent } from "@/lib/agent-core/runner";
import { observeAgentRun } from "@/lib/agent-core/run-activity";
import { failAgentRun, finishAgentRun, loadSessionRows, startAgentRun } from "@/lib/agent-core/run-store";
import { buildHistoryTurns, stripHistoryMarkers, withHistoryNotes } from "@/lib/agent-core/history";
import { loadAgentMemories } from "@/lib/agent-core/memory";
import { extractMemoryScopeKeys } from "@/lib/agent-core/memory-format";
import { parseUploadedFileToText, type UploadedAgentFile } from "@/lib/agent-core/file-parser";
import type { AgentActor, AgentEvent, AgentUsage, ChatTurn } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";

/**
 * Chạy 1 lượt của 1 agent cho 1 người dùng: dựng phạm vi theo phân quyền, ghép bối cảnh màn hình,
 * nạp lịch sử hội thoại, gọi runner, ghi nhật ký agent_runs. Kênh nào (web, Lark, lịch chạy) cũng gọi hàm này.
 */
export async function executeAgentTurn(options: {
  agentModule: AgentModule<unknown, unknown>;
  actor: RequestActor;
  message: string;
  images?: string[];
  files?: UploadedAgentFile[];
  sessionId: string;
  context?: unknown;
  channel?: string;
  signal?: AbortSignal;
  emit: (event: AgentEvent) => void;
  /** Test / eval truyền model giả. */
  client?: ModelClient;
  /**
   * Lịch sử hội thoại do kênh gọi đưa vào (bot Lark: lịch sử chung của cuộc chat, gồm cả lượt các agent khác trả lời).
   * Bỏ trống = dựng từ agent_runs của chính agent này.
   */
  history?: ChatTurn[];
  /** Lượt do agent khác giao (lib/agents/delegate.ts): token tính vào trần của rootAgent. */
  parent?: { runId: string; rootAgent: string; depth: number };
}) {
  const { agentModule, actor } = options;
  // Lượt chấm điểm (eval) và lượt được agent khác giao (delegate.ts luôn bắt đối chiếu số) không theo phần admin chỉnh.
  const overrides = options.parent || options.channel === "eval"
    ? {}
    : (await getAgentSettings().catch(() => null))?.overrides[agentModule.definition.name] ?? {};
  const agent = overrides.numberCheck && agentModule.definition.grounding
    ? { ...agentModule.definition, grounding: () => overrides.numberCheck! }
    : agentModule.definition;
  const agentActor: AgentActor = { teamId: actor.teamId, userId: actor.userId, displayName: actor.displayName, role: actor.role };

  let context: unknown = undefined;
  const rawMessage = options.message.trim();
  const fileNames = options.files?.map((f) => f.name) ?? [];
  const attachmentLabel = [
    options.images?.length ? "[Ảnh đính kèm]" : "",
    fileNames.length ? `[File: ${fileNames.join(", ")}]` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const displayMessage = rawMessage || attachmentLabel;
  let message =
    rawMessage ||
    (fileNames.length
      ? "Hãy đọc và phân tích/đối chiếu các file đính kèm dưới đây."
      : options.images?.length
        ? "Hãy xem ảnh đính kèm và giải thích cho mình."
        : "");
  if (options.files?.length) {
    const parsedFiles = await Promise.all(options.files.map(parseUploadedFileToText));
    message = `${message}\n\n${parsedFiles.join("\n\n")}`;
  }
  if (options.context != null && agentModule.contextSchema) {
    context = agentModule.contextSchema.parse(options.context);
    const block = agentModule.formatContext?.(context);
    if (block) message = `${block}\n\n${message}`;
  }

  const runId = randomUUID();
  const started = Date.now();
  await startAgentRun({
    id: runId,
    agent: agent.name,
    sessionId: options.sessionId,
    actor: agentActor,
    channel: options.channel ?? "web",
    message,
    userMessage: displayMessage,
    context,
    parent: options.parent,
  });
  options.emit({ type: "run", runId, contextLabel: context != null ? agentModule.describeContext?.(context) ?? null : null });

  let usage: AgentUsage | null = null;
  try {
    // Lượt chấm điểm (eval) không tính vào hạn mức của người dùng.
    const budget =
      agentModule.dailyTokens && options.channel !== "eval" && !options.parent
        ? await checkDailyBudget(agent.name, agentActor, effectiveDailyLimits(agentModule, overrides)!)
        : null;
    const [scope, historyRows, memories] = await Promise.all([
      agentModule.createScope(actor, context ?? null),
      options.history ? Promise.resolve([]) : loadSessionRows(agent.name, options.sessionId, agentActor),
      loadAgentMemories({
        teamId: actor.teamId,
        agent: agent.name,
        scopeKeys: extractMemoryScopeKeys(agentActor, context),
      }).catch(() => []),
    ]);
    const history = options.history ? { turns: options.history, notes: null } : buildHistoryTurns(historyRows);
    const client =
      options.client ??
      createModelClient(
        resolveModelConfig(agent.envPrefix, {
          model: agent.defaultModel,
          fallbackModel: agent.defaultFallbackModel,
          envFallback: agent.modelEnvFallback,
        }),
      );
    const result = await runAgent({
      agent,
      client,
      history: history.turns,
      // Ghi chú "các lượt trước đã tra gì" chỉ gửi model, không lưu vào agent_runs.input
      message: withHistoryNotes(message, history.notes),
      images: options.images,
      memories: memories.map((m) => m.content),
      onUsage: (value) => {
        usage = value;
      },
      ctx: {
        actor: agentActor,
        scope,
        runId,
        agentName: agent.name,
        channel: options.channel ?? "web",
        depth: options.parent?.depth ?? 0,
        signal: options.signal,
        emit: observeAgentRun(runId, options.emit),
      },
    });
    result.answer = stripHistoryMarkers(result.answer);
    if (budget?.warning) result.answer += `\n\n_${budget.warning}_`;
    await finishAgentRun(runId, result, Date.now() - started);
    options.emit({
      type: "answer",
      runId,
      text: result.answer,
      toolsUsed: result.toolsUsed,
      model: result.model,
      followUps: agentModule.followUps?.(context ?? null, result.toolsUsed) ?? [],
    });
    return { runId, ...result };
  } catch (error) {
    const text = error instanceof Error ? error.message : "Lỗi chạy agent.";
    await failAgentRun(runId, text, Date.now() - started, usage).catch(() => undefined);
    options.emit({ type: "error", runId, error: text });
    throw error;
  }
}
