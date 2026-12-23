import test from "node:test";
import assert from "node:assert/strict";
import {
  analysisSchema,
  applyFixes,
  checkPrompts,
  ideasPrompt,
  orderedPrompts,
  parseModelJson,
  toPresetContents,
} from "../lib/mockup-preset-ai/core";

const analysis = analysisSchema.parse({ product: "white ceramic mug", sample_design_words: ["love", "son-in-law gift", "Being your"], similar: ["Tumbler 20oz"] });
const product = { label: "Mug 11oz", notes: "cao 9.5 cm" };
const long = "Create a premium photograph of the exact mug from Image 1 in a bright kitchen. ".repeat(6);
const messages = (prompt: string) => checkPrompts([{ n: 1, prompt }], analysis, product).map((warning) => warning.message);

test("parseModelJson bỏ lời dẫn và khung markdown", () => {
  assert.deepEqual(parseModelJson('Đây ạ:\n```json\n{"a":{"b":1}}\n```'), { a: { b: 1 } });
  assert.throws(() => parseModelJson("xin lỗi"), /JSON/);
});

test("checkPrompts bắt số đo tự đoán, bỏ qua ống kính, Image 1 và số người dùng đã cho", () => {
  assert.match(messages(`${long} height 3.7 in, 4.7 inches wide`)[0], /4\.7 inches/);
  assert.match(messages(`${long} glass 6mm thick`)[0], /6mm/);
  assert.deepEqual(messages(`${long} 85mm telephoto, 100mm macro, from Image 1 in a room, 11oz mug, 9.5 cm tall, 45 degrees`), []);
});

test("checkPrompts bắt cụm từ của thiết kế mẫu và biến lạ, không báo từ đơn chung chung", () => {
  assert.match(messages(`${long} a Son-in-law gift scene`)[0], /son-in-law gift/);
  assert.deepEqual(messages(`${long} full of love, label {{length}} and {{capacity}}`), []);
  assert.match(messages(`${long} label {{height}}`)[0], /\{\{height\}\}/);
});

test("orderedPrompts sắp đúng thứ tự, chặn thiếu và trùng số", () => {
  assert.deepEqual(orderedPrompts([{ n: 2, prompt: "b" }, { n: 1, prompt: "a" }], 2).map((item) => item.prompt), ["a", "b"]);
  assert.throws(() => orderedPrompts([{ n: 1, prompt: "a" }], 2));
  assert.throws(() => orderedPrompts([{ n: 1, prompt: "a" }, { n: 1, prompt: "b" }], 2));
  assert.throws(() => orderedPrompts([{ n: 1, prompt: "a" }, { n: 3, prompt: "b" }], 2));
});

test("applyFixes chỉ thay prompt bị sửa; toPresetContents ra đúng dạng phôi đang lưu", () => {
  const fixed = applyFixes([{ n: 1, prompt: "a" }, { n: 2, prompt: "b" }], [{ n: 2, prompt: "B" }, { n: 5, prompt: "lạ" }]);
  assert.deepEqual(fixed, [{ n: 1, prompt: "a" }, { n: 2, prompt: "B" }]);
  assert.deepEqual(toPresetContents([{ name: "Nền trắng", idea: "x", why: "" }, { name: "Kích thước", idea: "y", why: "" }], fixed), [
    { id: 1, label: "Content 1: Nền trắng", checked: true, customPrompt: "a" },
    { id: 2, label: "Content 2: Kích thước", checked: true, customPrompt: "B" },
  ]);
});

test("ideasPrompt đưa prompt của phôi gần giống vào làm mẫu", () => {
  const text = ideasPrompt(product, analysis, [{ id: "a", label: "Tumbler 20oz", icon: "📦", contents: [{ id: 1, label: "x", checked: true, customPrompt: "MAIN SHOT" }] }]);
  assert.match(text, /### Tumbler 20oz\n\[1\] MAIN SHOT/);
});
