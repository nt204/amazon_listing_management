import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { buildPrompt, generateListing } from "@/lib/ai";
import { DEFAULT_BANNED_TITLE_PHRASES, findBannedTitlePhrases, isSamePhrase } from "@/lib/title-banned-phrases";
import { buildTitleBlueprint } from "@/lib/title-strategy";
import type { ListingInput } from "@/lib/types";
import { analyzeListing, listingReviewNote } from "@/lib/validation";

const input = (main_keyword = "hunting tumbler"): ListingInput => ({
  marketplace: "US", product_type: "Tumbler", internal_name: "TBTT1", brand: "North Pine",
  product_information: {
    material: "Stainless Steel", size_capacity: "20oz", color: "", package_contents: "", features: [],
    personalization: "name", care_instructions: "", country_of_origin: "",
  },
  main_keyword, related_keywords: [], backend_keywords: [],
  research: {
    target_customer: "", occasion: [], customer_insight: "", usp: "", competitor_asins: [], competitor_notes: "", notes: "",
  },
  images: [],
  configuration: {
    sales_channel: "FBM", ai_provider: "openai", gemini_model: "gemini-3.6-flash", openai_model: "gpt-5.6-terra",
    language: "English", tone: "Natural", bullet_count: 5, title_length: 200, bullet_length: 300,
    generate_description: true, generate_search_terms: true,
  },
});

test("a banned phrase matches as a whole, ignoring case and apostrophes", () => {
  const found = (title: string) => findBannedTitlePhrases(title, DEFAULT_BANNED_TITLE_PHRASES);
  assert.deepEqual(found("Hunting Tumbler - Birthday gifts for dad From Wife"), ["Gifts For Dad"]);
  assert.deepEqual(found("Tumbler - Father’s Day Gifts - Mothers Day Gifts"), ["Father's Day Gifts", "Mother's Day Gifts"]);
  for (const allowed of ["Birthday Gift For Dad", "Dad Gifts", "Gifts For Daddy", "Father's Day - Gifts For Men", "Anniversary, Gifts"]) {
    assert.deepEqual(found(allowed), [], allowed);
  }
  assert.ok(isSamePhrase("fathers day  gifts", "Father's Day Gifts"));
  assert.deepEqual(findBannedTitlePhrases("Any - Title", ["--"]), [], "cụm chỉ có dấu câu không chặn mọi title");
});

test("a banned phrase is reported and never forced in through the main keyword", () => {
  const listing = { title: "Personalized Tumbler - Gifts For Dad", bullet_points: [], description: "", backend_search_terms: "" };
  const { errors } = analyzeListing(listing, input(), { bannedTitlePhrases: ["Gifts For Dad"] }).policy_validation;
  assert.ok(errors.some((error) => error.code === "TITLE_BANNED_PHRASE"));
  assert.match(listingReviewNote(errors), /tiêu đề có cụm bị cấm \(Gifts For Dad\)/);
  const codes = (keyword: string) => analyzeListing({ ...listing, title: "Personalized Hunting Cup" }, input(keyword), { bannedTitlePhrases: ["Gifts For Dad"] })
    .policy_validation.errors.map((error) => error.code);
  assert.ok(!codes("hunting gifts for dad").includes("MAIN_KEYWORD_MISSING"));
  assert.ok(codes("hunting tumbler").includes("MAIN_KEYWORD_MISSING"));

  const prompt = (phrases: string[]) => buildPrompt(input(), undefined, { bannedTitlePhrases: phrases }, buildTitleBlueprint(input()));
  assert.match(prompt(["Gifts For Dad"]), /Amazon rejects titles containing any of these exact phrases.*"Gifts For Dad"/);
  assert.match(prompt(["Gifts For Dad"]), /Keep the same recipient and occasion/);
  assert.doesNotMatch(prompt([]), /Amazon rejects titles/);
});

test("the AI is asked again until the banned phrase leaves the title", async () => {
  const sentence = "The raised hunting scene wraps around the steel cup and keeps the morning coffee close on cold days outdoors. ";
  const titles = ["Hunting Tumbler - Deer Tumbler - Birthday Gifts For Dad From Wife", "Hunting Tumbler - Deer Tumbler - Christmas Gifts For Dad", "Hunting Tumbler - Deer Tumbler - Birthday Present For Dad From Wife"];
  let calls = 0;
  const server = createServer((request, response) => {
    request.resume().on("end", () => {
      const listing = {
        title: titles[Math.min(calls, titles.length - 1)],
        bullet_points: ["SCENE", "NAME", "USE", "STEEL", "CARE"].map((header) => `${header} DETAIL: ${sentence.repeat(3).trim()}`),
        description: `${sentence.repeat(17)}Get yours today!`,
        generic_keywords: "deer cup",
      };
      calls += 1;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        id: "r", object: "response", usage: { input_tokens: 1, output_tokens: 1 },
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(listing), annotations: [] }] }],
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const names = ["GEMINI_API_KEY", "OPENAI_API_KEY", "CHEAPKEYAI_GEMINI_API_KEY", "CHEAPKEYAI_TEXT_API_KEY", "CHEAPKEYAI_LUNA_API_KEY", "CHEAPKEYAI_API_KEY", "CHEAPKEYAI_BASE_URL"];
  const saved = names.map((name) => [name, process.env[name]] as const);
  names.forEach((name) => delete process.env[name]);
  process.env.CHEAPKEYAI_API_KEY = "test";
  process.env.CHEAPKEYAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  try {
    const productBrief = { product_type: "Tumbler", related_keywords: [], supplied_facts: [], image_facts: [], exact_text: [], evidence_items: [] };
    const result = await generateListing(input(), { productBrief: productBrief as never, bannedTitlePhrases: ["Gifts For Dad"] });
    assert.equal(result.listing.title, titles[2]);
    assert.equal(calls, 3, "viết lần đầu + hai lần sửa");
  } finally {
    saved.forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
    server.closeAllConnections();
    server.close();
  }
});
