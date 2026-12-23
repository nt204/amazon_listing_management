// Đếm token AI của một lượt nghiên cứu ngách (phân loại tiêu đề + xem ảnh) để biết tiền AI đã tiêu.
// Dùng AsyncLocalStorage: chỗ gọi model chỉ cần recordAiUsage(), không phải truyền bộ đếm qua từng hàm;
// server có thể chạy song song lượt của nhiều team mà số không lẫn nhau.
import { AsyncLocalStorage } from "node:async_hooks";

export type AiUsage = Record<string, { calls: number; promptTokens: number; completionTokens: number }>;

const current = new AsyncLocalStorage<AiUsage>();

// Máy quét: mỗi tiến trình con chỉ chạy 1 ngách → gom vào biến chung của tiến trình. Chỉ dựa AsyncLocalStorage thì
// lượt của máy quét không ghi được token nào (ai_usage NULL ở mọi lượt tới 03/12/2026).
let processUsage: AiUsage | null = null;

/** Chạy fn và gom mọi lần gọi model bên trong vào `usage`. */
export function trackAiUsage<T>(usage: AiUsage, fn: () => Promise<T>): Promise<T> {
  return current.run(usage, fn);
}

/** Tiến trình chỉ chạy một lượt (máy quét): mọi lần gọi model không nằm trong trackAiUsage cũng gom vào `usage`. */
export function setProcessAiUsage(usage: AiUsage | null) {
  processUsage = usage;
}

export function recordAiUsage(model: string, promptTokens: number, completionTokens: number) {
  const usage = current.getStore() ?? processUsage;
  if (!usage) return;
  const key = (model || "unknown").slice(0, 80);
  const entry = (usage[key] ??= { calls: 0, promptTokens: 0, completionTokens: 0 });
  entry.calls += 1;
  entry.promptTokens += Math.max(0, Math.round(promptTokens || 0));
  entry.completionTokens += Math.max(0, Math.round(completionTokens || 0));
}

/** Kiểm tra dữ liệu máy quét gửi lên (bỏ trường lạ, giới hạn số model). */
export function parseAiUsage(value: unknown): AiUsage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: AiUsage = {};
  for (const [model, raw] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
    out[model.slice(0, 80)] = { calls: n(r.calls), promptTokens: n(r.promptTokens), completionTokens: n(r.completionTokens) };
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Giá USD / 1 triệu token [input, output]. Mặc định theo bảng giá Gemini công bố (ước tính — CheapKeyAI có thể
 * rẻ hơn); đặt NICHE_RESEARCH_AI_PRICES='{"gemini-3.5-flash-lite":[0.1,0.4]}' để dùng giá thật.
 * Codex, Claude CLI, Antigravity CLI chạy bằng tài khoản đăng nhập trên máy quét → không tính tiền theo token.
 */
const DEFAULT_PRICES: Array<[RegExp, [number, number]]> = [
  [/codex/i, [0, 0]],
  [/claude-cli/i, [0, 0]],
  [/agy-cli/i, [0, 0]],
  [/flash-lite/i, [0.1, 0.4]],
  [/flash/i, [0.3, 2.5]],
  [/pro/i, [1.25, 10]],
];
const FALLBACK_PRICE: [number, number] = [0.1, 0.4];

function priceOverrides(): Record<string, [number, number]> {
  try {
    const raw = process.env.NICHE_RESEARCH_AI_PRICES?.trim();
    return raw ? (JSON.parse(raw) as Record<string, [number, number]>) : {};
  } catch {
    return {};
  }
}

export function aiUsageCostUsd(usage: AiUsage | null | undefined, overrides = priceOverrides()): number {
  if (!usage) return 0;
  let total = 0;
  for (const [model, u] of Object.entries(usage)) {
    const [input, output] =
      overrides[model] ?? DEFAULT_PRICES.find(([re]) => re.test(model))?.[1] ?? FALLBACK_PRICE;
    total += (u.promptTokens * input + u.completionTokens * output) / 1_000_000;
  }
  return total;
}
