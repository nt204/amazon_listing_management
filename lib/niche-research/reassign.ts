// Đưa ASIN lạc đề về đúng ngách: ASIN bị đánh dấu offTopic ở lượt "singer ornament" (vd máy khâu) được AI chọn
// ngách đúng nhất trong danh sách ngách đang có ("sewing ornament"), rồi chép sang lượt mới nhất của ngách đó.
// Nhãn ngách AI gán lúc phân loại trùng đúng một ngách thì dùng luôn, không hỏi AI. Không có ngách hợp → null.
import type { ModelClient } from "../agent-core/model-gateway";
import { runWithConcurrency } from "../run-with-concurrency";
import { recordAiUsage } from "./ai-usage";
import { createClient } from "./classify";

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

function systemPrompt(themes: string[], productType: string) {
  const what = productType === "ornament" ? "Christmas ornament" : productType;
  return `You sort Amazon ${what} listings into a seller's existing niche list.
NICHES (the only allowed answers):
${themes.join(" | ")}

For each product pick the ONE niche whose theme is the MAIN subject of the product's design, or null.
- Pick a niche only when a buyer searching "<niche> ${productType}" would clearly want this product: the same subject, a synonym
  or plural ("black cat" → "cats", "book lover" → "reading", "rockhound" → "rock collecting"), or a clear specific case of it
  ("largemouth bass" → "fishing", "karate" → "karate", "bernese mountain dog" → "dogs").
- CANDIDATES lists niches sharing a word with the product's label; prefer one of them when it fits.
- Answer null for products whose design is an occasion, relationship or generic decoration rather than a niche subject:
  custom/family photo, thank you, friendship, coworker, family, baby's first christmas, wedding/married, santa, snowman,
  gingerbread, generic christmas balls, funny/adult humor — unless the list has that exact niche.
- Do not stretch by loose association: an excavator is not "building", a retirement plane is not "flying", a dumpster fire is
  not "dumpster diving", a custom photo ornament is not "photography".
- But do map a clear subject to its niche even if the word differs: "kayak" → "kayaking", "cannabis" → "weed", "lao tzu" →
  "taoism", "world series" → "baseball", "lgbtq" → "gay", "nativity" → "christianity", "dog lover" → "dogs".
- Never answer the product's FROM niche.
Answer ONLY a JSON array: [{"key":"...","niche":"cats" or null}]`;
}

/** Hai tên ngách là một (bỏ chữ hoa, dấu câu, "s" số nhiều; viết liền ~ tách rời: "glowstick" ~ "glow sticks"). */
function sameTheme(a: string | null | undefined, b: string | null | undefined): boolean {
  const words = (v: string) => v.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  const x = words(a ?? "").join(" "), y = words(b ?? "").join(" ");
  return !!x && !!y && (x === y || x.replace(/ /g, "") === y.replace(/ /g, ""));
}

/** Ngách có chung từ (bỏ số nhiều) với nhãn ngách của ASIN — gợi ý cho AI ("black cat" → "cats"). */
function candidatesFor(label: string | null | undefined, themes: string[]): string[] {
  const stem = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(ies)$/, "y").replace(/(?<=..)s$/, "");
  const stop = new Set(["and", "the", "for", "of", "a", "in", "to", "lover", "lovers", "gift", "gifts", "christmas", "funny"]);
  const words = new Set((label ?? "").split(/\s+/).filter((w) => w && !stop.has(w.toLowerCase())).map(stem).filter((w) => w.length > 2));
  if (!words.size) return [];
  // Khớp cả đầu từ ("kayak" ~ "kayaking", "rock" ~ "rockhound")
  const hit = (w: string) => [...words].some((x) => x === w || (Math.min(x.length, w.length) >= 4 && (x.startsWith(w) || w.startsWith(x))));
  return themes.filter((t) => t.split(/\s+/).some((w) => hit(stem(w)))).slice(0, 8);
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
  options: {
    client?: ModelClient;
    onProgress?: (message: string) => void;
    /** Loại phôi của các ngách đích (chữ tìm kiếm: "ornament", "mug", "gifts"…). Mặc định ornament. */
    productType?: string;
  } = {},
): Promise<Map<string, string | null>> {
  const log = options.onProgress ?? (() => {});
  const result = new Map<string, string | null>();
  themes = themes.filter((t) => !GENERIC_THEMES.has(t.toLowerCase()));
  const allowed = new Map(themes.map((t) => [t.toLowerCase(), t]));

  // Nhãn ngách trùng đúng một chủ đề có sẵn → dùng luôn
  const rest: ReassignItem[] = [];
  for (const item of items) {
    const direct = themes.find((t) => t.toLowerCase() !== item.fromTheme.toLowerCase() && sameTheme(item.niche, t));
    if (direct) result.set(item.key, direct);
    else rest.push(item);
  }
  if (!rest.length) return result;

  const client = options.client ?? createClient(log);
  const prompt = systemPrompt(themes, options.productType || "ornament");
  const batches: ReassignItem[][] = [];
  for (let i = 0; i < rest.length; i += BATCH_SIZE) batches.push(rest.slice(i, i + BATCH_SIZE));
  let done = 0;

  await runWithConcurrency(batches, CONCURRENCY, async (batch) => {
    const content =
      "PRODUCTS (key | FROM niche | AI niche label | candidate niches | title):\n" +
      batch
        .map((p) => {
          const cands = candidatesFor(p.niche, themes).filter((t) => t.toLowerCase() !== p.fromTheme.toLowerCase());
          return `${p.key} | FROM: ${p.fromTheme} | LABEL: ${p.niche || "?"} | CANDIDATES: ${cands.join(", ") || "-"} | ${p.title}`;
        })
        .join("\n");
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
