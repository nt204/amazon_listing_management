import { z } from "zod";
import type { MockupContentItem, ProductCategoryPreset } from "../../types/mockup-preset";
import { TEAM_MOCKUP_RULES } from "./rules";

// Trợ lý đề xuất content cho phôi mới: soi phôi → 7 ý tưởng (người dùng chỉnh) → viết prompt → soát lỗi.
// File này chỉ có dữ liệu, câu lệnh và kiểm tra (test được, không gọi mạng). Phần gọi model ở service.ts.

export const PRESET_AI_CONTENT_COUNT = 7;

const line = (max: number) => z.string().trim().min(1).max(max);
const lines = (max = 12) => z.array(z.string().trim().max(500)).max(max).default([]);

export const analysisSchema = z.object({
  icon: z.string().trim().max(32).default("📦"),
  product: line(1500),
  material: z.string().trim().max(500).default(""),
  natural_poses: lines(),
  wrong_poses: lines(),
  easy_to_draw_wrong: lines(),
  may_vary: lines(),
  photo_props: lines(20),
  sample_design_words: lines(30),
  questions: z.array(line(300)).max(3).default([]),
  similar: z.array(z.string().trim().max(160)).max(3).default([]),
});
export type PresetAiAnalysis = z.infer<typeof analysisSchema>;

export const ideaSchema = z.object({ name: line(120), idea: line(1000), why: z.string().trim().max(500).default("") });
export type PresetAiIdea = z.infer<typeof ideaSchema>;

export const ideasOutputSchema = z.object({
  contents: z.array(ideaSchema).length(PRESET_AI_CONTENT_COUNT),
  spares: z.array(ideaSchema).max(5).default([]),
});

export const promptSchema = z.object({ n: z.number().int().min(1).max(PRESET_AI_CONTENT_COUNT), prompt: line(8000) });
export type PresetAiPrompt = z.infer<typeof promptSchema>;
export const promptsOutputSchema = z.object({ prompts: z.array(promptSchema).min(1).max(PRESET_AI_CONTENT_COUNT) });
export const reviewOutputSchema = z.object({ fixes: z.array(promptSchema).max(PRESET_AI_CONTENT_COUNT).default([]) });

export interface PresetAiProduct {
  label: string;
  /** Ghi chú và câu trả lời của người dùng. */
  notes: string;
}

/** Lấy JSON từ câu trả lời của model (bỏ lời dẫn và khung ```). */
export function parseModelJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI không trả về JSON.");
  return JSON.parse(text.slice(start, end + 1));
}

const JSON_ONLY = "Chỉ trả về một object JSON hợp lệ, không lời dẫn, không markdown.";
const productBlock = (product: PresetAiProduct) =>
  `Tên phôi: ${product.label}\nNgười dùng cho biết thêm: ${product.notes || "(không có)"}`;

export function analysisPrompt(product: PresetAiProduct, teamLabels: readonly string[]) {
  return `Bạn là người chụp ảnh sản phẩm POD. Soi phôi vật lý trong ảnh, tách hẳn khỏi hình in mẫu và khỏi đồ vật xung quanh.
${productBlock(product)}

Trả JSON:
{"icon":"1 emoji hợp phôi","product":"mô tả phôi bằng tiếng Anh, chỉ điều nhìn thấy","material":"","natural_poses":["cách đặt/treo/cầm đúng"],"wrong_poses":["tư thế hoặc góc máy làm sản phẩm trông sai, kèm lý do"],"easy_to_draw_wrong":["chi tiết AI tạo ảnh hay vẽ sai"],"may_vary":["thuộc tính có thể đổi giữa các biến thể, vd màu quai, màu ruy băng"],"photo_props":["đồ vật, nền có trong ảnh nhưng KHÔNG thuộc phôi"],"sample_design_words":["chữ, chủ đề, hình riêng của thiết kế in mẫu, tiếng Anh"],"questions":["tối đa 2 câu hỏi ngắn bằng tiếng Việt"],"similar":["tối đa 2 phôi dùng giống nhất"]}

questions: chỉ hỏi điều ảnh và ghi chú không cho biết mà làm thay đổi việc chọn ảnh (vd in một hay hai mặt, bộ gồm những gì). Đã rõ thì để []. Không hỏi số đo vì hệ thống tự lấy theo từng thẻ.
similar: chọn đúng tên trong danh sách: ${teamLabels.join(", ") || "(trống)"}. Không có cái nào giống thì [].
${JSON_ONLY}`;
}

function teamExamples(presets: readonly ProductCategoryPreset[], perContent: number) {
  return presets
    .map((preset) => {
      const contents = preset.contents
        .filter((content) => content.customPrompt?.trim())
        .slice(0, PRESET_AI_CONTENT_COUNT)
        .map((content, index) => `[${index + 1}] ${content.customPrompt!.trim().slice(0, perContent)}`);
      return `### ${preset.label}\n${contents.join("\n")}`;
    })
    .join("\n\n");
}

