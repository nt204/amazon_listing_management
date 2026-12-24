import assert from "node:assert/strict";
import test from "node:test";
import { mergeListingOptions, parseListingOptions } from "@/lib/listing-options";

test("changing one listing option keeps the others, templates are kept per channel", () => {
  const saved = mergeListingOptions({}, { model: "gpt-5.6-luna", parentMode: "merged", templateIds: { FBA: "a" } });
  const next = mergeListingOptions(saved, { templateIds: { FBM: "auto" } });
  assert.deepEqual(next, { model: "gpt-5.6-luna", parentMode: "merged", templateIds: { FBA: "a", FBM: "auto" } });
  assert.equal(mergeListingOptions(next, { parentMode: "auto" }).parentMode, "auto");
  assert.equal(mergeListingOptions(next, { brandId: "" }).brandId, "");
});

test("damaged or missing saved options fall back to defaults", () => {
  assert.deepEqual(parseListingOptions(undefined), {});
  assert.deepEqual(parseListingOptions({ parentMode: "existing" }), {});
});
