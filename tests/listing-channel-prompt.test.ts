import assert from "node:assert/strict";
import test from "node:test";
import { buildPrompt } from "@/lib/ai";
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
  assert.match(fbm, /shapes to vary, not a template to fill/);
  assert.match(fbm, /only samples: never write them/);
  assert.match(fbm, /Do not put the brand in the title/);
  assert.doesNotMatch(fbm, /\[BRAND\]|Use the exact supplied brand/);
  for (const shared of ["STRICT NO-FABRICATION RULE", "Third-party names:", "never list or imply options", "exactly 5"]) {
    assert.ok(fba.includes(shared) && fbm.includes(shared), shared);
  }
  assert.doesNotMatch(fbm, /undefined|\$\{/);
});

test("FBM overrides only its own limits and does not require the brand at the start of the title", () => {
  const [fba, fbm] = [getPolicy(input("FBA")), getPolicy(input("FBM"))];
  assert.deepEqual([fba.titleTargetMin, fba.descriptionTargetMax], [150, 1200]);
  assert.deepEqual([fbm.titleTargetMin, fbm.titleTargetMax, fbm.descriptionTargetMin, fbm.descriptionTargetMax], [130, 170, 1200, 1900]);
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