const analysisFacts = (analysis: PresetAiAnalysis) => {
  const { product, material, natural_poses, wrong_poses, easy_to_draw_wrong, may_vary, photo_props, sample_design_words } = analysis;
  return JSON.stringify({ product, material, natural_poses, wrong_poses, easy_to_draw_wrong, may_vary, photo_props, sample_design_words });
};

export function ideasPrompt(product: PresetAiProduct, analysis: PresetAiAnalysis, similar: readonly ProductCategoryPreset[]) {
  return `Chọn bộ ${PRESET_AI_CONTENT_COUNT} ảnh listing Amazon cho RIÊNG phôi này.
${productBlock(product)}
SOI PHÔI: ${analysisFacts(analysis)}

Không có khuôn sẵn. Tự nghĩ khách mua món này cần thấy gì mới dám mua, dùng nó thế nào, thắc mắc gì, rồi mỗi ảnh trả lời một điều và phải giúp bán được hàng.
- Bắt buộc: ảnh 1 là ảnh chính nền trắng, và trong bộ có một ảnh kích thước.
- Các ảnh phải khác nhau rõ khi đặt cạnh nhau (góc máy, bối cảnh, việc đang diễn ra).
- In hai mặt hoặc in quanh thân thì có ảnh cho thấy các mặt.
- Hợp làm quà thì có cảnh người tặng nhau.
- Mọi cảnh theo đúng natural_poses, tránh wrong_poses.
- Bộ ảnh dùng chung cho mọi thiết kế in sau này: không gắn vào sample_design_words. Cảnh cần hợp chủ đề thì ghi "theo design".
- Không lấy lại photo_props; thuộc tính trong may_vary thì ghi "như ảnh gốc", không ghi màu.
- Không bịa phụ kiện, bao bì, tính năng, số đo.
${similar.length ? `\nẢnh team đã chọn cho phôi gần giống (học cách chọn, cái nào không hợp phôi này thì bỏ):\n${teamExamples(similar, 700)}\n` : ""}
Trả JSON: {"contents":[{"name":"tên ngắn tiếng Việt","idea":"cảnh cụ thể, 1-2 câu tiếng Việt","why":"ảnh này trả lời điều gì cho khách"}],"spares":[3 ý dự phòng cùng dạng, khác hẳn ${PRESET_AI_CONTENT_COUNT} ý trên]}. contents có đúng ${PRESET_AI_CONTENT_COUNT} phần tử.
${JSON_ONLY}`;
}

const WRITING_RULES = `YÊU CẦU PROMPT
- Tiếng Anh, một đoạn 900-1800 ký tự, tự đứng độc lập, tỉ lệ 1:1, gọi ảnh sản phẩm là Image 1.
- Tả rõ cảnh, góc máy, vị trí sản phẩm, ánh sáng. Giữ nguyên phôi và hình in của Image 1.
- Thuộc tính trong may_vary viết "exactly as shown in Image 1", không ghi màu cụ thể.
- Dùng chung cho mọi thiết kế in: không nhắc sample_design_words, không chốt sẵn chủ đề, dịp tặng hay quan hệ.
- Số đo chỉ dùng {{length}}, {{width}}, {{thickness}}, {{capacity}} hoặc số người dùng đã cho. Không đoán số.
- Không bịa tính năng, bao bì, phụ kiện. Không lấy lại photo_props.
QUY TẮC TEAM (chỉ dùng điều hợp phôi này):
${TEAM_MOCKUP_RULES.map((rule) => `- ${rule}`).join("\n")}`;

const numberedIdeas = (ideas: readonly PresetAiIdea[]) =>
  ideas.map((idea, index) => `${index + 1}. ${idea.name}: ${idea.idea}`).join("\n");

export function writePrompt(product: PresetAiProduct, analysis: PresetAiAnalysis, ideas: readonly PresetAiIdea[]) {
  return `Viết prompt tạo ảnh cho từng ý tưởng đã được người dùng duyệt. Theo đúng ý tưởng, không đổi sang cảnh khác.
${productBlock(product)}
SOI PHÔI: ${analysisFacts(analysis)}
Ý TƯỞNG:
${numberedIdeas(ideas)}

${WRITING_RULES}

Trả JSON: {"prompts":[{"n":1,"prompt":""}]}, đủ ${ideas.length} phần tử theo số thứ tự ý tưởng.
${JSON_ONLY}`;
}

