// Kiểm tra ASIN có đúng chủ đề keyword của lượt không. Amazon search theo từ, nên keyword nhiều nghĩa hoặc có stop-word
// trả về sản phẩm lạc đề: "singer ornament" ra máy khâu Singer, "it ornament" bỏ chữ "it" nên ra ornament chung chung.
//
// Từ 16/12/2026: AI đọc TỪNG tiêu đề và chấm 3 mức theo bộ luật viết bằng lời (RELEVANCE_RULES) — không còn luật cứng
// trong code (khớp nhãn, "from <chủ đề>", danh sách từ đồng nghĩa): AI tự hiểu mom = mother = mommy, "Gift from Daughter
// to Mom" là quà cho mẹ. Trước đó AI chỉ xem nhãn ngách + 3 tiêu đề mẫu rồi gán chung cả nhóm, nên ASIN "Thank You
// Ornament … for Teachers" nằm trong nhóm "thank you" bị loại oan khỏi "teacher ornament".
// ASIN vẫn được gom theo nhãn ngách trong cùng một lần gọi (đọc liền nhau → chấm nhất quán), mỗi ASIN một kết luận.
// AI lỗi → không có kết luận (coi là đúng chủ đề, không loại oan).
import type { ModelClient } from "../agent-core/model-gateway";
import { runWithConcurrency } from "../run-with-concurrency";
import { recordAiUsage } from "./ai-usage";
import { titleKey } from "./classification-cache";
import { createClient } from "./classify";
import { rowTitle, type NicheResearchRow, type RelevanceLevel } from "./types";

export type { RelevanceLevel } from "./types";

/** Đổi bộ luật / cách chấm thì tăng số này: kết quả lượt trước khác phiên bản sẽ được AI chấm lại. */
export const RELEVANCE_VERSION = 4;

/** Tối đa từng này ASIN mỗi lần gọi AI (ngách ~70–300 ASIN → 1–2 lần gọi). */
const ITEMS_PER_CALL = 150;
const CONCURRENCY = 3;
const TITLE_CHARS = 160;
const LEVELS: RelevanceLevel[] = ["exact", "close", "off"];

/**
 * Kết quả kiểm tra chủ đề đã có (lượt quét trước của cùng keyword). Quét lại dùng lại theo từng ASIN khi tiêu đề còn
 * khớp và được chấm cùng phiên bản bộ luật; còn lại hỏi AI.
 */
export type KnownRelevance = Record<
  string,
  {
    offTopic: boolean;
    title: string;
    niche?: string | null;
    level?: RelevanceLevel;
    version?: number;
    /** Người dùng bấm X "Lạc đề" (niche_relevance_feedback) — luôn thắng AI, không cần tiêu đề khớp. */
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

export interface RelevanceItem {
  asin: string;
  title: string;
  niche?: string | null;
  /** Doanh số tháng — ASIN bán chạy đứng trước trong nhóm. */
  sales?: number | null;
}

/** Từ chỉ phôi / chất liệu trong keyword — không thuộc chủ đề. */
const PRODUCT_WORDS = new Set(
  "ceramic coffee tea mug mugs cup cups tumbler tumblers ornament ornaments gift gifts shirt shirts tshirt blanket blankets pillow sign sticker stickers christmas".split(" "),
);
const wordStems = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));

/** Tiêu đề có nhắc đủ các từ chủ đề của keyword ("otters ceramic mug" ↔ "Just A Girl Who Loves Otters"). */
export function titleNamesSubject(seedKeyword: string, title: string): boolean {
  const subject = wordStems(seedKeyword.toLowerCase().split(/\s+/).filter((w) => !PRODUCT_WORDS.has(w)).join(" "));
  if (!subject.length) return false;
  const words = new Set(wordStems(title));
  return subject.every((w) => words.has(w));
}

/** Ghi kết luận vào dòng: offTopic = mức "off". */
export function setRelevance(row: NicheResearchRow, level: RelevanceLevel) {
  row.relevance = level;
  row.relevanceVersion = RELEVANCE_VERSION;
  row.offTopic = level === "off";
}

