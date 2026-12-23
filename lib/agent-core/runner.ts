// Vòng lặp agent dùng chung: gọi model → chạy tool (kiểm tra schema + quyền) → đưa kết quả lại cho model
// cho tới khi model trả lời. Không đụng DB / HTTP: lưu nhật ký và stream do lớp gọi (API route) lo.

import { z } from "zod";
import { checkGrounding, redactUngrounded } from "@/lib/agent-core/grounding";
import { checkPeriods, describePeriods, type ToolCallData } from "@/lib/agent-core/period-check";
import { formatMemoryBlock } from "@/lib/agent-core/memory-format";
import type { ModelClient, ModelContentPart, ModelMessage, ModelToolCall, ModelToolSpec } from "@/lib/agent-core/model-gateway";
import type {
  AgentContext,
  AgentDefinition,
  AgentRunResult,
  AgentStepLog,
  AgentRunChecks,
  AgentTool,
  AgentUsage,
  ChatTurn,
} from "@/lib/agent-core/types";

const DEFAULT_MAX_STEPS = 8;
const DEFAULT_MAX_TOOL_RESULT_CHARS = 14_000;

/** Schema zod → JSON Schema cho tham số tool (bỏ khóa $schema mà một số nhà cung cấp từ chối). */
export function toolSpec(tool: AgentTool<unknown>): ModelToolSpec {
  if (tool.parameters) {
    return { type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } };
  }
  const parameters = { ...(z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>) };
  delete parameters.$schema;
  return { type: "function", function: { name: tool.name, description: tool.description, parameters } };
}

export function truncateToolResult(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: `${text.slice(0, maxChars)}\n…[ĐÃ CẮT ${text.length - maxChars} ký tự: kết quả quá dài, hãy gọi lại tool với phạm vi hẹp hơn / top nhỏ hơn]`,
    truncated: true,
  };
}

const COMPACT_OLD_TOOL_CHARS = 1_200;
const KEEP_FULL_TOOL_TURNS = 2;

/**
 * Thu gọn kết quả tool ở các bước cũ (chỉ giữ nguyên `KEEP_FULL_TOOL_TURNS` lượt gọi tool gần nhất)
 * để tránh phình context khi agent chạy nhiều bước liên tiếp.
 */
export function compactMessagesForNextStep(messages: ModelMessage[]): ModelMessage[] {
  const assistantToolIndices: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "assistant" && m.tool_calls?.length) assistantToolIndices.push(i);
  }
  if (assistantToolIndices.length <= KEEP_FULL_TOOL_TURNS) return messages;

  const cutoff = assistantToolIndices[assistantToolIndices.length - KEEP_FULL_TOOL_TURNS];
  return messages.map((m, idx) => {
    if (idx >= cutoff || m.role !== "tool" || m.content.length <= COMPACT_OLD_TOOL_CHARS) return m;
    return {
      ...m,
      content: `${m.content.slice(0, COMPACT_OLD_TOOL_CHARS)}\n…[ĐÃ RÚT GỌN ${m.content.length - COMPACT_OLD_TOOL_CHARS} ký tự từ bước trước; cần chi tiết thì gọi lại tool]`,
    };
  });
}

async function runToolCall<Scope>(
  agent: AgentDefinition<Scope>,
  tools: AgentTool<Scope>[],
  call: ModelToolCall,
  ctx: AgentContext<Scope>,
): Promise<{ content: string; log: AgentStepLog; output?: unknown }> {
  const started = Date.now();
  const maxChars = agent.maxToolResultChars ?? DEFAULT_MAX_TOOL_RESULT_CHARS;
  const tool = tools.find((t) => t.name === call.function.name);
  const fail = (error: string, input: unknown = call.function.arguments) => ({
    content: JSON.stringify({ error }),
    log: { tool: call.function.name, input, ok: false, ms: Date.now() - started, outputChars: 0, error },
  });

  if (!tool) return fail(`Không có tool "${call.function.name}".`);
  // Chặn ở runner, không tin vào prompt: agent chỉ được dùng tool trong mức quyền đã khai báo.
  if (!agent.allowedPermissions.includes(tool.permission)) {
    return fail(`Agent không được phép dùng tool mức quyền "${tool.permission}".`);
  }

  let rawArgs: unknown;
  try {
    rawArgs = call.function.arguments ? JSON.parse(call.function.arguments) : {};
  } catch {
    return fail("Tham số tool không phải JSON hợp lệ.");
  }
  const parsed = tool.input.safeParse(rawArgs);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(gốc)"}: ${i.message}`).join("; ");
    return fail(`Tham số không hợp lệ — ${issues}`, rawArgs);
  }

  try {
    ctx.emit({ type: "tool", name: tool.name, label: tool.label });
    const output = await tool.run(parsed.data, ctx);
    const { text, truncated } = truncateToolResult(JSON.stringify(output ?? null), maxChars);
    return {
      content: text,
      output,
      log: { tool: tool.name, input: parsed.data, ok: true, ms: Date.now() - started, outputChars: text.length, truncated },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Lỗi chạy tool.";
    return fail(message, parsed.data);
  }
}

