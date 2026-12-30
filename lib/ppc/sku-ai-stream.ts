import type OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsBase,
  ChatCompletionMessageFunctionToolCall,
} from "openai/resources/chat/completions";
import type { CompletionUsage } from "openai/resources/completions";

/** Gọi model và đọc stream cho AI cố vấn SKU: ngắt khi nghẽn, không nhận câu trả lời bị cắt. */

// Bình thường model ra chữ sau 3–16s; im quá 25s coi như nghẽn.
export const MODEL_TIMEOUT_MS = 25_000;

export interface StreamResult {
  content: string;
  toolCalls: ChatCompletionMessageFunctionToolCall[];
  usage: CompletionUsage | null;
}

/** Chờ tối đa ms rồi báo lỗi; việc bên trong không bị hủy. */
export async function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  work.catch(() => {});
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), Math.max(0, ms)); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gọi model dạng stream: chữ được đẩy ra ngay qua onText, tool call được ghép lại từ các mảnh.
 */
export async function streamCompletion(
  client: OpenAI,
  params: Pick<ChatCompletionCreateParamsBase, "model" | "messages" | "tools" | "tool_choice">,
  signal: AbortSignal | undefined,
  onText: (text: string) => void,
  totalMs: number,
): Promise<StreamResult> {
  // timeout của SDK chỉ tính tới lúc server bắt đầu trả lời, nên tự ngắt khi stream im giữa chừng.
  // Cổng có thể gửi mẩu rỗng để giữ kết nối: chỉ chữ, suy nghĩ hoặc tool call mới tính là có tiến triển.
  const stop = new AbortController();
  let onStop: (error: Error) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { onStop = reject; });
  stopped.catch(() => {});
  const giveUp = (seconds: number) => {
    onStop(new Error(`Model không trả lời xong sau ${seconds} giây.`));
    stop.abort();
  };
  let idleTimer = setTimeout(() => giveUp(MODEL_TIMEOUT_MS / 1000), MODEL_TIMEOUT_MS);
  const totalTimer = setTimeout(() => giveUp(totalMs / 1000), totalMs);
  const read = async () => {
    const stream = await client.chat.completions.create(
      { ...params, stream: true, stream_options: { include_usage: true } },
      { signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal },
    );
    return readStream(stream, (text) => { if (!stop.signal.aborted) onText(text); }, () => {
      clearTimeout(idleTimer);
      if (!stop.signal.aborted) idleTimer = setTimeout(() => giveUp(MODEL_TIMEOUT_MS / 1000), MODEL_TIMEOUT_MS);
    });
  };
  try {
    return await Promise.race([read(), stopped]);
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

export async function readStream(
  stream: AsyncIterable<ChatCompletionChunk>,
  onText: (text: string) => void,
  onProgress: () => void,
): Promise<StreamResult> {
  let content = "";
  const calls: Array<{ id: string; name: string; arguments: string }> = [];
  let finish: string | null = null;
  let usage: CompletionUsage | null = null;
  for await (const chunk of stream) {
    if (chunk.usage) usage = chunk.usage;
    finish = chunk.choices[0]?.finish_reason || finish;
    const delta = chunk.choices[0]?.delta;
    if (!delta) continue;
    if (delta.content || delta.tool_calls?.length || (delta as { reasoning_content?: string }).reasoning_content) onProgress();
    if (delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      const call = (calls[part.index] ||= { id: "", name: "", arguments: "" });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name += part.function.name;
      if (part.function?.arguments) call.arguments += part.function.arguments;
    }
  }
  const toolCalls = calls.filter(Boolean);
  // Mất kết nối hoặc hết hạn mức chữ thì stream vẫn đóng êm: thiếu dấu kết thúc là câu trả lời bị cắt, phải gọi lại.
  if (finish !== "stop" && finish !== "tool_calls") throw new Error(`Câu trả lời của model bị cắt giữa chừng (${finish ?? "mất kết nối"}).`);
  if (!content.trim() && !toolCalls.length) throw new Error("Model trả về câu trống.");
  return {
    content,
    usage,
    toolCalls: toolCalls.map((call) => ({
      id: call.id,
      type: "function" as const,
      function: { name: call.name, arguments: call.arguments },
    })),
  };
}
