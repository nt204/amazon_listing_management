import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanGeneratedTitle,
  fixOrdinals,
  repeatedTitleWords,
  trimAtWordBoundary,
  trimDescriptionToTarget,
} from "../lib/listing-sanitizer";

test("long copy is trimmed cleanly at a word or sentence boundary", () => {
  assert.ok(trimAtWordBoundary("one two three four five", 15).length <= 15);
  const description = `${"A complete product sentence. ".repeat(40)}End.`;
  const trimmed = trimDescriptionToTarget(description, 650, 800);
  assert.ok(trimmed.length >= 650 && trimmed.length <= 800);
  assert.match(trimmed, /[.!?]$/);
});

test("title repetition ignores grammar words but still flags repeated keywords", () => {
  assert.deepEqual(repeatedTitleWords("Mug for Nurses for Work for Home", 2, ["for"]), []);
  assert.deepEqual(repeatedTitleWords("Nurse Mug, Coffee Mug for Mug Lovers", 2, ["for"]), ["mug"]);
});

test("AI-written title is preserved without deleting words or rewriting connectors", () => {
  const title = "Limima Garden Flag,  Patriotic Thank You Veterans Decor for Veterans, Outdoor Display with Double-Sided Print, 12 x 18 Inches";

  assert.equal(
    cleanGeneratedTitle(title),
    "Limima Garden Flag, Patriotic Thank You Veterans Decor for Veterans, Outdoor Display with Double-Sided Print, 12 x 18 Inches",
  );
});

test("title cleanup preserves decimal dimensions", () => {
  assert.equal(
    cleanGeneratedTitle("Acrylic Ornament, 3.5 x 3.5 Inches.Compact Display"),
    "Acrylic Ornament, 3.5 x 3.5 Inches. Compact Display",
  );
});

test("tiêu đề: giữ dấu phẩy trong số, sửa đuôi số thứ tự", () => {
  assert.equal(cleanGeneratedTitle("Ornament,6,575 Days Together,Keepsake"), "Ornament, 6,575 Days Together, Keepsake");
  assert.equal(cleanGeneratedTitle("Size 11,Black"), "Size 11, Black");
  assert.equal(fixOrdinals("61th, 52th, 53TH, 11th, 112th, 21st, 13rd, 40th"), "61st, 52nd, 53RD, 11th, 112th, 21st, 13th, 40th");
});