export async function runAgent<Scope>(options: {
  agent: AgentDefinition<Scope>;
  ctx: AgentContext<Scope>;
  client: ModelClient;
  history: ChatTurn[];
  message: string;
  images?: string[];
  /** Các quy ước / kinh nghiệm dài hạn nạp vào cuối system prompt. */
  memories?: string[];
  /** Gọi sau mỗi lần model trả lời: lớp gọi giữ lại token đã dùng kể cả khi lượt chạy lỗi giữa chừng. */
  onUsage?: (usage: AgentUsage) => void;
}): Promise<AgentRunResult> {
  const { agent, ctx, client } = options;
  const activeTools = agent.toolsFor ? agent.toolsFor(ctx) : agent.tools;
  const tools = activeTools.filter((t) => agent.allowedPermissions.includes(t.permission));
  const specs = tools.map((t) => toolSpec(t as AgentTool<unknown>));
  const readOnly = new Set(tools.filter((t) => t.permission === "read").map((t) => t.name));

  const userContent: string | ModelContentPart[] = options.images?.length
    ? [
        ...(options.message ? [{ type: "text" as const, text: options.message }] : []),
        ...options.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
      ]
    : options.message;

  const baseInstructions = await agent.instructions(ctx);
  const memoryBlock = options.memories?.length ? formatMemoryBlock(options.memories) : null;
  const systemContent = memoryBlock ? `${baseInstructions}\n\n${memoryBlock}` : baseInstructions;

  const messages: ModelMessage[] = [
    { role: "system", content: systemContent },
    ...options.history.map((turn) => ({ role: turn.role, content: turn.content }) as ModelMessage),
    { role: "user", content: userContent },
  ];

  const steps: AgentStepLog[] = [];
  const usage = { promptTokens: 0, completionTokens: 0, modelCalls: 0 };
  const maxSteps = agent.maxSteps ?? DEFAULT_MAX_STEPS;
  let model = "";
  let answer = "";
  let verifyRetries = 1;
  const groundingMode = agent.grounding?.() ?? null;
  // Nguồn số hợp lệ: câu người dùng vừa hỏi + tham số và kết quả tool của lượt này. Không tính lời dặn và lịch sử.
  const sources: unknown[] = [options.message];
  const toolCalls: ToolCallData[] = [];
  let checks: AgentRunChecks | undefined;
  let groundingRetried = false;

  for (let step = 0; step < maxSteps; step++) {
    if (ctx.signal?.aborted) throw new Error("Đã dừng.");
    const allowTools = step < maxSteps - 1;
    ctx.emit({ type: "status", text: step === 0 ? "Đang đọc câu hỏi…" : "Đang phân tích kết quả…" });
    const res = await client.complete({
      messages: compactMessagesForNextStep(messages),
      tools: allowTools ? specs : undefined,
      temperature: agent.temperature,
      signal: ctx.signal,
      onText: (text) => ctx.emit({ type: "delta", text }),
    });
    usage.modelCalls += 1;
    usage.promptTokens += res.promptTokens;
    usage.completionTokens += res.completionTokens;
    model = res.model;
    options.onUsage?.({ ...usage });

    if (!res.toolCalls.length) {
      answer = res.content.trim();
      const grounding = groundingMode ? checkGrounding(answer, sources) : null;
      const groundingNudge =
        groundingMode === "enforce" && grounding?.ungrounded.length
          ? `Các số sau KHÔNG có trong kết quả tool của lượt này: ${grounding.ungrounded.slice(0, 12).join(", ")}. Viết lại câu trả lời chỉ dùng số tool trả về (chép đúng, chỉ làm tròn); thiếu số thì gọi tool, không có thì nói thẳng là không có dữ liệu.`
          : null;
      const period = groundingMode ? checkPeriods(answer, toolCalls) : null;
      const periodNudge =
        groundingMode === "enforce" && period?.mismatched.length
          ? `Khoảng ngày "${period.mismatched.slice(0, 4).join('", "')}" trong câu trả lời KHÔNG khớp kỳ số liệu tool trả về (${describePeriods(period.actual)}). Nếu người dùng hỏi kỳ khác thì gọi lại tool với đúng ngày; nếu không thì ghi đúng kỳ tool trả về.`
          : null;
      const nudge = agent.verifyAnswer?.(answer, [...new Set(steps.map((s) => s.tool))], ctx) ?? ([groundingNudge, periodNudge].filter(Boolean).join("\n") || null);
      // Còn ít nhất 1 vòng có tool sau vòng này thì mới bắt làm lại (vòng cuối không gửi tool)
      if (nudge && verifyRetries > 0 && step + 1 < maxSteps - 1) {
        verifyRetries -= 1;
        if (groundingNudge && nudge.startsWith(groundingNudge)) groundingRetried = true;
        messages.push({ role: "assistant", content: answer });
        messages.push({ role: "user", content: `[KIỂM TRA TỰ ĐỘNG] ${nudge}\nNgười dùng chưa thấy bản vừa rồi: viết lại TOÀN BỘ câu trả lời từ đầu, đủ mọi mục, không chỉ phần sửa.` });
        answer = "";
        continue;
      }
      if (groundingMode && grounding) {
        const redacted = groundingMode === "enforce" && grounding.tokens.length > 0;
        if (redacted) answer = redactUngrounded(answer, grounding.tokens);
        checks = {
          grounding: { mode: groundingMode, checked: grounding.checked, ungrounded: grounding.ungrounded.slice(0, 30), retried: groundingRetried, redacted },
          ...(period?.mismatched.length ? { period: { mismatched: period.mismatched.slice(0, 10), actual: describePeriods(period.actual) } } : {}),
        };
        // Vẫn sai kỳ sau khi đã nhắc: không đoán số nào thuộc kỳ nào, báo thẳng kỳ thật cho người hỏi.
        if (groundingMode === "enforce" && period?.mismatched.length) {
          answer += `\n\n⚠️ Khoảng ngày trong câu trả lời có thể chưa đúng. Số liệu lấy được là của: ${describePeriods(period.actual)}.`;
        }
      }
      break;
    }
    messages.push({ role: "assistant", content: res.content || null, tool_calls: res.toolCalls });

    // Tool chỉ đọc chạy song song; có tool đổi trạng thái thì chạy tuần tự đúng thứ tự model gọi.
    const parallel = res.toolCalls.every((c) => readOnly.has(c.function.name));
    const results = parallel
      ? await Promise.all(res.toolCalls.map((c) => runToolCall(agent, activeTools, c, ctx)))
      : await res.toolCalls.reduce<Promise<Awaited<ReturnType<typeof runToolCall>>[]>>(
          async (acc, c) => [...(await acc), await runToolCall(agent, activeTools, c, ctx)],
          Promise.resolve([]),
        );
    res.toolCalls.forEach((call, i) => {
      steps.push(results[i].log);
      if (results[i].log.ok) {
        sources.push(results[i].log.input, results[i].output);
        toolCalls.push({ input: results[i].log.input, output: results[i].output });
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: results[i].content });
    });
  }

  return {
    answer: answer || "Xin lỗi, tôi chưa đưa ra được câu trả lời. Bạn thử hỏi cụ thể hơn (store, kỳ, chỉ số) nhé.",
    model,
    toolsUsed: [...new Set(steps.map((s) => s.tool))],
    steps,
    usage,
    checks,
  };
}
