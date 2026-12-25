import "server-only";

import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { checkCheapKeyBalance } from "@/lib/admin/cheapkey-alert";
import { ApiError } from "@/lib/api-guard";
import { enrichCompetitorResearch } from "@/lib/competitor";
import { buildOperatorEvidenceItems, inferEvidenceCategory } from "@/lib/evidence";
import { enrichListingKeywordResearch } from "@/lib/helium10";
import { extractLocalOcr } from "@/lib/local-ocr";
import { aiFailureMessage, isAiOutOfMoney, retryTemporaryAiError } from "@/lib/listing-error";
import {
  cleanGeneratedTitle,
  fixOrdinals,
  trimAtWordBoundary,
  dropDanglingTitleEnd, fitClosingDescription, trimDescriptionToTarget,
} from "@/lib/listing-sanitizer";
import { logEvent } from "@/lib/logger";
import { createMockListing } from "@/lib/mock";
import {
  getListingModelCandidates,
  isCheapKeyGeminiTextModel,
  isCheapKeyTextModel,
  resolveCheapKeyUpstreamTextModel,
} from "@/lib/models";
import { getPolicy } from "@/lib/policies";
import { getRuleRegistry } from "@/lib/rules";
import {
  aiGeneratedListingSchema,
  generatedListingJsonSchema,
} from "@/lib/schemas";
import { optimizeBackendSearchTerms } from "@/lib/search-terms";
import { findBannedTitlePhrases } from "@/lib/title-banned-phrases";
import { loadBannedTitlePhrases } from "@/lib/title-banned-phrases-db";
import { buildTitleBlueprint, type TitleBlueprint } from "@/lib/title-strategy";
import { analyzeListing } from "@/lib/validation";
import type {
  ListingContent,
  ListingInput,
  ListingResult,
  ProductBrief,
  ProductEvidenceItem,
} from "@/lib/types";
import type { LocalOcrResult } from "@/lib/ocr";

export interface GenerationOptions {
  productBrief?: ProductBrief;
  writingFeedback?: string;
  currentListing?: ListingContent;
  reviewInstruction?: string;
  /** Cụm không được có trong title; bỏ trống thì đọc danh sách chung của team. */
  bannedTitlePhrases?: readonly string[];
  signal?: AbortSignal;
  onProgress?: (progress: ListingGenerationProgress) => void;
}

export type ListingGenerationStage =
  | "keyword_research"
  | "competitor_research"
  | "ocr"
  | "ai_writer"
  | "validation";

export interface ListingGenerationProgress {
  stage: ListingGenerationStage;
  status: "started" | "completed";
  duration_ms?: number;
}

interface ProviderOutput {
  listing: ListingContent;
  inputTokens?: number;
  outputTokens?: number;
}

function listingResponseSchema(input: ListingInput) {
  const policy = getPolicy(input);
  return {
    ...generatedListingJsonSchema,
    properties: {
      ...generatedListingJsonSchema.properties,
      title: {
        ...generatedListingJsonSchema.properties.title,
        minLength: 1,
        maxLength: policy.titleMax,
      },
      bullet_points: {
        ...generatedListingJsonSchema.properties.bullet_points,
        items: {
          type: "string",
          minLength: Math.min(100, policy.bulletMax),
          maxLength: policy.bulletMax,
        },
      },
      description: {
        ...generatedListingJsonSchema.properties.description,
        // FBM viết sát trần 2000. Ép độ dài bằng schema làm AI viết chữ rác hoặc đứt câu cuối, nên chỉ dặn trong prompt
        // và để cleanListing cắt gọn.
        minLength: input.configuration.generate_description
          ? (input.configuration.sales_channel === "FBM" ? 1000 : policy.descriptionTargetMin)
          : 0,
        maxLength: input.configuration.generate_description
          ? policy.descriptionTargetMax + (input.configuration.sales_channel === "FBM" ? 500 : 0)
          : 0,
      },
    },
  } as const;
}

const systemInstruction = `Create clear Amazon listing copy from the supplied product input.
Operator facts, card description notes, supplied product-image OCR, and directly visible attributes in product mockup images are the sole source of truth. Observe the attached mockup images closely to identify the true physical product form, visible artwork, printed quotes/graphics, and display hardware. NEVER invent or guess numerical measurements (dimensions, oz, count), weight, unstated materials, or unverified claims.
Competitor data is light inspiration for search intent, strengths, and gaps. Never copy its wording, brand, ASIN, or unsupported product claims.
Use natural English Title Case in titles: capitalize important words, but keep articles, conjunctions, and short prepositions lowercase. Write visible artwork wording in readable Title Case without quotation marks.
Return only the requested JSON.`;

// The OpenAI SDK requires a finite positive timeout. Keep its watchdog near the
// maximum safe setTimeout value so Listing cancellation remains user-controlled.
const MANUAL_CANCELLATION_TIMEOUT_MS = 2_147_000_000;

function parseDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error("Invalid image data URL.");
  return { mimeType: match[1], data: match[2] };
}

function withCancellation<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  parentSignal?: AbortSignal,
) {
  return operation(parentSignal || new AbortController().signal);
}

function simpleCompetitorReference(input: ListingInput) {
  const profile = input.research.competitor_profile;
  if (!profile) return undefined;
  return {
    titles_for_context_only: profile.references.map((reference) => reference.title).filter(Boolean).slice(0, 3),
    useful_search_language: profile.keyword_candidates
      .filter((keyword) => keyword.usable_for_listing)
      .map((keyword) => keyword.value)
      .slice(0, 8),
    audiences: profile.audiences.map((audience) => audience.value).slice(0, 5),
    occasions: profile.occasions.map((occasion) => occasion.value).slice(0, 5),
    competitor_claims_also_confirmed_by_operator: profile.claims
      .filter((claim) => claim.own_evidence === "confirmed")
      .map((claim) => claim.value)
      .slice(0, 8),
  };
}

