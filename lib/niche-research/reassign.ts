// Đưa ASIN lạc đề về đúng ngách: ASIN bị đánh dấu offTopic ở lượt "singer ornament" (vd máy khâu) được AI chọn
// ngách đúng nhất trong danh sách ngách đang có ("sewing ornament"), rồi chép sang lượt mới nhất của ngách đó.
// Nhãn ngách AI gán lúc phân loại trùng đúng một ngách thì dùng luôn, không hỏi AI. Không có ngách hợp → null.
import type { ModelClient } from "../agent-core/model-gateway";
import { runWithConcurrency } from "../run-with-concurrency";
import { recordAiUsage } from "./ai-usage";
import { createClient } from "./classify";
import { nicheMatchesTheme } from "./relevance";

const BATCH_SIZE = 40;

/** Ngách quá rộng (gom mọi ornament) — không dùng làm ngách đích, nếu không mọi ASIN chung chung đều dồn vào đó. */
export const GENERIC_THEMES = new Set(["christmas", "winter"]);
const CONCURRENCY = 4;

export interface ReassignItem {
  /** Khoá riêng của dòng (vd "<run>|<asin>"), trả lại nguyên trong kết quả. */
  key: string;
  title: string;
  niche?: string | null;
  /** Chủ đề của lượt đang chứa ASIN (không được chọn lại chính nó). */
  fromTheme: string;
}

function systemPrompt(themes: string[]) {
  return `You sort Amazon Christmas ornament listings into a seller's existing niche list.
NICHES (the only allowed answers):
${themes.join(" | ")}

For each product pick the ONE niche from the list whose theme the product's design is clearly about (same subject, a synonym,
or the obvious parent subject: "sewing machine" → "sewing", "largemouth bass" → "fishing" if "fishing" exists).
Use null when no niche in the list clearly fits — do not force a loose match. Never answer the product's FROM niche.
Answer ONLY a JSON array: [{"key":"...","niche":"sewing" or null}]`;
}

function parseArray(content: string): unknown[] {
  const start = content.indexOf("[");
  const end = content.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(content.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Trả key → chủ đề ngách đích (một phần tử của `themes`) hoặc null. Key AI không trả lời thì không có trong map. */
export async function reassignToNiches(
  themes: string[],
  items: ReassignItem[],
  options: { client?: ModelClient; onProgress?: (message: string) => void } = {},
): Promise<Map<string, string | null>> {
  const log = options.onProgress ?? (() => {});
  const result = new Map<string, string | null>();
  themes = themes.filter((t) => !GENERIC_THEMES.has(t.toLowerCase()));
  const allowed = new Map(themes.map((t) => [t.toLowerCase(), t]));

  // Nhãn ngách trùng đúng một chủ đề có sẵn → dùng luôn
  const rest: ReassignItem[] = [];
  for (const item of items) {
    const direct = themes.find((t) => t.toLowerCase() !== item.fromTheme.toLowerCase() && nicheMatchesTheme(item.niche, t, "") && nicheMatchesTheme(t, item.niche ?? "", ""));
    if (direct) result.set(item.key, direct);
    else rest.push(item);
  }
  if (!rest.length) return result;

  const client = options.client ?? createClient(log);
  const prompt = systemPrompt(themes);
  const batches: ReassignItem[][] = [];
  for (let i = 0; i < rest.length; i += BATCH_SIZE) batches.push(rest.slice(i, i + BATCH_SIZE));
  let done = 0;

  await runWithConcurrency(batches, CONCURRENCY, async (batch) => {
    const content =
      "PRODUCTS (key | FROM niche | AI niche label | title):\n" +
      batch.map((p) => `${p.key} | FROM: ${p.fromTheme} | LABEL: ${p.niche || "?"} | ${p.title}`).join("\n");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await client.complete({
          messages: [
            { role: "system", content: prompt },
            { role: "user", content },
          ],
          temperature: 0,
        });
        recordAiUsage(response.model, response.promptTokens, response.completionTokens);
        for (const raw of parseArray(response.content)) {
          const item = raw as Record<string, unknown>;
          const key = String(item.key ?? "");
          const source = batch.find((p) => p.key === key);
          if (!source) continue;
          const picked = item.niche == null ? null : allowed.get(String(item.niche).toLowerCase().trim()) ?? null;
          result.set(key, picked && picked.toLowerCase() !== source.fromTheme.toLowerCase() ? picked : null);
        }
        if (batch.every((p) => result.has(p.key))) break;
      } catch (error) {
        log(`Chọn ngách đúng lỗi: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    done += batch.length;
    log(`Chọn ngách đúng: ${done}/${rest.length}`);
  });
  return result;
}
