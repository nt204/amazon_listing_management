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

// Chấm theo NHÓM nhãn ngách (cả nhóm một kết luận) thay vì từng lô ASIN: trước đây mỗi lô 40 ASIN AI chấm riêng nên cùng
// một nhãn ngách trong cùng keyword lô này giữ lô kia loại (634 keyword bị lệch, 12/2026). Gom nhóm vừa nhất quán vừa rẻ ~4 lần.
const GROUPS_PER_CALL = 60;
const CONCURRENCY = 3;
const SAMPLE_TITLES = 3;

/**
 * Kết quả kiểm tra chủ đề đã có (lượt quét trước của cùng keyword): ASIN → lạc đề hay không + tiêu đề + nhãn ngách lúc đó.
 * Quét lại không hỏi AI lần nữa cho nhóm (nhãn ngách) đã có kết luận thống nhất; ASIN không có nhãn thì dùng lại theo từng
 * ASIN khi tiêu đề còn khớp (người bán có thể đổi hẳn sản phẩm).
 */
export type KnownRelevance = Record<
  string,
  {
    offTopic: boolean;
    title: string;
    niche?: string | null;
    /** Người dùng bấm X "Lạc đề" (niche_relevance_feedback) — luôn thắng AI, không cần tiêu đề khớp, không tính vào nhóm. */
    user?: boolean;
  }
>;

/** Ca người dùng đã sửa — đưa vào prompt làm ví dụ để AI chấm theo (relevance-feedback.ts). */
export interface RelevanceExample {
  keyword: string;
  title: string;
  niche?: string | null;
  relevant: boolean;
}

