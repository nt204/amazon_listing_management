import assert from "node:assert/strict";
import test from "node:test";
import { buildPrompt } from "@/lib/ai";
import { dropDanglingTitleEnd, fitClosingDescription } from "@/lib/listing-sanitizer";
import { getPolicy } from "@/lib/policies";
import { getRuleProfile } from "@/lib/rules";
import { buildTitleBlueprint } from "@/lib/title-strategy";
import type { ListingInput, SalesChannel } from "@/lib/types";
import { analyzeListing } from "@/lib/validation";

const input = (sales_channel?: SalesChannel): ListingInput => ({
  marketplace: "US",
  product_type: "Acrylic Ornament",
  internal_name: "AOTT1",
  brand: "North Pine",
  product_information: {
    material: "Acrylic", size_capacity: "", color: "", package_contents: "", features: [],
    personalization: "tên, năm", care_instructions: "", country_of_origin: "",
  },
  main_keyword: "horse ornament",
  related_keywords: ["equestrian ornaments"],
  backend_keywords: [],
  research: {
    target_customer: "", occasion: [], customer_insight: "", usp: "", competitor_asins: [], competitor_notes: "", notes: "",
  },
  images: [{ name: "mk0.png", type: "image/png", data_url: "data:image/png;base64,AA==" }],
  configuration: {
    sales_channel, ai_provider: "openai", gemini_model: "gemini-3.6-flash", openai_model: "gpt-5.6-terra",
    language: "English", tone: "Natural", bullet_count: 5, title_length: 200, bullet_length: 300,
    generate_description: true, generate_search_terms: true,
  },
});
const prompt = (channel?: SalesChannel) => {
  const value = input(channel);
  return buildPrompt(value, undefined, {}, buildTitleBlueprint(value));
};