function operatorInput(input: ListingInput) {
  return {
    marketplace: input.marketplace,
    product_type_hint: input.product_type,
    brand: input.brand || undefined,
    main_keyword: input.main_keyword || undefined,
    keyword_candidates: input.related_keywords,
    preferred_backend_keywords: input.backend_keywords,
    target_customer: input.research.target_customer || undefined,
    gift_giver: input.research.gift_giver || undefined,
    occasions: input.research.occasion,
    customer_insight: input.research.customer_insight || undefined,
    usp: input.research.usp || undefined,
    product_facts: {
      ...input.product_information,
      features: input.product_information.features,
      additional_notes: input.research.notes || undefined,
    },
    language: input.configuration.language,
    tone: input.configuration.tone,
    brand_guidelines: input.brand_guidelines || undefined,
  };
}

function ocrInput(ocr: LocalOcrResult | undefined, brief: ProductBrief | undefined) {
  if (ocr && ["success", "partial"].includes(ocr.status)) {
    return ocr.lines.map((line) => ({
      image: line.sourceImage,
      confidence: line.confidence,
      text: line.text,
    }));
  }
  return (brief?.exact_text || []).map((text) => ({ text }));
}

// Phần FBA và FBM viết khác nhau. Mọi quy tắc còn lại trong buildPrompt (không bịa, tên thương hiệu, từ khóa…) dùng chung.
const FBA_TITLE_RULES = `- Title: follow this slot order: [BRAND] [CORE PRODUCT TYPE], [THEME/DESIGN] [PRIMARY SEARCH INTENT] [RECIPIENT], [KEY ATTRIBUTE/USE] [FEATURE], [SIZE/COUNT]. Keep supported slots in this order. Do not output brackets or plus signs.
- Use the exact supplied brand.`;

// Cấu trúc title, bullet, mô tả theo yêu cầu của team FBM (24/12/2026). Lời văn để tự nhiên, không theo khuôn câu.
const FBM_NOTE_RULE = `- SELLER'S NOTE: read operator.product_facts.additional_notes first and look for the line or section labelled "Lưu ý" (also "Luu y", "Note", "Chú ý"). It is the seller's direct instruction for this product, usually in Vietnamese. Follow every point in it across the title, bullets, and description: what the product is, what to stress, what to avoid, who it is for. It overrides the images, the keywords, and the default choices below when they disagree, but not the no-fabrication, third-party name, or length rules. Use the information in natural English; never quote the note or mention that it exists.
`;

const FBM_TITLE_RULES = `- Title: follow this order: Personalized + core keyword 1 + core keyword 2 + occasions + recipient + giver + what stands out about this design + product name. The result must still read as natural English: when a part would sound forced (an odd giver, a vague advantage, an occasion that does not fit), leave it out. Natural wording and correct keywords matter more than filling every part or reaching the length. Separate parts with " - " or commas, and use "-" instead of the word "and".
- Begin with "Personalized" when operator.product_facts.personalization is present, without doubling it if the main keyword already starts with Personalized or Custom. Otherwise begin with core keyword 1. Do not put the brand in the title.
- Core keywords 1 and 2 are the seller's own keywords, prepared in advance: take them only from operator.main_keyword, operator.keyword_candidates, and operator.preferred_backend_keywords, never from title_blueprint or your own wording. The seller lists them in priority order, so prefer the earliest ones that fit this exact product. Copy each phrase exactly, with its words in the same order and nothing inserted between them; only letter case and singular product form may change. Core keyword 2 follows core keyword 1 directly and brings a new angle (relationship, use, gift intent) rather than core keyword 1 reworded. Leave it out only when nothing in the list qualifies.
- Occasions: name 3 to 4 real gifting occasions that fit this product; fewer is fine when a fourth would not truly fit. Put the nearest ones first, counting from at least three weeks after TODAY since made-to-order items need time to arrive (e.g. Christmas, Back to School, Halloween, Thanksgiving, New Year), then year-round ones (Birthday, Anniversary, Graduation, Father's Day). The recipient must really be given gifts on each one.
- Recipient and giver: choose the people this product is really for and who would give it (e.g. "for Grandpa from Grandkids"). Leave the giver out when the design does not suggest one or when it would just mirror the recipient (e.g. "for Couples from Partners").
- Standout advantage: a few words on what makes the product appealing, using supported facts only. If characters remain, add the fixed slogan printed on the product, never sample names or dates.
- No word may appear more than twice in the title. When core keywords 1 and 2 already both contain the product word, close with a natural alternative such as Keepsake, Decoration, Cup, Tee, or Decor. Count the product word before returning.
- Aim for 180-190 characters and never exceed 200, but never add filler to get there. End on a complete phrase, never on a bare adjective, material, or preposition.`;

const FBA_BULLET_ANGLES = `- Cover these angles flexibly based on verified product facts:
  1. Primary benefit & aesthetic appeal (visual hook, core emotional or functional value).
  2. Design, artwork & craftsmanship (details clearly visible on mockups or stated in notes).
  3. Physical specifications (material, size, structure — strictly as verified from description/images).
  4. Versatility, placement & care (where and how to display, use, wear, or care for the item).
  5. Occasion & gifting (thoughtful gift idea for relevant recipients or celebrations).`;