export function reviewPrompt(
  product: PresetAiProduct,
  analysis: PresetAiAnalysis,
  ideas: readonly PresetAiIdea[],
  prompts: readonly PresetAiPrompt[],
  found: readonly PresetAiWarning[],
) {
  return `Bạn là người soát lỗi khó tính, không phải người viết các prompt này. Tìm lỗi THẬT sẽ làm ảnh ra sai rồi viết lại đúng những prompt đó.
${productBlock(product)}
SOI PHÔI: ${analysisFacts(analysis)}
Ý TƯỞNG ĐÃ DUYỆT:
${numberedIdeas(ideas)}
PROMPT: ${JSON.stringify(prompts)}
LỖI MÁY ĐÃ TÌM THẤY: ${found.length ? JSON.stringify(found) : "(không có)"}

Cần bắt: sai tư thế hoặc vật lý; tự mâu thuẫn; lệch khỏi ý tưởng; dính thiết kế mẫu hoặc đồ vật trong ảnh mẫu; chốt sẵn chủ đề hay dịp tặng; ghi màu của thuộc tính có thể đổi; bịa số, tính năng, bao bì; hai prompt ra ảnh gần giống nhau. Không sửa văn phong.

${WRITING_RULES}

Trả JSON: {"fixes":[{"n":1,"prompt":"bản viết lại hoàn chỉnh"}]}. Chỉ gồm prompt có lỗi; tất cả đều ổn thì {"fixes":[]}.
${JSON_ONLY}`;
}

export interface PresetAiWarning {
  n: number;
  message: string;
}

const MEASUREMENT = /(\d+(?:[.,]\d+)?)\s*-?\s*(?:inch(?:es)?\b|cm\b|mm\b|oz\b|ounces?\b|ml\b|["”″])/gi;
/** Tiêu cự ống kính (85mm lens) không phải số đo sản phẩm. */
const LENS = /^\s*(?:f\/|lens|macro|telephoto|portrait|prime|focal|equivalent|look|-)/i;

/** Kiểm tra bằng máy: số đo tự đoán, dính chữ của thiết kế mẫu, độ dài, biến không tồn tại. */
export function checkPrompts(prompts: readonly PresetAiPrompt[], analysis: PresetAiAnalysis, product: PresetAiProduct): PresetAiWarning[] {
  const given = new Set(`${product.label} ${product.notes}`.match(/\d+(?:[.,]\d+)?/g) ?? []);
  const warnings: PresetAiWarning[] = [];
  for (const { n, prompt } of prompts) {
    const guessed = [...prompt.matchAll(MEASUREMENT)].filter((match) => {
      const after = prompt.slice(match.index + match[0].length);
      return !given.has(match[1]) && !(/mm$/i.test(match[0]) && LENS.test(after));
    });
    if (guessed.length) warnings.push({ n, message: `Có số đo AI tự ghi: ${[...new Set(guessed.map((m) => m[0].trim()))].join(", ")}` });

    const text = prompt.toLowerCase();
    // Từ đơn (vd "love", "family") quá chung để báo; cụm từ hai chữ trở lên mới chắc là của thiết kế mẫu.
    const leaked = analysis.sample_design_words.filter((word) => /\S\s+\S/.test(word) && text.includes(word.toLowerCase()));
    if (leaked.length) warnings.push({ n, message: `Dính thiết kế mẫu: ${leaked.join(", ")}` });

    const unknown = [...prompt.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].filter((m) => !/^\{\{(length|width|thickness|capacity|formatted)\}\}$/i.test(m[0]));
    if (unknown.length) warnings.push({ n, message: `Biến không dùng được: ${unknown.map((m) => m[0]).join(", ")}` });
    if (prompt.length < 400) warnings.push({ n, message: "Prompt quá ngắn" });
  }
  return warnings;
}

export function applyFixes(prompts: readonly PresetAiPrompt[], fixes: readonly PresetAiPrompt[]): PresetAiPrompt[] {
  const byNumber = new Map(fixes.map((fix) => [fix.n, fix.prompt]));
  return prompts.map((item) => ({ n: item.n, prompt: byNumber.get(item.n) ?? item.prompt }));
}

/** Đủ và đúng thứ tự 1..count, không trùng số. */
export function orderedPrompts(prompts: readonly PresetAiPrompt[], count: number): PresetAiPrompt[] {
  const byNumber = new Map(prompts.map((item) => [item.n, item]));
  if (prompts.length !== count || byNumber.size !== count) throw new Error(`AI trả về thiếu hoặc trùng prompt (cần ${count}).`);
  return Array.from({ length: count }, (_, index) => {
    const item = byNumber.get(index + 1);
    if (!item) throw new Error(`AI thiếu prompt cho content ${index + 1}.`);
    return item;
  });
}

export function toPresetContents(ideas: readonly PresetAiIdea[], prompts: readonly PresetAiPrompt[]): MockupContentItem[] {
  return ideas.map((idea, index) => ({
    id: index + 1,
    label: `Content ${index + 1}: ${idea.name}`,
    checked: true,
    customPrompt: prompts.find((item) => item.n === index + 1)?.prompt,
  }));
}