/**
 * Gán kết quả đã có (sửa thẳng row); trả về các dòng còn phải hỏi AI.
 * Lần trước chấm "off" mà tiêu đề có nhắc chủ đề (cần `seedKeyword`) → hỏi lại, không để loại oan kéo dài mãi.
 * Người dùng bấm X → theo người dùng. ASIN đã chấm cùng phiên bản bộ luật, tiêu đề không đổi → dùng lại.
 */
export function applyKnownRelevance(rows: NicheResearchRow[], known: KnownRelevance | undefined, seedKeyword = ""): NicheResearchRow[] {
  if (!known) return rows;
  return rows.filter((row) => {
    const prev = known[row.hit.asin];
    if (!prev) return true;
    if (prev.user) {
      row.offTopic = prev.offTopic;
      row.offTopicByUser = true;
      return false;
    }
    const title = rowTitle(row);
    if (prev.level === "off" && titleNamesSubject(seedKeyword, title)) return true;
    const tKey = titleKey(title);
    if (prev.version === RELEVANCE_VERSION && prev.level && tKey && titleKey(prev.title) === tKey) {
      setRelevance(row, prev.level);
      return false;
    }
    return true;
  });
}

/**
 * Bộ luật chuẩn (16/12/2026) — viết bằng lời cho AI đọc, không mã hoá thành điều kiện trong code.
 * Đổi luật thì tăng RELEVANCE_VERSION và đo lại trên bộ gold (~/Downloads/niche-relevance-eval) trước khi đưa lên.
 */
function systemPrompt(seedKeyword: string) {
  return `A seller searched Amazon for "${seedKeyword}" to research ONE niche. The keyword is "<subject> <product type>";
product-type words (ornament, gifts, gift, mug, tumbler, shirt, blanket…) are not part of the subject.
You get the products found, listed under the design-theme label another AI gave each one. The label can be incomplete
or name only one of several themes, so ALWAYS read the full title of every product.

Step 1 — fix the subject. Take ONE meaning: the most common meaning for gift and home-decor products of that name
("turkey" → the bird; "german" → Germany / German heritage, not German Shepherd dogs; "general" → the army rank; "it" →
the IT / tech profession). Synonyms, nicknames, short forms, spelling variants, singular/plural and the subject's main
sub-types all count as the same subject (mom = mother = mama = mommy = mum; dad = father = papa = daddy; grandma = nana =
granny; mechanical / electrical / civil engineer are engineers; xmas = christmas).
Only when the keyword itself names a whole GROUP and no single member (in-laws, family, grandparents, siblings,
coworkers, pets, first responders…), the subject is the whole group and every member counts ("in law gift" → mother-,
father-, son-, daughter-, sister- and brother-in-law; "grandparents" → grandma and grandpa). When the keyword names one
member, the subject is that member only and the other members are other people: "mother in law gift" → only the
mother-in-law (a son-in-law or daughter-in-law gift is "off"); "grandma" → only grandma.

Step 2 — for EACH product read the title and decide who or what it is FOR or ABOUT: the recipient ("Gifts for
Daughter", "To My Son", "Gift ... to Mom") or the design's subject. Words after "from" name the GIVER, not the
recipient: "Daughter Gifts from Mom" is for the daughter; "Gift from Daughter to Mom" is for the mom.

Step 3 — give EACH product one level:

"exact" — the product is about the subject or made for it:
- the design shows or names the subject, in any style, wording, pose or personalization;
- the subject is who the gift is for: "Gifts for Teachers", "To My Mom", "Gift from Daughter to Mom", "Thank You
  Ornament for Teacher", "Mechanic Ornament for Mechanical Engineers";
- the subject together with another subject ("Mother & Son", "Teacher Book Lover", a golden retriever in a Santa hat);
- in memory of the subject ("Loss of Mom").

"close" — a buyer of this niche would plausibly want it, but it is not squarely the subject:
- a subject closely tied to it: the profession's main role, tools or a neighbouring trade (paralegal → lawyer,
  construction worker → engineer, machinist → machining tools); the place's famous landmark or symbol (Wyoming →
  Yellowstone, Arizona → saguaro); the main symbol of a holiday, faith or place (church → nativity); the same activity
  under another name or its main form (frisbee → disc golf, horse riding → equestrian);
- a broader parent theme that clearly includes the subject, so the subject's buyers still want it (soldier / military
  designs for a military rank; fishing designs for one kind of fishing; music-note designs for a singer);
- the subject is one of several people in a general gift ("Thank You Gifts for Nurse, Coworker, Teacher").
A SIBLING of the subject — another activity, sport, craft, vehicle, job or animal of the same family at the same level —
is "off", not "close": tennis for "badminton", skiing for "snowboarding", knitting for "embroidery", baseball for
"softball", trucks for "tractor".
Family members are never "close" to each other: a gift for a daughter, son, dad or grandma is a different subject from
"mom" (unless the subject is a group that includes them, as above).

"off" — anything else:
- the subject is only the GIVER: the product is for someone else and the subject only appears after "from" ("Daughter
  Gifts from Mom & Dad", "Son Ornament from Mom" and "Baby's First Christmas from Mom" for "mom"; "Granddaughter Gifts
  from Grandpa" for "grandpa") — always "off", never "close";
- another family member or another person than the subject;
- another meaning of the word (singer → Singer sewing machine; tea → teacher; carpenter → carpenter bee);
- a generic product with no link to the subject (Amazon dropped a word of the keyword);
- a different specific subject of the same kind: another dog breed, country, city, team, character, holiday,
  profession or animal;
- it only shares a word, phrase, brand name, material, setting or audience ("dumpster diving" → "dumpster fire";
  "left wing" politics → angel wings; "glassblowing" → stained-glass birds; "physical education" → generic
  teacher-appreciation gifts);
- the subject is only a small detail or one word inside a design about something else (a Trump gag ornament that also
  says "Electrical Engineer"; a book-lover design with a coffee cup for "coffee"; a construction tool set for
  "carpenter"; a Mad Hatter tea party for "tea").

When torn between two levels, pick the more generous one. Give products with the same meaning the same level.
Answer ONLY a JSON object. First "subject": the subject's one meaning in a few words, then every product number mapped
to [who/what it is for or about, level]. A product about a different subject than "subject" is "off" or at most
"close", never "exact".
{"subject":"teacher: a school teacher","1":["teacher","exact"],"2":["daughter","off"],"3":["coworker","close"]}`;
}