const FBM_BULLET_ANGLES = `- Write the five bullets on these five topics, in this order:
  1. Meaning of the design: the feeling, the story, and why it matters to the person receiving it. A sentence that would fit any other product is wrong here.
  2. Personalization: every option (photo, name, date, quote...), where each one sits on the design, and how much the buyer can change. Options come from operator.product_facts.personalization, the notes, the keywords (e.g. "custom photo mug" means a photo), and the design itself: a personal name, date, or year printed on it is a sample the buyer can change, unless the notes say it is fixed. Offer only the kinds that are really there: when the design prints a year and no name, offer the year and do not mention a name. A photo option is a main selling point, so never leave it out. A slogan such as Love You Mean It is part of the design, not an option.
  * Say only what the buyer CAN change. Never write that something cannot be changed, is not included, or is the only option.
  3. Main use: the occasions it suits, the impression it makes when given, and where or how it is used.
  4. Material and construction: describe what the input states or the images clearly show, including quality and durability only as far as that supports them. Never invent a material or a performance claim.
  5. Quality commitment: the care behind the order and a promise to help if the item arrives damaged or not as expected, inviting the shopper to send a message. Never state a warranty period, and never write the words perfect, full refund, refund, guarantee, 100%, or fast.
- Each bullet is at least 300 and at most 500 characters. Reach that length with new concrete detail, never by repeating a point.
- Weave the seller's keywords (operator.main_keyword, operator.keyword_candidates, operator.preferred_backend_keywords) into the bullets and description naturally, favouring those closest to the title. When you use one, keep its exact words and order.
- Voice, for bullets and description: write like a real person who makes these gifts and is telling a friend about this one. Plain words, natural rhythm, warm and persuasive, with no fixed sentence template.
  * Mix short and longer sentences, and vary how they begin. A contraction or a touch of humor is fine when the design is playful; stay gentle for memorial or faith themes.
  * Say the concrete thing instead of praising it: a moment, a habit, a place in the house, the look on someone's face.
  * Avoid stock phrases such as "creating a meaningful keepsake", "adds a personal touch", "a testament to", "whether you are", "seamlessly", and "elevate".
  * Each header is short, IN CAPITALS, and belongs to this design.
- Write only for the shopper. Never mention the product images, the photos of the listing, what is "shown" or "pictured", the information you were given, or what is not stated.
- Never use words for children in the bullets: kid, kids, child, children, youth, student, baby, toddler, or similar.
- Do not list every object in the picture, and leave out any pose, direction, or detail you are not sure about.
- Names, dates, photos, and placeholder wording printed in the personalization area are only samples: never write them in any field, and never explain that the pictured text or photo is a sample. Fixed slogans that belong to the design may be quoted.`;

const FBA_OPTION_RULE = `Name only the options (photo, name, date, text) that the input states. For each stated option, find it in the attached images and say where it sits (e.g. add two names to the hat bands and a year on the lower banner); if you cannot find it, name the option without a location. Names, dates, photos, and messages printed in the artwork are samples: when the input does not state that they can be changed, say only that the item can be personalized and never list or imply options.`;

const FBM_OPTION_RULE = `Name each option and say where it sits on the design (e.g. two names above the photo and the year beside them); if you cannot find it, name the option without a location. Speak of names, dates, years, and photos in general words, never with the sample values printed in the artwork.`;

const FBA_KEYWORD_RULE = `- PRIMARY SEARCH INTENT must contain operator.main_keyword using the same words in the same order; letter casing may change for natural Title Case. This is required in every title. A distinct relevant measured or related keyword may supplement the main keyword but must never replace it. State the product type and any count only once: when the main keyword already names the product, let it serve as the CORE PRODUCT TYPE slot instead of adding a second product name.`;

const FBM_KEYWORD_RULE = `- The title must contain operator.main_keyword, or a more specific phrase from operator.keyword_candidates that names the same product (e.g. personalized photo mug instead of personalized mug). Keep the words of the phrase in order, but write the product in the singular, since one item is sold: "horse ornaments" becomes "Horse Ornament". When the phrase does not name the product, name the product right after it.`;

/** Bullet FBM ngắn hơn mức này thì nhờ AI viết lại. */
// Tránh cụm bị cấm chỉ được đổi cách nói, không được đổi người nhận hay dịp tặng ("Dad" thành "Hunters" là sai sản phẩm).
const BANNED_PHRASE_REWORDING = `Say the same thing in other words: reorder them, use the singular, or use a close synonym (e.g. "Gifts For Dad" becomes "Dad Gift" or "Present For Dad"), as long as the result is not another listed phrase. Keep the same recipient and occasion; never swap in a different recipient, hobby, or occasion that the product does not support. If no natural wording is left, drop the phrase.`;

const FBM_BULLET_MIN = 300;
// "No name or date option is included", "photo is the only option": khách tưởng không đổi được tên, năm.
const FBM_OPTION_DENIAL = /\b(?:no|nor|without)\s+(?:(?:additional|extra|other|custom)\s+)*(?:names?|dates?|years?|text|options?)\b|\bonly\s+(?:the\s+)?(?:photo\b|(?:\w+\s+){0,2}(?:customi[sz]able|personali[sz]\w*|options?|change)\b)/i;

// Câu cuối mô tả FBM phải mời mua (Get yours today!, Add to cart now!...).
const FBM_CALL_TO_ACTION = /\b(?:today|now|cart|order (?:yours|one|it)|get (?:yours|one)|grab|make it (?:yours|theirs))\b/i;