/** Khoá nhóm: nhãn ngách chữ thường, bỏ khoảng trắng thừa. Không có nhãn → null (chấm riêng từng ASIN). */
export function relevanceGroupKey(niche: string | null | undefined): string | null {
  const key = (niche ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return key || null;
}

/** Nhóm → lạc đề hay không, chỉ lấy nhóm mà mọi ASIN đã biết cùng một kết luận (nhóm bị chấm lệch thì hỏi AI lại). */
export function knownGroupVerdicts(known: KnownRelevance | undefined): Map<string, boolean> {
  const seen = new Map<string, Set<boolean>>();
  for (const entry of Object.values(known ?? {})) {
    if (entry.user) continue;
    const key = relevanceGroupKey(entry.niche);
    if (!key || typeof entry.offTopic !== "boolean") continue;
    if (!seen.has(key)) seen.set(key, new Set());
    seen.get(key)!.add(entry.offTopic);
  }
  const out = new Map<string, boolean>();
  for (const [key, values] of seen) if (values.size === 1) out.set(key, [...values][0]);
  return out;
}

/**
 * Gán kết quả cũ (sửa thẳng row.offTopic); trả về các dòng còn phải hỏi AI.
 * Dòng có nhãn ngách: dùng kết luận thống nhất của nhóm đó. Dòng không nhãn: dùng lại theo ASIN khi tiêu đề còn khớp.
 */
export function applyKnownRelevance(
  rows: NicheResearchRow[],
  known: KnownRelevance | undefined,
  seedKeyword = "",
): NicheResearchRow[] {
  if (!known) return rows;
  const groups = knownGroupVerdicts(known);
  // Dùng lại kết luận cũ nhưng vẫn loại tiêu đề chỉ có chủ đề ở vai người tặng (kết luận cũ chấm trước luật này)
  const reuse = (row: NicheResearchRow, offTopic: boolean) => {
    row.offTopic = offTopic || (!!seedKeyword && subjectOnlyGiver(row.metrics?.title || row.hit.title || "", seedKeyword));
    return false;
  };
  return rows.filter((row) => {
    const byUser = known[row.hit.asin];
    if (byUser?.user) {
      row.offTopic = byUser.offTopic;
      row.offTopicByUser = true;
      return false;
    }
    const key = relevanceGroupKey(row.classification?.niche);
    if (key) {
      const offTopic = groups.get(key);
      if (offTopic === undefined) return true;
      return reuse(row, offTopic);
    }
    const prev = known[row.hit.asin];
    const tKey = titleKey(row.metrics?.title || row.hit.title);
    if (prev && typeof prev.offTopic === "boolean" && tKey && titleKey(prev.title) === tKey) {
      return reuse(row, prev.offTopic);
    }
    return true;
  });
}

export interface RelevanceItem {
  asin: string;
  title: string;
  niche?: string | null;
  /** Doanh số tháng — để chọn tiêu đề mẫu tiêu biểu cho nhóm */
  sales?: number | null;
}

/**
 * Mặc định (từ 16/12/2026) là kiểu "nới": dính chủ đề một chút là giữ, chỉ loại khi rõ ràng khác chủ đề / khác nghĩa.
 * Kiểu chặt cũ (09/12/2026: "không rõ thì loại") loại oan nhiều — vd "mother ornament" gắn lạc đề cả nhóm "son" gồm
 * "Mother Son Christmas Ornament", nhóm "memorial" gồm "Loss of Mom" (51/181 ASIN lạc đề). Vẫn loại từ nhiều nghĩa
 * ("german" → German Shepherd, "singer" → máy khâu Singer).
 */
function systemPrompt(seedKeyword: string, lenient = true) {
  return `A seller searched Amazon for "${seedKeyword}" to research a niche: they want products whose design theme is the
subject/theme named by the keyword (the keyword is "<theme> <product type>").
The products found are grouped by their design theme (NICHE label) with a few sample titles. For EACH group decide
"relevant". Apply the same rule to every group so similar groups get the same answer.

First fix ONE meaning of the theme: the most common meaning for gift and home-decor products of that name (keyword
"turkey ornament" → the bird; "german" → Germany / German heritage, not German Shepherd dogs; "general" → the army rank;
"picker" → a person who picks, e.g. vintage pickers or cotton pickers, not guitar picks). Judge every group against that
one meaning only.

relevant = true when the group's design is about the keyword's subject:
- the same subject in any style, wording, pose or personalization;
- the subject together with other things (a golden retriever in a Santa hat, "golden retriever & cat");
- something that clearly stands for the subject: microphone, music notes or choir for "singer"; books or reading for
  "bookworm"; the country's flag, map or landmarks for a country;
- a broader theme whose sample titles still show the subject ("dog mom" ornaments that are golden retrievers);
- a subject so closely tied to the theme that its buyers clearly want it: the profession's main role or tools
  (paralegal → lawyer, cosmetologist → hair stylist, machinist → machining/engineering tools); a state's or country's
  famous landmarks and symbols (Wyoming → Yellowstone, Arizona → saguaro cactus); the main symbol of a holiday, faith or
  place (church → nativity); the same activity under another name or its main form (frisbee → disc golf, horse riding →
  horses and equestrian); the event the theme is about (US history → America's 250th anniversary).

relevant = false when the group is clearly about something else:
- another meaning of the word (keyword "singer" → Singer sewing machines; keyword "it" meaning the IT/tech profession →
  a teacher, wedding or dog design);
- generic results with no link to the subject (Amazon dropped a word of the keyword);
- a different specific subject of the same kind: another dog breed, another country or city, another sports team,
  another character, another holiday, another profession, another animal;
- it only shares a brand name, a word or a general category; a different phrase or idiom that contains one of the
  keyword's words is a different subject (keyword "dumpster diving" → "dumpster fire" is false; "left wing" politics →
  angel wings is false; "german" → German Shepherd is false);
- it only shares a material, tool, setting or audience with the subject but is about something else (keyword
  "glassblowing" → stained-glass hummingbirds is false; "physical education" → generic teacher-appreciation designs is
  false; "chili pepper" → chef hats is false).

${lenient
  ? `Be generous: a little link to the subject is enough. Answer true when ANY sample title shows the keyword's subject
as the one the product is for or about: the recipient, in memory of it ("loss of Mom"), or together with another subject
("Mother & Son", "Mom and Daughter"); also when the link is plausible or unclear. Answer false when the group is clearly
about another meaning of the word, has no link at all to the subject, or the subject is only the giver of a gift meant
for someone else (keyword "mom gifts" → "Daughter Gifts from Mom & Dad" is false).`
  : "Only answer true when the sample titles show a clear link to the keyword's subject; when the link is unclear, answer\nfalse."}
Answer ONLY a JSON array: [{"group":"G1","relevant":true}]`;
}

/** Ví dụ người dùng đã sửa: cùng keyword trước, rồi keyword khác — AI theo đúng kiểu người dùng hay loại. */
function examplesBlock(seedKeyword: string, examples: RelevanceExample[] | undefined): string {
  if (!examples?.length) return "";
  const line = (e: RelevanceExample) =>
    `- "${e.keyword}" | NICHE: ${e.niche ?? "?"} | ${e.title.replace(/\s+/g, " ").slice(0, 100)} → ${e.relevant ? "relevant" : "NOT relevant"}`;
  const same = examples.filter((e) => e.keyword === seedKeyword);
  const other = examples.filter((e) => e.keyword !== seedKeyword);
  return `

The seller corrected earlier answers by hand. Follow these decisions: a group like a "NOT relevant" example for this
keyword is not relevant; for other keywords, judge in the same spirit.
${same.length ? `For "${seedKeyword}":\n${same.map(line).join("\n")}\n` : ""}${other.length ? `Other keywords:\n${other.map(line).join("\n")}` : ""}`;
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

/** Từ chung chung được phép đi kèm chủ đề trong nhãn mà vẫn là đúng chủ đề ("it guy", "nurse life", "dog mom"). */
const GENERIC_LABEL_WORDS = new Set(
  (
    "lover lovers fan fans guy guys girl girls gal lady ladies man men woman women boy boys kid kids mom mama dad papa " +
    "grandma grandpa nana family life pride squad club team crew humor funny cute themed theme gift gifts present " +
    "christmas xmas holiday ornament ornaments day lovers' love appreciation retired retirement student students " +
    "personalized custom vintage retro puppy puppies kitten kittens baby and the of a"
  ).split(" "),
);

/**
 * Luật cứng chặn AI loại oan, chặt hơn nicheMatchesTheme: nhãn chứa trọn chủ đề VÀ phần thừa chỉ là từ chung chung.
 * "german shepherd" cho "german ornament" KHÔNG tính (shepherd là chủ đề khác); "it guy" cho "it ornament" có tính.
 */
export function labelIsTheme(label: string | null | undefined, seedKeyword: string, productType = "ornament"): boolean {
  if (!nicheMatchesTheme(label, seedKeyword, productType)) return false;
  const words = (v: string) => v.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  const theme = new Set(words(seedKeyword));
  const type = new Set(words(productType));
  // Viết liền / tách rời ("glow sticks" ~ "glowstick") là cùng chủ đề
  if (words(label ?? "").join("") === words(seedKeyword).filter((w) => !type.has(w)).join("")) return true;
  const extra = words(label ?? "").filter((w) => !theme.has(w));
  return extra.every((w) => GENERIC_LABEL_WORDS.has(w) || GENERIC_LABEL_WORDS.has(`${w}s`));
}

/** Chủ đề là người thân / vai trò — "from <chủ đề>" thì chủ đề là người tặng ("Greetings from Alaska" thì không). */
const GIVER_WORDS = new Set(
  (
    "mom mother mama mommy dad father papa daddy grandma grandmother grandpa grandfather nana granny son daughter " +
    "sister brother aunt auntie uncle wife husband teacher boss coach nurse friend bestie niece nephew grandson " +
    "granddaughter godmother godfather stepmom stepdad"
  ).split(" "),
);

const GIVER_SYNONYMS = [
  ["mom", "mother", "mama", "mommy", "mum"],
  ["dad", "father", "daddy", "papa"],
  ["grandma", "grandmother", "nana", "granny"],
  ["grandpa", "grandfather"],
];

/**
 * Tiêu đề chỉ nhắc chủ đề ở vai người TẶNG, quà dành cho người khác: "Daughter Gifts from Mom & Dad" với "mom gifts".
 * Luật cứng: loại dù cả nhóm nhãn được giữ (AI chỉ xem 3 tiêu đề mẫu / nhãn "mom" khớp chủ đề).
 */
export function subjectOnlyGiver(title: string, seedKeyword: string, productType = "ornament gift"): boolean {
  const words = (v: string) => v.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  const type = new Set(words(productType));
  const theme = words(seedKeyword).filter((w) => !type.has(w));
  if (!theme.length || !GIVER_WORDS.has(theme[theme.length - 1])) return false;
  const text = ` ${words(title).join(" ")} `;
  // "mother ornament" mà tiêu đề viết "Mom": cùng người
  const last = theme[theme.length - 1];
  const same = GIVER_SYNONYMS.find((g) => g.includes(last)) ?? [last];
  const head = theme.slice(0, -1).join(" ");
  const phrases = same.map((w) => ` ${head ? `${head} ` : ""}${w} `);
  if (!phrases.some((p) => text.includes(p))) return false;
  // Bỏ cụm "from [vài từ] <chủ đề>" ("from mom", "from mom and dad", "from your loving mom"); còn chủ đề ở chỗ khác thì là người nhận
  const alt = phrases.map((p) => p.trim()).join("|");
  const giver = new RegExp(`\\bfrom(?: [a-z0-9]+){0,3}? (?:${alt})\\b`, "g");
  const rest = ` ${text.replace(giver, " ").trim()} `;
  return rest.trim() !== text.trim() && !phrases.some((p) => rest.includes(p));
}

interface RelevanceGroup {
  label: string | null;
  members: RelevanceItem[];
}

/** Gom ASIN theo nhãn ngách; ASIN không có nhãn thành nhóm riêng một mình. */
export function groupRelevanceItems(items: RelevanceItem[]): RelevanceGroup[] {
  const byKey = new Map<string, RelevanceGroup>();
  const out: RelevanceGroup[] = [];
  for (const item of items) {
    const key = relevanceGroupKey(item.niche);
    if (!key) {
      out.push({ label: null, members: [item] });
      continue;
    }
    let group = byKey.get(key);
    if (!group) {
      group = { label: key, members: [] };
      byKey.set(key, group);
      out.push(group);
    }
    group.members.push(item);
  }
  return out;
}

function groupLine(group: RelevanceGroup, index: number) {
  const samples = [...group.members]
    .sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0))
    .slice(0, SAMPLE_TITLES)
    .map((m) => m.title.replace(/\s+/g, " ").slice(0, 100));
  return `G${index + 1} | NICHE: ${group.label ?? "?"} | ${group.members.length} products | e.g. ${samples.join(" ;; ")}`;
}