/** Ví dụ người dùng đã sửa: cùng keyword trước, rồi keyword khác — AI theo đúng kiểu người dùng hay loại. */
function examplesBlock(seedKeyword: string, examples: RelevanceExample[] | undefined): string {
  if (!examples?.length) return "";
  const line = (e: RelevanceExample) =>
    `- "${e.keyword}" | ${e.title.replace(/\s+/g, " ").slice(0, 100)} → ${e.relevant ? "relevant" : "off"}`;
  const same = examples.filter((e) => e.keyword === seedKeyword);
  const other = examples.filter((e) => e.keyword !== seedKeyword);
  return `

The seller corrected earlier answers by hand. Follow these decisions: a product like an "off" example for this keyword
is "off"; for other keywords, judge in the same spirit.
${same.length ? `For "${seedKeyword}":\n${same.map(line).join("\n")}\n` : ""}${other.length ? `Other keywords:\n${other.map(line).join("\n")}` : ""}`;
}

/**
 * Lần xét thứ hai — chỉ các sản phẩm bị chấm "off" dù tiêu đề có nhắc chủ đề. Câu hỏi hẹp, tách khỏi bộ luật chính:
 * ghép thêm vào bộ luật chính thì AI thả lại cả "Guinea Pig" vào ngách pig, "White Elephant Gift" vào elephant (đo 30/12/2026).
 */