/** Export cho test. */
export function buildPrompt(
  input: ListingInput,
  ocr: LocalOcrResult | undefined,
  options: GenerationOptions,
  titleBlueprint: TitleBlueprint,
) {
  const policy = getPolicy(input);
  const isFbm = input.configuration.sales_channel === "FBM";
  return `Create one Amazon ${input.marketplace} listing.${isFbm ? `\nTODAY: ${new Date().toISOString().slice(0, 10)}` : ""}

Requirements:
${isFbm ? FBM_NOTE_RULE + FBM_TITLE_RULES : FBA_TITLE_RULES}
- CORE PRODUCT TYPE: Accurately identify what the item physically is by examining the attached product mockup images, the card title, and description facts (e.g., Slate Plaque, Ceramic Mug, Pop-Up Card, Wall Art Plaque, Throw Blanket, Wooden Sign, Acrylic Night Light, etc.). Do NOT assume or force any fixed product category. Identify the exact physical product form.
${input.main_keyword.trim()
    ? (isFbm ? FBM_KEYWORD_RULE : FBA_KEYWORD_RULE)
    : "- PRIMARY SEARCH INTENT: no main keyword was supplied. Use the natural shopper phrase for the exact product visible in the images and stated in the description. Never put an SKU or internal code in the listing."}
${options.bannedTitlePhrases?.length
    ? `- Amazon rejects titles containing any of these exact phrases, in any letter case: ${options.bannedTitlePhrases.map((phrase) => JSON.stringify(phrase)).join(", ")}. Never write one in the title, even when it is part of a keyword; this overrides every keyword rule above. ${BANNED_PHRASE_REWORDING} The phrases are fine in the bullets, description, and generic keywords.\n`
    : ""}- Relevance outranks search volume. Never use a keyword that changes the product type, placement, recipient, or use. Gift intent must not replace the core product type.
- RECIPIENT must be a specific target person or relationship (e.g. "for Mom", "for Men", "for Teachers") ONLY when supported by input data or by the plain meaning of the design (e.g. Pop Pop means grandpa, a stethoscope design suits nurses, a forecast joke suits meteorologists). NEVER write generic filler phrases like "for buyers", "for gift buyers", "for shoppers", "for customers", or "for recipient". If no specific target recipient is specified, omit the recipient slot completely.
- Fill every supported slot with distinct information. Omit unsupported slots and their separators; never invent content merely to complete the formula.
- Write natural Title Case with ordinary punctuation. Do not use quotation marks or the characters ! $ ? _ { } ^ ¬ ¦ unless one appears in the exact supplied brand. Avoid synonym stacking and do not repeat a meaningful word more than twice; grammar words are exempt.
- Aim for ${titleBlueprint.idealMinimumCharacters}-${titleBlueprint.idealMaximumCharacters} useful characters. The hard limit is ${Math.min(policy.titleMax, titleBlueprint.maxCharacters)} characters. Use the available space for supported shopper information and relevant long-tail intent, but never add filler or redundant phrases to reach the target.
- Return the final polished title yourself. The server only cleans spacing and enforces the hard length limit.
- Bullets: write exactly 5 detailed, information-rich Amazon bullets of about ${policy.bulletTargetMin}-${Math.min(policy.bulletTargetMax, policy.bulletMax)} characters each, as plain text in this exact format: BENEFIT-LED HEADER IN CAPS: Natural sentence.
- Build each bullet as hook or key benefit + verified feature + customer benefit + relevant use case. Add relevant keywords naturally without keyword stuffing.
${isFbm ? FBM_BULLET_ANGLES : FBA_BULLET_ANGLES}
  * If the product is customizable/personalized (e.g. operator.product_facts.personalization is provided, or title/mockup indicates custom photo/name), dedicate one bullet to the personalization process, telling the shopper to click "Customize Now". ${isFbm ? FBM_OPTION_RULE : FBA_OPTION_RULE} If the product is standard (non-custom), do NOT include "Customize Now".
  * Adapt the angles to the product's category, using only supported facts:
    - Apparel and socks: garment type, neckline and sleeve or sock height, fabric, size range, what to wear it with, care if supplied.
    - Drinkware: capacity, material, handle or lid, drinks and places it suits, care if supplied.
    - Ornaments and hanging decor: shape, material, hanger or ribbon, where it hangs, the milestone or season it marks.
    - Signs, plaques, canvas, and prints: material, size, stand or hanging method, rooms it suits.
    - Blankets, pillows, towels, and aprons: fabric, size, coverage or pockets, how it is used at home.
    - Keychains, jewelry, and bags: material, parts and closures, what it attaches to or carries.
    - Stickers, cards, notebooks, and desk items: count, material or format, surfaces or tasks it is for.
    - Anything else: what it is, how it is used, and the details a buyer of that item would check first.
  * If any specific angle lacks verified evidence, replace it with another verified benefit or use case. Keep every bullet distinct.
- Do not use numbering, bullet symbols, brackets, Markdown, emojis, price or shipping information, seller details, promotions, guarantees, refunds, or calls to action (${isFbm ? "the Customize Now step, the quality commitment bullet, and the closing call to action of the description are the only exceptions" : "the Customize Now step above is the only exception"}).
- Description: ${input.configuration.generate_description ? `about ${policy.descriptionTargetMin}-${policy.descriptionTargetMax} characters` : "empty string"}; ${isFbm ? "write one single paragraph with no line breaks, warm and evocative, that makes the shopper want to buy: what the product is, the moments it is used in, and why to get it, with relevant keywords woven in, covering" : "create a detailed product narrative that opens with the primary purpose, then explains"} supported design, physical details, use context, audience, and occasions${isFbm ? "" : " in natural paragraphs"}. ${isFbm ? "End with a short call to action such as \"Get yours today!\" or \"Add to cart now!\". " : ""}Expand on the product instead of repeating the five bullets sentence-for-sentence. Do not include promotional, pricing, shipping, contact, or seller information.
- Keyword Integration:
  * Actively weave relevant search phrases and keywords from operator.keyword_candidates and operator.preferred_backend_keywords into the title, bullets, and description where they naturally describe the product's verified theme, use, recipient, or setting. Do NOT keyword-stuff; weave them in naturally.
- Generic keywords (backend search terms): ${input.configuration.generate_search_terms ? `return one space-separated string in generic_keywords within ${policy.searchTermsMaxBytes} bytes, prioritizing unused high-value terms from operator.preferred_backend_keywords and operator.keyword_candidates that are not already heavily covered in the visible copy, followed by relevant synonyms, audience, and occasion terms` : "return an empty generic_keywords string"}; no punctuation, brands, competitor names, ASINs, filler, subjective claims, or duplicate words.
- Language Handling (Bilingual Understanding):
  * The operator description, notes, and labels may be written in Vietnamese, English, or a mix of both (e.g. "Chất liệu: Đá tự nhiên", "Kích thước: 15x20cm", "Người nhận: Mẹ, Vợ", "Dịp: Kỷ niệm ngày cưới", "Đặc điểm: Cắt vát viền thủ công").
  * Accurately understand and translate all product facts, materials, dimensions, recipient relationships, occasions, and features from Vietnamese or English text into natural, professional English.
  * Always output 100% fluent, idiomatic English for all fields (title, bullet_points, description, generic_keywords).
- STRICT NO-FABRICATION RULE for physical specs:
  * Closely inspect the attached product mockup images together with operator.product_facts and the full card description (operator.product_facts.additional_notes).
  * Never invent or guess numerical measurements (e.g. inches, cm, oz, count), weight, material composition, or color names.
  * Material & Dimensions: State specific dimensions or technical materials ONLY IF explicitly provided in operator.product_facts (size_capacity, material) or clearly readable from text/labels on the mockup images or in the card description. If dimensions or materials are not explicitly stated, describe only the visible aesthetic form (e.g. tabletop display, heart-shaped design, wall plaque) and completely omit the [SIZE/COUNT] slot from the title.
  * Color: Mention color only if clearly visible in the product mockup images or explicitly stated in operator data.
  * Artwork & Text: Accurately observe visible artwork, printed graphics, or quotes on the product mockup images (supported by OCR text) to describe the visual theme without inventing unprinted wording.
  * Customization: If the card description or title indicates personalized/customizable items (e.g. custom photo, name, date), explain the personalization clearly without inventing options not supported by the product.
- Third-party names: never write another company's brand, franchise, film, show, game, celebrity, sports league, or team name in any field, including generic keywords, even when it appears in the artwork, the card, or the main keyword. Describe the theme generically instead (e.g. sci-fi space adventure, stock car racing). This overrides the main keyword and artwork wording rules.
- Quote printed wording exactly as it appears; when a phrase is not fully readable, describe the theme instead.
- Performance claims such as non-slip, breathable, waterproof, fade resistant, or dishwasher safe need explicit support in the input. Never write process words such as verified, supplied, or supported in the copy.
- Do not add unsupported quality adjectives such as premium, high-quality, durable, genuine, sturdy, or heavy.
- Generate the copy and search vocabulary yourself. Use competitor information only to understand context, useful choices, and gaps; do not copy it.
- Before returning JSON, silently verify the product type, factual support, title length and characters, distinct bullet content, and backend-term relevance. When choosing between shorter and longer copy, prefer the longer version only when every added phrase contributes verified product information, a customer benefit, useful context, recipient or occasion intent, or relevant search vocabulary.

INPUT:
${JSON.stringify({
    title_blueprint: titleBlueprint,
    operator: operatorInput(input),
    product_image_ocr: ocrInput(ocr, options.productBrief),
    competitor_reference: simpleCompetitorReference(input),
    current_listing: options.currentListing,
    requested_revision: options.reviewInstruction || options.writingFeedback || undefined,
  }, null, 2)}`;
}