/**
 * Trả asin → true (đúng chủ đề) / false (lạc đề). Cả nhóm nhãn ngách nhận chung một kết luận.
 * Nhóm AI không trả lời (lỗi, thiếu) không có trong map = chưa kết luận.
 */
export async function judgeRelevance(
  seedKeyword: string,
  items: RelevanceItem[],
  options: {
    client?: ModelClient;
    onProgress?: (message: string) => void;
    lenient?: boolean;
    /** Ca người dùng đã bấm X "Lạc đề" — AI chấm theo các ví dụ này. */
    examples?: RelevanceExample[];
  } = {},
): Promise<Map<string, boolean>> {
  const log = options.onProgress ?? (() => {});
  const result = new Map<string, boolean>();
  if (!items.length) return result;
  const client = options.client ?? createClient(log);
  const prompt = systemPrompt(seedKeyword, options.lenient ?? true) + examplesBlock(seedKeyword, options.examples);
  const groups = groupRelevanceItems(items);
  const chunks: RelevanceGroup[][] = [];
  for (let i = 0; i < groups.length; i += GROUPS_PER_CALL) chunks.push(groups.slice(i, i + GROUPS_PER_CALL));

  await runWithConcurrency(chunks, CONCURRENCY, async (chunk) => {
    const done = new Set<number>();
    for (let attempt = 0; attempt < 2 && done.size < chunk.length; attempt++) {
      try {
        const response = await client.complete({
          messages: [
            { role: "system", content: prompt },
            { role: "user", content: "GROUPS:\n" + chunk.map(groupLine).join("\n") },
          ],
          temperature: 0,
        });
        recordAiUsage(response.model, response.promptTokens, response.completionTokens);
        for (const raw of parseArray(response.content)) {
          const item = raw as Record<string, unknown>;
          const index = Number(String(item.group ?? "").replace(/^G/i, "")) - 1;
          const group = chunk[index];
          if (typeof item.relevant !== "boolean" || !group || done.has(index)) continue;
          const relevant = item.relevant || labelIsTheme(group.label, seedKeyword, "ornament gift");
          for (const member of group.members) {
            result.set(member.asin, relevant && !subjectOnlyGiver(member.title, seedKeyword));
          }
          done.add(index);
        }
      } catch (error) {
        log(`Kiểm tra chủ đề lỗi: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });
  return result;
}

/** Một lượt tới mức này ASIN lạc đề thì gắn cờ "keyword không khớp" (UI cảnh báo). */
export const OFF_TOPIC_WARN_PCT = 40;
