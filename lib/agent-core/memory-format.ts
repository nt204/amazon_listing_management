// Hàm thuần xử lý scope key và định dạng khối bộ nhớ dài hạn cho agent-core (không I/O, test được trực tiếp).

import type { AgentActor } from "@/lib/agent-core/types";

const MAX_MEMORY_BLOCK_CHARS = 3_000;
const MEMORY_OPEN = "[GHI NHỚ DÀI HẠN — quy ước & lỗi đã rút kinh nghiệm]";
const MEMORY_CLOSE = "[/GHI NHỚ DÀI HẠN]";

/**
 * Rút các khóa phạm vi từ người hỏi và bối cảnh màn hình để lọc bộ nhớ liên quan.
 * Ví dụ: user:<id>, screen:ppc-negative, store:MALFIRST.
 */
export function extractMemoryScopeKeys(actor: Pick<AgentActor, "userId">, context?: unknown): string[] {
  const keys = new Set<string>();
  if (actor.userId) keys.add(`user:${actor.userId}`);
  if (context && typeof context === "object" && !Array.isArray(context)) {
    const record = context as Record<string, unknown>;
    const mappings: Array<[string, string]> = [
      ["screen", "screen"],
      ["storeName", "store"],
      ["store", "store"],
      ["channel", "channel"],
      ["team", "team"],
    ];
    for (const [field, prefix] of mappings) {
      const val = record[field];
      if (typeof val === "string" && val.trim()) {
        keys.add(`${prefix}:${val.trim()}`);
      }
    }
  }
  return [...keys];
}

/** Ghép danh sách ghi nhớ thành 1 khối đưa vào cuối system prompt; rỗng thì trả null. */
export function formatMemoryBlock(memories: readonly string[], maxChars = MAX_MEMORY_BLOCK_CHARS): string | null {
  const cleaned = memories.map((m) => m.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!cleaned.length) return null;

  const lines: string[] = [MEMORY_OPEN];
  let total = MEMORY_OPEN.length + MEMORY_CLOSE.length + 2;

  for (const item of cleaned) {
    const line = `- ${item}`;
    if (total + line.length + 1 > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }

  if (lines.length === 1) return null;
  lines.push(MEMORY_CLOSE);
  return lines.join("\n");
}