test("FBM gets its own title, bullet and description rules while safety rules stay shared", () => {
  const fba = prompt("FBA");
  const fbm = prompt("FBM");
  assert.equal(prompt(), fba);
  assert.match(fba, /\[BRAND\] \[CORE PRODUCT TYPE\]/);
  assert.doesNotMatch(fba, /Do not put the brand in the title|only samples: never write them/);
  assert.match(fbm, /Personalized \+ core keyword 1 \+ core keyword 2 \+ occasions/);
  assert.match(fbm, /TODAY: \d{4}-\d{2}-\d{2}/);
  assert.match(fbm, /Never use words for children in the bullets/);
  assert.match(fbm, /Add to cart now!/);
  assert.match(fbm, /SELLER'S NOTE:.*Lưu ý/);
  assert.doesNotMatch(fba, /TODAY:|Add to cart now|SELLER'S NOTE/);
  assert.match(fbm, /only samples: never write them/);
  assert.match(fbm, /Do not put the brand in the title/);
  assert.doesNotMatch(fbm, /\[BRAND\]|Use the exact supplied brand/);
  for (const shared of ["STRICT NO-FABRICATION RULE", "Third-party names:", "exactly 5"]) {
    assert.ok(fba.includes(shared) && fbm.includes(shared), shared);
  }
  assert.doesNotMatch(fbm, /undefined|\$\{/);
  assert.match(fba, /never list or imply options/);
  assert.doesNotMatch(fbm, /never list or imply options/);
  assert.match(fbm, /Say only what the buyer CAN change/);
});

test("FBM overrides only its own limits and does not require the brand at the start of the title", () => {
  const [fba, fbm] = [getPolicy(input("FBA")), getPolicy(input("FBM"))];
  assert.deepEqual([fba.titleTargetMin, fba.descriptionTargetMax], [150, 1200]);
  assert.deepEqual([fbm.titleTargetMin, fbm.titleTargetMax, fbm.descriptionTargetMin, fbm.descriptionTargetMax], [180, 190, 1800, 2000]);
  assert.deepEqual([fbm.bulletTargetMin, fbm.bulletTargetMax, fbm.bulletMax], [320, 450, 500]);
  assert.equal(fbm.titleMax, fba.titleMax);
  assert.equal(fbm.searchTermsMaxBytes, fba.searchTermsMaxBytes);
  assert.match(getRuleProfile(input("FBM")).generation.field_revision_rules.title, /add no brand/);
  assert.match(getRuleProfile(input("FBA")).generation.field_revision_rules.title, /BRAND/);

  const listing = { title: "Personalized Horse Ornament - Equestrian Ornaments", bullet_points: [], description: "", backend_search_terms: "" };
  const plural = analyzeListing(listing, { ...input("FBM"), main_keyword: "horse ornaments", related_keywords: [] });
  assert.ok(!plural.policy_validation.errors.some((error) => error.code === "MAIN_KEYWORD_MISSING"));
  const codes = (channel: SalesChannel) => analyzeListing(listing, input(channel)).policy_validation.errors.map((error) => error.code);
  assert.ok(codes("FBA").includes("TITLE_BRAND_OPENING"));
  assert.ok(!codes("FBM").includes("TITLE_BRAND_OPENING"));
});

test("an overlong FBM description is cut at a sentence and keeps its call to action", () => {
  const sentence = "This horse ornament hangs on the tree every year. ";
  const result = fitClosingDescription(`${sentence.repeat(43)}\nAdd to cart now!`, 1800, 2000);
  assert.ok(result.length <= 2000 && result.length >= 1800, String(result.length));
  assert.match(result, /every year\. Add to cart now!$/);
  assert.equal(fitClosingDescription("One.\n\nTwo. Get yours today!", 1800, 2000), "One. Two. Get yours today!");
});

test("a title cut at the limit does not end on a connecting word", () => {
  assert.equal(dropDanglingTitleEnd("Grandpa Mug - 11oz Ceramic Keepsake for"), "Grandpa Mug - 11oz Ceramic Keepsake");
  assert.equal(dropDanglingTitleEnd("Grandpa Mug - Gift from the -"), "Grandpa Mug - Gift");
  assert.equal(dropDanglingTitleEnd("Horse Ornament for Mom"), "Horse Ornament for Mom");
});

test("a bullet header may contain a percentage", () => {
  const listing = { title: "Personalized Horse Ornament", bullet_points: Array(5).fill("100% COTTON TEE: Made from cotton."), description: "D", backend_search_terms: "" };
  assert.ok(!analyzeListing(listing, input("FBM")).policy_validation.errors.some((error) => error.code === "BULLET_FORMAT"));
});

test("an FBM title uses commas instead of the word and", async () => {
  const { cleanListingForTest } = await import("@/lib/ai");
  const draft = { title: "Personalized Horse Ornament, Christmas, Birthday and Anniversary Gift", bullet_points: [], description: "", backend_search_terms: "" };
  assert.equal(cleanListingForTest(draft, input("FBM")).title, "Personalized Horse Ornament, Christmas, Birthday, Anniversary Gift");
  assert.match(cleanListingForTest(draft, input("FBA")).title, /Birthday and Anniversary/);
  const fbmTitle = (title: string) => cleanListingForTest({ ...draft, title }, input("FBM")).title;
  assert.equal(fbmTitle("Photo Shirt for Couples from Partners - Anniversary Tee"), "Photo Shirt for Couples - Anniversary Tee");
  assert.equal(fbmTitle("Birthday Gifts for Couples From Partners, Custom Tee"), "Birthday Gifts for Couples, Custom Tee");
  assert.equal(fbmTitle("Mug for Grandpa from Grandkids"), "Mug for Grandpa from Grandkids");
});

test("FBM copy that tells the buyer an option is missing is caught", async () => {
  const { deniesOptions } = await import("@/lib/ai");
  for (const text of [
    "with no name, date, or additional text option included",
    "Photo personalization is the only custom option offered",
    "Only the photo is customizable",
    "No name, date, or extra text option is included.",
  ]) assert.ok(deniesOptions(text), text);
  for (const text of [
    "Add your photo, two names, and the year you met.",
    "It says plenty without needing a long message.",
    "a story only the two of you can tell",
  ]) assert.ok(!deniesOptions(text), text);
});