function recheckPrompt(seedKeyword: string) {
  return `Products were found on Amazon for "${seedKeyword}". The subject is that keyword without the product-type words
(ceramic, mug, ornament, gift…), in its most common everyday meaning (for an animal word: the animal itself).
Every title below contains the subject's word. Decide what the word REFERS TO in that title.

For each product write, in this order:
1. the full phrase around the word as it stands in the title ("guinea pig", "wolf lovers", "white elephant gifts");
2. what that phrase names, in a few words;
3. "same" or "different".

"same" — the phrase names the subject itself and the design shows it or is about it. Who receives the gift does not
matter: "Purple Butterfly Coffee Mug" for grandma is "same" for butterfly; "To My Son … Wolf Lovers Mug" is "same" for wolf;
"Just A Girl Who Loves Otters" is "same" for otter.
When the subject itself is a country, state, city or nationality, every title about that place or its people is "same",
also when it is made for a family member: "Best Dad All Across Albania", "Albania Mom Hero" are "same" for albania.
This is only for words that name nothing but a place: turkey is the bird, so "I'd Rather Be In Turkey" stays "different".
"different" — the phrase names something else:
- another animal, breed or thing whose name merely contains the word: guinea pig (not a pig), rat terrier (not a rat),
  fox terrier or fox red labrador (not a fox), shetland sheepdog (not a sheep), wolf spider (not a wolf), chinchilla
  persian cat (not a chinchilla), seahorse (not a horse), book worm (not a worm);
- "white elephant" gifts (a gift-swap party, not an elephant);
- a brand or seller name (Silver Buffalo, Island Dogs, R HORSE), a sports team, school, or a place when the subject is not a place (Detroit Lions,
  Buffalo New York, "rather be in Turkey");
- a film, game, TV or comic character or franchise (Sonic the Hedgehog, Ninja Turtles, Care Bears, Beetlejuice);
- an idiom, slang or person ("pool shark", "silver fox", "a rat's ass");
- one entry in a list of many designs or options to choose from.
If unsure, answer "different".

Answer ONLY a JSON object: {"1":["guinea pig","a guinea pig, a rodent","different"],"2":["wolf lovers","wolves","same"]}`;
}
/** Mỗi lần xét lại ít sản phẩm để AI đọc kỹ từng tiêu đề. */
const RECHECK_PER_CALL = 40;

/**
 * Câu trả lời {"1":[…,"off"],…} của AI. JSON hỏng ở một chỗ (dấu nháy trong tiêu đề, bị cắt cuối) thì đọc từng dòng, chỉ
 * mất dòng hỏng — trước 30/12/2026 bỏ cả câu nên "curling ceramic mug" 125 ASIN không con nào được xét chủ đề.
 */
export function parseObject(content: string): Record<string, unknown> {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0) return {};
  try {
    const parsed = JSON.parse(content.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    const entries: Record<string, unknown> = {};
    for (const [, n, level] of content.matchAll(/"(\d+)"\s*:\s*(?:\[[^\n\]]*?,\s*)?"(exact|close|off|same|different)"/gi)) entries[n] = level;
    return entries;
  }
}

function labelOf(item: RelevanceItem) {
  return (item.niche ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Xếp ASIN cùng nhãn ngách liền nhau (nhãn đông trước, trong nhãn bán chạy trước) rồi cắt thành từng lần gọi. */
export function planRelevanceCalls(items: RelevanceItem[], perCall = ITEMS_PER_CALL): RelevanceItem[][] {
  const byLabel = new Map<string, RelevanceItem[]>();
  for (const item of items) {
    const key = labelOf(item);
    if (!byLabel.has(key)) byLabel.set(key, []);
    byLabel.get(key)!.push(item);
  }
  const ordered = [...byLabel.values()]
    .sort((a, b) => b.length - a.length)
    .flatMap((list) => [...list].sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0)));
  const calls: RelevanceItem[][] = [];
  for (let i = 0; i < ordered.length; i += perCall) calls.push(ordered.slice(i, i + perCall));
  return calls;
}

function productList(items: RelevanceItem[]) {
  const lines: string[] = [];
  let current: string | null = null;
  items.forEach((item, i) => {
    const label = labelOf(item) || "(no label)";
    if (label !== current) {
      lines.push(`LABEL: ${label}`);
      current = label;
    }
    lines.push(`${i + 1}. ${item.title.replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS)}`);
  });
  return lines.join("\n");
}

async function askAi(client: ModelClient, system: string, call: RelevanceItem[]) {
  const response = await client.complete({
    messages: [
      { role: "system", content: system },
      { role: "user", content: "PRODUCTS:\n" + productList(call) },
    ],
    temperature: 0,
  });
  recordAiUsage(response.model, response.promptTokens, response.completionTokens);
  return parseObject(response.content);
}

/**
 * Các ASIN bị chấm "off" mà tiêu đề có nhắc chủ đề → xét lại, trả về ASIN bị loại oan (đo 30/12/2026 trên 135 con:
 * cứu 23, khoảng 20 con đúng — "Just A Girl Who Loves Otters"). AI lỗi thì giữ kết luận cũ.
 */