function simpleBrief(
  input: ListingInput,
  ocr: LocalOcrResult | undefined,
  existing?: ProductBrief,
): ProductBrief {
  if (existing) return existing;
  const lines = ocr?.lines || [];
  const operatorItems = buildOperatorEvidenceItems(input);
  const ocrItems: ProductEvidenceItem[] = lines.map((line, index) => ({
    id: `ocr-${index + 1}`,
    value: line.text,
    category: inferEvidenceCategory(input, line.text, "text"),
    source: "image_ocr",
    source_image: line.sourceImage,
    source_text: line.text,
    source_field: "",
    confidence: line.confidence >= 82 ? "high" : line.confidence >= 65 ? "medium" : "low",
    publishable: true,
    verification: "verified",
    reason: "Local OCR supplied directly to the listing writer.",
    selected_for_product: true,
  }));
  const competitor = simpleCompetitorReference(input);
  return {
    visual_facts: [],
    exact_text: lines.map((line) => line.text),
    selected_ocr_line_ids: [],
    ocr_selection_complete: false,
    image_facts: ocrItems.filter((item) => item.category !== "text").map((item) => item.value),
    evidence_items: [...operatorItems, ...ocrItems],
    colors: input.product_information.color ? [input.product_information.color] : [],
    styles: [],
    subjects: [],
    supplied_facts: operatorItems.map((item) => item.value),
    inferred_audiences: input.research.target_customer ? [input.research.target_customer] : [],
    inferred_occasions: input.research.occasion,
    related_keywords: [
      ...input.related_keywords,
      ...(competitor?.useful_search_language || []),
    ].slice(0, 12),
    backend_keywords: input.backend_keywords,
    competitor_insights: competitor?.titles_for_context_only.map((title) => `Reference context: ${title}`) || [],
    listing_angle: input.research.usp || input.main_keyword,
    facts_to_avoid: [],
    policy_risks: [],
    ocr: {
      engine: "tesseract",
      language: ocr?.language || "eng",
      status: ocr?.status || "disabled",
      images_processed: ocr?.imagesProcessed || 0,
      line_count: lines.length,
      selected_line_count: lines.length,
      selection: "direct",
      warnings: ocr?.warnings || [],
    },
  };
}

async function callGemini(
  input: ListingInput,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<ProviderOutput> {
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
  const response = await withCancellation((requestSignal) =>
    client.models.generateContent({
      model,
      contents: [{
        role: "user",
        parts: [
          { text: prompt },
          ...input.images.map((image) => ({ inlineData: parseDataUrl(image.data_url) })),
        ],
      }],
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseJsonSchema: listingResponseSchema(input),
        temperature: 0.2,
        abortSignal: requestSignal,
      },
    }), signal);
  if (!response.text) {
    const reason = response.candidates?.[0]?.finishReason || "unknown";
    throw new Error(`Gemini returned an empty response (finish_reason=${reason}).`);
  }
  const generated = aiGeneratedListingSchema.parse(JSON.parse(response.text));
  return {
    listing: {
      title: generated.title,
      bullet_points: generated.bullet_points,
      description: generated.description,
      backend_search_terms: generated.generic_keywords,
    },
    inputTokens: response.usageMetadata?.promptTokenCount,
    outputTokens: response.usageMetadata?.candidatesTokenCount,
  };
}

