// Kiểm tra ASIN có đúng chủ đề keyword của lượt không. Amazon search theo từ, nên keyword nhiều nghĩa hoặc có stop-word
// trả về sản phẩm lạc đề: "singer ornament" ra máy khâu Singer, "it ornament" bỏ chữ "it" nên ra ornament chung chung.
// Phân loại từng ASIN (classify.ts) vẫn đúng; thiếu là bước hỏi "ASIN này có thuộc ngách mà keyword nhắm tới không".
// Chỉ đọc tiêu đề + ngách AI đã gán (rẻ, cùng model phân loại). AI lỗi → coi là đúng chủ đề (không loại oan).
import type { ModelClient } from "../agent-core/model-gateway";
import { runWithConcurrency } from "../run-with-concurrency";
import { recordAiUsage } from "./ai-usage";
import { titleKey } from "./classification-cache";
import { createClient } from "./classify";
import type { NicheResearchRow } from "./types";

const BATCH_SIZE = 40;
const CONCURRENCY = 3;

/**
 * Kết quả kiểm tra chủ đề đã có (lượt quét trước của cùng keyword): ASIN → lạc đề hay không + tiêu đề lúc đó.
 * Quét lại không hỏi AI lần nữa cho ASIN đã có, trừ khi tiêu đề đổi (người bán có thể đổi hẳn sản phẩm).
 */
export type KnownRelevance = Record<string, { offTopic: boolean; title: string }>;

/** Gán kết quả cũ cho dòng còn khớp tiêu đề (sửa thẳng row.offTopic); trả về các dòng còn phải hỏi AI. */
export function applyKnownRelevance(rows: NicheResearchRow[], known: KnownRelevance | undefined): NicheResearchRow[] {
  if (!known) return rows;
  return rows.filter((row) => {
    const prev = known[row.hit.asin];
    const key = titleKey(row.metrics?.title || row.hit.title);
    if (prev && typeof prev.offTopic === "boolean" && key && titleKey(prev.title) === key) {
      row.offTopic = prev.offTopic;
      return false;
    }
    return true;
  });
}

export interface RelevanceItem {
  asin: string;
  title: string;
  niche?: string | null;
}

function systemPrompt(seedKeyword: string) {
  return `A seller searched Amazon for "${seedKeyword}" to research a niche: they want products whose design theme is the
subject/theme named by the keyword (the keyword is "<theme> <product type>").
For each product decide "relevant": true when the product's design theme matches what the seller meant by the keyword.
Return false ONLY when it clearly does not, for example:
- the search matched another meaning of the word (keyword "singer" → Singer sewing machines are false, a singer/microphone/
  pop star/music design is true; keyword "it" meaning the IT/tech profession → a teacher, wedding or dog design is false);
- Amazon dropped a stop-word and returned generic results unrelated to the theme;
- the product is a different theme that only shares a brand name, a word or a general category.
A related or adjacent theme (microphone, music note, choir for "singer") stays true. Judge by the title and the NICHE label.
Answer ONLY a JSON array: [{"asin":"...","relevant":true}]`;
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

/**
 * Luật cứng chặn AI loại oan: nhãn ngách AI đã gán cho ASIN chứa trọn các từ chủ đề của keyword
 * ("teacher" trong "teacher ornament", "it guy" cho "it ornament") thì chắc chắn đúng chủ đề.
 */
export function nicheMatchesTheme(niche: string | null | undefined, seedKeyword: string, productType = "ornament"): boolean {
  // Bỏ chữ hoa, dấu câu và "s" số nhiều ("glow sticks" ~ "glowstick": so thêm dạng viết liền)
  const words = (v: string) => v.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  const type = new Set(words(productType));
  const theme = words(seedKeyword).filter((w) => !type.has(w));
  const have = words(niche ?? "");
  if (!theme.length || !have.length) return false;
  for (let i = 0; i + theme.length <= have.length; i++) {
    if (theme.every((w, k) => have[i + k] === w)) return true;
  }
  // Viết liền / tách rời: "glowstick" ~ "glow sticks"
  return have.join("") === theme.join("");
}

/** Trả asin → true/false. ASIN AI không trả lời (lỗi, thiếu) không có trong map = chưa kết luận. */
export async function judgeRelevance(
  seedKeyword: string,
  items: RelevanceItem[],
  options: { client?: ModelClient; onProgress?: (message: string) => void } = {},
): Promise<Map<string, boolean>> {
  const log = options.onProgress ?? (() => {});
  const client = options.client ?? createClient(log);
  const prompt = systemPrompt(seedKeyword);
  const result = new Map<string, boolean>();
  const batches: RelevanceItem[][] = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) batches.push(items.slice(i, i + BATCH_SIZE));

  await runWithConcurrency(batches, CONCURRENCY, async (batch) => {
    const content = "PRODUCTS:\n" + batch.map((p) => `${p.asin} | NICHE: ${p.niche || "?"} | ${p.title}`).join("\n");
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
          const asin = String(item.asin ?? "").toUpperCase();
          const source = batch.find((p) => p.asin === asin);
          if (typeof item.relevant === "boolean" && source) {
            result.set(asin, item.relevant || nicheMatchesTheme(source.niche, seedKeyword));
          }
        }
        if (batch.every((p) => result.has(p.asin))) return;
      } catch (error) {
        log(`Kiểm tra chủ đề lỗi: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });
  return result;
}

/** Một lượt tới mức này ASIN lạc đề thì gắn cờ "keyword không khớp" (UI cảnh báo). */
export const OFF_TOPIC_WARN_PCT = 40;