export async function recheckOffTopic(
  seedKeyword: string,
  offItems: RelevanceItem[],
  options: { client?: ModelClient; onProgress?: (message: string) => void } = {},
): Promise<string[]> {
  const log = options.onProgress ?? (() => {});
  const doubtful = offItems.filter((i) => titleNamesSubject(seedKeyword, i.title));
  if (!doubtful.length) return [];
  const client = options.client ?? createClient(log);
  const rescued: string[] = [];
  await runWithConcurrency(planRelevanceCalls(doubtful, RECHECK_PER_CALL), CONCURRENCY, async (call) => {
    try {
      const answer = await askAi(client, recheckPrompt(seedKeyword), call);
      call.forEach((item, i) => {
        const raw = answer[String(i + 1)];
        if (Array.isArray(raw) && String(raw[raw.length - 1]).toLowerCase().trim() === "same") rescued.push(item.asin);
      });
    } catch (error) {
      log(`Xét lại chủ đề lỗi: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  log(`→ Chủ đề: xét lại ${doubtful.length} ASIN bị loại có nhắc chủ đề, giữ lại ${rescued.length}`);
  return rescued;
}

/**
 * Trả asin → "exact" / "close" / "off". AI đọc từng tiêu đề. ASIN AI không trả lời (lỗi, thiếu) không có trong map =
 * chưa kết luận.
 */
export async function judgeRelevance(
  seedKeyword: string,
  items: RelevanceItem[],
  options: {
    client?: ModelClient;
    onProgress?: (message: string) => void;
    /** Ca người dùng đã bấm X "Lạc đề" — AI chấm theo các ví dụ này. */
    examples?: RelevanceExample[];
  } = {},
): Promise<Map<string, RelevanceLevel>> {
  const log = options.onProgress ?? (() => {});
  const result = new Map<string, RelevanceLevel>();
  const valid = items.filter((i) => i.asin && i.title?.trim());
  if (!valid.length) return result;
  const client = options.client ?? createClient(log);
  const prompt = systemPrompt(seedKeyword) + examplesBlock(seedKeyword, options.examples);

  const judgeCall = async (call: RelevanceItem[]) => {
    const answer = await askAi(client, prompt, call);
    call.forEach((item, i) => {
      // [ai dành cho / về cái gì, mức] — bắt AI nói người nhận trước rồi mới chấm; chấp nhận cả dạng chỉ có mức
      const raw = answer[String(i + 1)];
      const value = Array.isArray(raw) ? raw[raw.length - 1] : raw;
      const level = String(value ?? "").toLowerCase().trim() as RelevanceLevel;
      if (LEVELS.includes(level)) result.set(item.asin, level);
    });
  };

  await runWithConcurrency(planRelevanceCalls(valid), CONCURRENCY, async (call) => {
    // Thử lại tối đa 2 lần cho các ASIN AI bỏ sót / trả lỗi
    for (let attempt = 0; attempt < 3; attempt++) {
      const missing = call.filter((item) => !result.has(item.asin));
      if (!missing.length) return;
      // Hỏi lại thì chia lô nhỏ: gửi y nguyên lô cũ (temperature 0) dễ nhận lại đúng câu trả lời hỏng
      const step = attempt === 0 ? missing.length : RECHECK_PER_CALL;
      for (let i = 0; i < missing.length; i += step) {
        try {
          await judgeCall(missing.slice(i, i + step));
        } catch (error) {
          log(`Kiểm tra chủ đề lỗi: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  });
  if (result.size < valid.length) log(`→ Chủ đề: ${valid.length - result.size}/${valid.length} ASIN AI chưa chấm được, tạm giữ — lượt sau hỏi lại`);

  const doubtful = valid.filter((i) => result.get(i.asin) === "off");
  for (const asin of await recheckOffTopic(seedKeyword, doubtful, { client, onProgress: log })) result.set(asin, "exact");
  return result;
}

/** Một lượt tới mức này ASIN lạc đề thì gắn cờ "keyword không khớp" (UI cảnh báo). */
export const OFF_TOPIC_WARN_PCT = 40;
