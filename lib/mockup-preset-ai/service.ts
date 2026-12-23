import "server-only";

import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { checkDailyBudget, resolveDailyLimits } from "@/lib/agent-core/budget";
import { createModelClient, resolveModelConfig, type ModelClient, type ModelMessage } from "@/lib/agent-core/model-gateway";
import { failAgentRun, finishAgentRun, startAgentRun } from "@/lib/agent-core/run-store";
import type { AgentActor, AgentUsage } from "@/lib/agent-core/types";
import { listSharedMockupPresets } from "@/lib/db";
import {
  analysisPrompt,
  analysisSchema,
  applyFixes,
  checkPrompts,
  ideasOutputSchema,
  ideasPrompt,
  orderedPrompts,
  parseModelJson,
  promptsOutputSchema,
  reviewOutputSchema,
  reviewPrompt,
  writePrompt,
  type PresetAiAnalysis,
  type PresetAiIdea,
  type PresetAiProduct,
  type PresetAiPrompt,
} from "./core";

// Mỗi bước là một lượt trong agent_runs (agent = mockup-preset) để tính trần token ngày và xem lại khi có lỗi.
// Đổi model / trần: MOCKUP_PRESET_MODEL, MOCKUP_PRESET_DAILY_TOKENS_PER_USER, MOCKUP_PRESET_DAILY_TOKENS_TOTAL.

const AGENT = "mockup-preset";
const ENV_PREFIX = "MOCKUP_PRESET";

export interface PresetAiRequest {
  actor: AgentActor;
  /** Một mã cho cả phiên tạo phôi, để gom các bước lại khi xem nhật ký. */
  sessionId: string;
  product: PresetAiProduct;
  images: string[];
  signal?: AbortSignal;
  /** Test / chấm điểm truyền model khác. */
  client?: ModelClient;
}

type Ask = <T>(schema: z.ZodType<T>, prompt: string, validate?: (value: T) => T) => Promise<T>;

async function runStep<T>(request: PresetAiRequest, step: string, work: (ask: Ask) => Promise<T>): Promise<T> {
  await checkDailyBudget(AGENT, request.actor, resolveDailyLimits(ENV_PREFIX, { perUser: 400_000, total: 1_500_000 }));
  const runId = randomUUID();
  const started = Date.now();
  const title = `${step}: ${request.product.label}`;
  await startAgentRun({
    id: runId,
    agent: AGENT,
    sessionId: request.sessionId,
    actor: request.actor,
    channel: "web",
    message: `${title}\n${request.product.notes}`.trim(),
    userMessage: title,
    context: { step },
  });

  const usage: AgentUsage = { promptTokens: 0, completionTokens: 0, modelCalls: 0 };
  let model = "";
  const ask: Ask = async (schema, prompt, validate) => {
    const client = request.client ?? createModelClient(resolveModelConfig(ENV_PREFIX, { model: "claude-sonnet-4-6" }));
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          ...request.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
        ],
      },
    ];
    // Sai định dạng thì cho sửa đúng một lần, kèm lỗi cụ thể.
    for (let attempt = 0; ; attempt += 1) {
      const response = await client.complete({ messages, signal: request.signal });
      usage.promptTokens += response.promptTokens;
      usage.completionTokens += response.completionTokens;
      usage.modelCalls += 1;
      model = response.model;
      try {
        const value = schema.parse(parseModelJson(response.content));
        return validate ? validate(value) : value;
      } catch (error) {
        if (attempt >= 1) throw new Error("AI trả về kết quả không đúng định dạng. Bấm lại để thử lần nữa.", { cause: error });
        const detail = error instanceof Error ? error.message.slice(0, 800) : "";
        messages.push(
          { role: "assistant", content: response.content },
          { role: "user", content: `Kết quả chưa dùng được: ${detail}\nTrả lại toàn bộ JSON đã sửa, không lời dẫn.` },
        );
      }
    }
  };

  try {
    const result = await work(ask);
    await finishAgentRun(
      runId,
      { answer: JSON.stringify(result), model, toolsUsed: [], steps: [], usage },
      Date.now() - started,
    );
    return result;
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    await failAgentRun(runId, `${error instanceof Error ? error.message : error}${cause}`, Date.now() - started, usage).catch(() => undefined);
    throw error;
  }
}

const teamPresets = (request: PresetAiRequest) =>
  listSharedMockupPresets({ teamId: request.actor.teamId, actorId: request.actor.userId });

export async function analyzeBlank(request: PresetAiRequest): Promise<PresetAiAnalysis> {
  const labels = (await teamPresets(request)).map((preset) => preset.label);
  return runStep(request, "Soi phôi", (ask) => ask(analysisSchema, analysisPrompt(request.product, labels)));
}

export async function suggestIdeas(request: PresetAiRequest, analysis: PresetAiAnalysis) {
  const wanted = new Set(analysis.similar.map((label) => label.toLowerCase()));
  const similar = (await teamPresets(request)).filter((preset) => wanted.has(preset.label.toLowerCase())).slice(0, 2);
  return runStep(request, "Đề xuất ý tưởng", (ask) => ask(ideasOutputSchema, ideasPrompt(request.product, analysis, similar)));
}

export async function writePrompts(request: PresetAiRequest, analysis: PresetAiAnalysis, ideas: PresetAiIdea[]) {
  return runStep(request, "Viết prompt", async (ask) => {
    const { prompts } = await ask(promptsOutputSchema, writePrompt(request.product, analysis, ideas), (value) => ({
      prompts: orderedPrompts(value.prompts, ideas.length),
    }));
    return { prompts };
  });
}

export async function reviewPrompts(
  request: PresetAiRequest,
  analysis: PresetAiAnalysis,
  ideas: PresetAiIdea[],
  prompts: PresetAiPrompt[],
) {
  return runStep(request, "Soát lỗi", async (ask) => {
    const found = checkPrompts(prompts, analysis, request.product);
    const { fixes } = await ask(reviewOutputSchema, reviewPrompt(request.product, analysis, ideas, prompts, found));
    const final = applyFixes(prompts, fixes);
    return { prompts: final, fixed: fixes.map((fix) => fix.n), warnings: checkPrompts(final, analysis, request.product) };
  });
}