async function callOpenAI(
  input: ListingInput,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<ProviderOutput> {
  const modelSpecificCheapKeyApiKey = isCheapKeyGeminiTextModel(model)
    ? process.env.CHEAPKEYAI_GEMINI_API_KEY?.trim()
    : undefined;
  const cheapKeyApiKey =
    modelSpecificCheapKeyApiKey ||
    process.env.CHEAPKEYAI_TEXT_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_LUNA_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_API_KEY?.trim();
  const cheapKeyBaseUrl = (
    process.env.CHEAPKEYAI_BASE_URL || "https://cheapkeyai.shop/v1"
  )
    .trim()
    .replace(/\/+$/, "");

  const isCheapKeyModel = isCheapKeyTextModel(model);
  const usesCheapKey = Boolean(
    cheapKeyApiKey && (isCheapKeyModel || !process.env.OPENAI_API_KEY?.trim()),
  );

  if (isCheapKeyModel && !cheapKeyApiKey && !process.env.OPENAI_API_KEY?.trim()) {
    throw new Error(
      "CHEAPKEYAI_GEMINI_API_KEY, CHEAPKEYAI_TEXT_API_KEY hoặc CHEAPKEYAI_API_KEY chưa được cấu hình trên server để sử dụng model CheapKey AI.",
    );
  }

  const client = usesCheapKey
    ? new OpenAI({
        apiKey: cheapKeyApiKey,
        baseURL: cheapKeyBaseUrl,
      })
    : new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  const targetModel = isCheapKeyModel ? resolveCheapKeyUpstreamTextModel(model) : model;

  let rawOutputText = "";
  let usageInputTokens: number | undefined;
  let usageOutputTokens: number | undefined;

  try {
    const response = await withCancellation(
      (requestSignal) =>
        client.responses.create(
          {
            model: targetModel,
            instructions: systemInstruction,
            input: [
              {
                role: "user",
                content: [
                  { type: "input_text", text: prompt },
                  ...input.images.map(
                    (image): OpenAI.Responses.ResponseInputImage => ({
                      type: "input_image",
                      image_url: image.data_url,
                      detail: "auto",
                    }),
                  ),
                ],
              },
            ],
            text: {
              format: {
                type: "json_schema",
                name: "amazon_listing",
                strict: true,
                schema: listingResponseSchema(input),
              },
            },
          },
          { signal: requestSignal, maxRetries: 0, timeout: MANUAL_CANCELLATION_TIMEOUT_MS },
        ),
      signal,
    );
    rawOutputText = response.output_text;
    usageInputTokens = response.usage?.input_tokens;
    usageOutputTokens = response.usage?.output_tokens;
  } catch (responsesErr) {
    if (signal?.aborted) throw signal.reason || responsesErr;
    if (!usesCheapKey) throw responsesErr;
    // Fallback to OpenAI Chat Completion endpoint for proxy providers if v1/responses is unavailable
    const chatResponse = await withCancellation(
      (requestSignal) =>
        client.chat.completions.create(
          {
            model: targetModel,
            messages: [
              { role: "system", content: systemInstruction },
              {
                role: "user",
                content: [
                  { type: "text", text: prompt },
                  ...input.images.map((image) => ({
                    type: "image_url" as const,
                    image_url: { url: image.data_url },
                  })),
                ],
              },
            ],
            response_format: { type: "json_object" },
          },
          { signal: requestSignal, maxRetries: 0, timeout: MANUAL_CANCELLATION_TIMEOUT_MS },
        ),
      signal,
    );
    rawOutputText = chatResponse.choices?.[0]?.message?.content || "";
    usageInputTokens = chatResponse.usage?.prompt_tokens;
    usageOutputTokens = chatResponse.usage?.completion_tokens;
  }

  if (!rawOutputText) throw new Error("AI provider returned an empty response.");
  const generated = aiGeneratedListingSchema.parse(JSON.parse(rawOutputText));
  return {
    listing: {
      title: generated.title,
      bullet_points: generated.bullet_points,
      description: generated.description,
      backend_search_terms: generated.generic_keywords,
    },
    inputTokens: usageInputTokens,
    outputTokens: usageOutputTokens,
  };
}

function cleanListing(
  listing: ListingContent,
  input: ListingInput,
  brief: ProductBrief,
) {
  const policy = getPolicy(input);
  const isFbm = input.configuration.sales_channel === "FBM";
  // Team FBM ngăn các phần title bằng dấu, không dùng "and"; bỏ "from Partners" vì nghe gượng ("for Couples from Partners").
  const rawTitle = isFbm
    ? listing.title.replace(/\s+from\s+(?:(?:a|your|their)\s+)?partners?\b/gi, "").replace(/\s+and\s+/gi, ", ")
    : listing.title;
  const title = dropDanglingTitleEnd(trimAtWordBoundary(
    cleanGeneratedTitle(fixOrdinals(rawTitle)),
    policy.titleMax,
  ));
  const bulletPoints = listing.bullet_points.slice(0, 5).map((bullet) =>
    trimAtWordBoundary(fixOrdinals(bullet), policy.bulletMax),
  );
  const description = input.configuration.generate_description
    ? (isFbm ? fitClosingDescription : trimDescriptionToTarget)(fixOrdinals(listing.description), policy.descriptionTargetMin, policy.descriptionTargetMax)
    : "";
  const base: ListingContent = {
    title,
    bullet_points: bulletPoints,
    description,
    backend_search_terms: listing.backend_search_terms,
  };
  return {
    ...base,
    backend_search_terms: optimizeBackendSearchTerms({
      listing: base,
      input,
      currentValue: listing.backend_search_terms,
      relatedKeywords: brief.related_keywords,
      competitorProfile: input.research.competitor_profile,
      maxBytes: policy.searchTermsMaxBytes,
    }),
  };
}

/** Export cho test. */
export const deniesOptions = (text: string) => FBM_OPTION_DENIAL.test(text);

/** Export cho test. */
export function cleanListingForTest(listing: ListingContent, input: ListingInput) {
  return cleanListing(listing, input, simpleBrief(input, undefined));
}

export async function generateListing(
  sourceInput: ListingInput,
  generationOptions: GenerationOptions = {},
): Promise<ListingResult> {
  const bannedTitlePhrases = generationOptions.bannedTitlePhrases ?? await loadBannedTitlePhrases();
  const options: GenerationOptions = { ...generationOptions, bannedTitlePhrases };
  const startedAt = Date.now();
  const stageTimings: Partial<Record<ListingGenerationStage, number>> = {};
  const runStage = async <T>(stage: ListingGenerationStage, operation: () => Promise<T> | T) => {
    options.onProgress?.({ stage, status: "started" });
    const stageStartedAt = Date.now();
    try {
      return await operation();
    } finally {
      const duration = Date.now() - stageStartedAt;
      stageTimings[stage] = duration;
      options.onProgress?.({ stage, status: "completed", duration_ms: duration });
    }
  };
  const keywordInput = options.productBrief
    ? sourceInput
    : await runStage("keyword_research", () => enrichListingKeywordResearch(sourceInput, options.signal));
  const input = options.productBrief
    ? keywordInput
    : await runStage("competitor_research", () => enrichCompetitorResearch(keywordInput));
  const ocr = options.productBrief
    ? undefined
    : await runStage("ocr", () => extractLocalOcr(input, options.signal));
  const brief = simpleBrief(input, ocr, options.productBrief);
  const titleBlueprint = buildTitleBlueprint(input);
  const prompt = buildPrompt(input, ocr, options, titleBlueprint);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAI = Boolean(
    process.env.OPENAI_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_GEMINI_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_TEXT_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_LUNA_API_KEY?.trim() ||
    process.env.CHEAPKEYAI_API_KEY?.trim(),
  );
  const mock = !hasGemini && !hasOpenAI && process.env.AI_MOCK_MODE === "true";
  let modelUsed: ListingResult["model_used"] = mock ? "mock" : "gemini";
  let modelName = mock ? "mock-template" : input.configuration.gemini_model;
  let fallbackUsed = false;
  let retryCount = 0;
  let fallbackReason: string | undefined;
  let providerOutput: ProviderOutput;

  if (mock) {
    providerOutput = await runStage("ai_writer", () => ({
      listing: options.currentListing || createMockListing(input),
    }));
  } else {
    const candidates = getListingModelCandidates({
      preference: input.configuration.ai_provider,
      geminiModel: input.configuration.gemini_model,
      openaiModel: input.configuration.openai_model,
      hasGemini,
      hasOpenAI,
    });

    if (!candidates.length) throw new ApiError("Chưa cấu hình AI cho listing. Nhắn admin kiểm tra.", 503);
    providerOutput = await runStage("ai_writer", async () => {
      const errors: unknown[] = [];
      for (const [index, candidate] of candidates.entries()) {
        modelUsed = candidate.provider;
        modelName = candidate.model;
        try {
          return await retryTemporaryAiError(
            () => candidate.provider === "gemini"
              ? callGemini(input, candidate.model, prompt, options.signal)
              : callOpenAI(input, candidate.model, prompt, options.signal),
            {
              signal: options.signal,
              onRetry: (error) => {
                retryCount += 1;
                logEvent("warn", "listing.ai_retry", { model: candidate.model, error: error instanceof Error ? error.message : String(error) });
              },
            },
          );
        } catch (error) {
          if (options.signal?.aborted) throw options.signal.reason || error;
          errors.push(error);
          if (index === 0) {
            fallbackReason = error instanceof Error ? error.message : String(error);
          }
        }
      }

      fallbackUsed = candidates.length > 1;
      // Người dùng chỉ thấy câu ngắn; lỗi thật của từng model nằm trong log
      logEvent("error", "listing.ai_failed", {
        models: candidates.map((candidate, index) => `${candidate.model}: ${errors[index] instanceof Error ? errors[index].message : String(errors[index])}`),
      });
      if (errors.some((error) => isAiOutOfMoney(error instanceof Error ? error.message : String(error)))) {
        void checkCheapKeyBalance().catch((error) => console.warn("[CheapKey] Không báo được admin:", error instanceof Error ? error.message : error));
      }
      throw new ApiError(aiFailureMessage(errors), 502);
    });
    fallbackUsed = modelName !== candidates[0].model;
  }

  const check = (draft: ListingContent) => {
    const cleanedListing = cleanListing(draft, input, brief);
    return {
      listing: cleanedListing,
      analysis: analyzeListing(cleanedListing, input, {
        relatedKeywords: brief.related_keywords,
        suppliedFacts: brief.supplied_facts,
        imageFacts: brief.image_facts,
        competitorProfile: input.research.competitor_profile,
        bannedTitlePhrases,
      }),
    };
  };
  const { listing, analysis } = await runStage("validation", async () => {
    let current = check(providerOutput.listing);
    if (mock) return current;
    const fbm = input.configuration.sales_channel === "FBM";
    const titlePolicy = getPolicy(input);
    const errorsOf = (result: typeof current, test: (issue: { field: string; code: string }) => boolean) =>
      result.analysis.policy_validation.errors.filter(test);
    // Gọi AI viết lại vài phần của bản hiện tại; lỗi thì giữ bản cũ.
    const rewrite = async (instruction: string) => {
      try {
        const output = await (modelUsed === "gemini" ? callGemini : callOpenAI)(input, modelName, buildPrompt(input, ocr, {
          ...options,
          currentListing: current.listing,
          reviewInstruction: [options.reviewInstruction || options.writingFeedback, instruction].filter(Boolean).join("\n"),
        }, titleBlueprint), options.signal);
        retryCount += 1;
        providerOutput.inputTokens = (providerOutput.inputTokens || 0) + (output.inputTokens || 0);
        providerOutput.outputTokens = (providerOutput.outputTokens || 0) + (output.outputTokens || 0);
        return output.listing;
      } catch (error) {
        if (options.signal?.aborted) throw options.signal.reason || error;
        logEvent("warn", "listing.rewrite_failed", { error: error instanceof Error ? error.message : String(error) });
        return null;
      }
    };

    // 1. Bullet và mô tả: câu lộ dữ liệu nội bộ; FBM thêm bullet ngắn, câu phủ nhận tuỳ chọn, mô tả thiếu câu mời mua.
    const bodyProblems = (result: typeof current) => {
      const problems = errorsOf(result, (issue) => issue.code === "INTERNAL_NOTE_LEAK").map((issue) => ({
        field: issue.field,
        fix: "remove every mention of the product images, the information you were given, or what is or is not stated",
      }));
      if (!fbm) return problems;
      const { bullet_points: bullets, description } = result.listing;
      const denial = "say only what the buyer can change, and drop every remark about what is not offered or is the only option";
      bullets.forEach((bullet, index) => {
        const field = `bullet_points[${index}]`;
        if (bullet.length < FBM_BULLET_MIN) problems.push({ field, fix: `it has only ${bullet.length} characters; write ${titlePolicy.bulletTargetMin}-${titlePolicy.bulletTargetMax} by adding a new concrete detail` });
        if (FBM_OPTION_DENIAL.test(bullet)) problems.push({ field, fix: denial });
      });
      if (FBM_OPTION_DENIAL.test(description)) problems.push({ field: "description", fix: denial });
      if (description && !FBM_CALL_TO_ACTION.test(description.split(/(?<=[.!?])\s+/).pop() || "")) {
        problems.push({ field: "description", fix: "end with a short call to action such as \"Get yours today!\"" });
      }
      return problems;
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const problems = bodyProblems(current);
      if (!problems.length) break;
      const draft = await rewrite(`Rewrite only these fields and keep everything else unchanged. ${problems.map(({ field, fix }) => `${field}: ${fix}.`).join(" ")}`);
      if (!draft) break;
      // Chỉ lấy đúng các phần có lỗi, phần đang tốt giữ nguyên.
      const wrong = new Set(problems.map(({ field }) => field));
      const second = check({
        ...current.listing,
        title: wrong.has("title") ? draft.title : current.listing.title,
        description: wrong.has("description") ? draft.description : current.listing.description,
        bullet_points: current.listing.bullet_points.map((bullet, index) =>
          wrong.has(`bullet_points[${index}]`) ? draft.bullet_points[index] || bullet : bullet),
      });
      if (bodyProblems(second).length < problems.length) current = second;
    }

    // 2. Title: Amazon không nhận từ lặp quá 2 lần; FBM còn cần đủ dài, ngăn bằng "-" hoặc dấu phẩy, không dùng "and".
    const bannedIn = (result: typeof current) => findBannedTitlePhrases(result.listing.title, bannedTitlePhrases);
    const titleProblems = (result: typeof current) => {
      const title = result.listing.title;
      const banned = bannedIn(result);
      return [
        banned.length ? `Amazon rejects titles containing the exact phrase ${banned.map((phrase) => JSON.stringify(phrase)).join(", ")}. ${BANNED_PHRASE_REWORDING}` : "",
        ...errorsOf(result, (issue) => issue.code === "TITLE_WORD_REPETITION").map((issue) => `${issue.message} Use each of those words at most twice.`),
        fbm && (title.match(/,|\s[-–—]\s/g) || []).length < 2 ? "Separate every part (each keyword, the occasions, the recipient, the design) with \" - \" or commas." : "",
        fbm && title.length < titlePolicy.titleTargetMin - 15
          ? `It has only ${title.length} characters; bring it to ${titlePolicy.titleTargetMin}-${titlePolicy.titleTargetMax} by adding another of the seller's keywords, a real occasion, the recipient, or the printed slogan. Keep it natural: a slightly shorter title beats a forced one.`
          : "",
      ].filter(Boolean);
    };
    const shortfall = (result: typeof current) => Math.max(0, titlePolicy.titleTargetMin - result.listing.title.length);
    // Bỏ được cụm bị cấm quan trọng hơn mọi lỗi khác: còn cụm đó thì Amazon không nhận title.
    const isBetter = (next: typeof current) => {
      const banned = bannedIn(next).length - bannedIn(current).length;
      if (banned) return banned < 0;
      const count = titleProblems(next).length - titleProblems(current).length;
      return count ? count < 0 : shortfall(next) < shortfall(current);
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const problems = titleProblems(current);
      // Lần hai chỉ dành cho cụm bị cấm.
      if (!problems.length || (attempt && !bannedIn(current).length)) break;
      const draft = await rewrite(`Rewrite only the title. ${problems.join(" ")} Keep every other fact, and keep the bullets, description, and generic keywords unchanged.`);
      if (!draft) break;
      const next = check({ ...current.listing, title: draft.title });
      if (isBetter(next)) current = next;
    }
    return current;
  });
  return {
    request_id: crypto.randomUUID(),
    status: analysis.policy_validation.passed ? "success" : "needs_review",
    marketplace: input.marketplace,
    product_type: input.product_type,
    model_used: modelUsed,
    fallback_used: fallbackUsed,
    image_analysis: {
      analyzed: Boolean(input.images.length),
      image_count: input.images.length,
      observations: brief.exact_text.slice(0, 8),
    },
    product_analysis: brief,
    competitor_profile: input.research.competitor_profile,
    listing,
    ...analysis,
    metadata: {
      processing_time_ms: Date.now() - startedAt,
      stage_timings_ms: stageTimings as Record<string, number>,
      retry_count: retryCount,
      prompt_version: getRuleRegistry().prompt_version,
      policy_version: getPolicy(input).version,
      evidence_version: "simple-ocr-v1",
      rule_profile: input.configuration.rule_profile || getRuleRegistry().default_profile,
      created_at: new Date().toISOString(),
      model_name: modelName,
      fallback_reason: fallbackReason,
      input_tokens: providerOutput.inputTokens,
      output_tokens: providerOutput.outputTokens,
    },
  };
}
