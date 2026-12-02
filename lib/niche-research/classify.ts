// Phân loại ASIN theo ngách + phôi bằng model rẻ (đọc tiêu đề). Gửi theo lô, kèm danh sách ngách đã có
// để model dùng lại đúng tên (tránh "weightlifting" / "weight lifting" / "gym" thành 3 ngách).
import { createModelClient, resolveModelConfig, type ModelClient } from "../agent-core/model-gateway";
import { codexEnabled, codexFirstClient } from "./codex-client";
import {
  normalizeNiche,
  type AsinClassification,
  type DesignType,
  type OrnamentForm,
  type OrnamentMaterial,
  type ProductionType,
} from "./types";

const BATCH_SIZE = 40;

const MATERIALS: OrnamentMaterial[] = [
  "acrylic", "resin", "wooden", "ceramic", "porcelain", "glass", "metal", "fabric", "other", "unknown",
];
const FORMS: OrnamentForm[] = ["flat_2d", "layered_2d", "3d", "unknown"];
const PRODUCTIONS: ProductionType[] = ["pod", "manufactured", "unknown"];
const DESIGN_TYPES: DesignType[] = ["quote", "text", "art", "none", "unknown"];

function systemPrompt(productType: string) {
  return `You classify Amazon ${productType} listings for a seller doing niche research.
For each product title return:
- niche: the main THEME/subject of the design in 1-3 lowercase English words, as a seller would name the niche
  (e.g. "weight lifting", "raccoon", "pizza", "nail tech", "greece", "first christmas new citizen", "pickleball").
  Not the product type: never "${productType}", "ornament", "christmas", "2026", "gift", "personalized". Reuse a name from KNOWN NICHES
  when it is the same theme. Generic ornaments with no theme (plain balls, sets of baubles) → "generic".
- product_type: what the product actually is, 1-2 lowercase English words, singular (e.g. "ornament", "mug",
  "tumbler", "t-shirt", "sweatshirt", "blanket", "pillow", "gift basket", "keychain", "sign", "card"). Search results
  often contain other product types than the one searched — name the real one.
- niche_group: one of sport, food_drink, animal, job, hobby, travel_place, family_relationship, milestone,
  holiday_character, pop_culture, religion, medical, music, vehicle, home, generic, other.
- material: one of ${MATERIALS.join(", ")} (from the title; "wood"/"wooden" → wooden; cotton/polyester clothing,
  blankets, pillows → fabric; stainless steel tumblers → metal; paper cards/posters/canvas → other; unclear → unknown).
- form: flat_2d (flat cut/plain flat), layered_2d (multi-layer/2-layer/3D-look printed flat), 3d (sculpted/figurine/
  blown glass/resin figure), unknown.
- personalized: true if the title says personalized/custom/name.
- production: "pod" if it is a design printed/engraved/UV-printed/sublimated on a blank (acrylic, wood, ceramic,
  porcelain disc, aluminum/metal sheet, glass ball with printed design), typical of print-on-demand sellers;
  "manufactured" if it is a molded/sculpted resin figurine, mouth-blown or hand-painted glass, licensed character
  merchandise, a multi-piece ball set, or a famous brand collectible; "unknown" if unclear.
- design_type: what is printed/engraved on it. "quote" = a saying, pun or funny phrase (e.g. "Dear Santa, define
  good"); "text" = other words: names, years, "Class of 2026", "Our First Christmas", personalized text;
  "art" = an illustration/graphic/cartoon/character design printed on the blank; "none" = no printed design
  (sculpted figurine, plain or glitter ball, blown glass shape, LEGO/toy, plain wooden cutout); "unknown" if unclear.
  If several apply pick the main one (quote > text > art).
Answer ONLY a JSON array: [{"asin":"...","niche":"...","product_type":"...","niche_group":"...","material":"...","form":"...","personalized":false,"production":"pod","design_type":"art"}]`;
}

function normalizeProductType(raw: unknown): string | undefined {
  const v = String(raw ?? "").toLowerCase().replace(/[^a-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim();
  if (!v || v === "unknown") return undefined;
  // "ornaments" → "ornament", "mugs" → "mug" (không đụng "glass", "canvas", "dress")
  return v.replace(/(?<![aisu])s$/, "");
}

/** Bỏ tên phôi khỏi tên ngách ("fishing mug" → "fishing") khi model lỡ ghép vào. */
function stripProductType(niche: string, productType: string): string {
  const words = productType.toLowerCase().split(/[\s-]+/).filter((w) => w.length > 2);
  const kept = niche.split(" ").filter((w) => !words.some((p) => w === p || w === `${p}s`));
  return kept.join(" ").trim() || niche;
}

function parseJsonArray(content: string): unknown[] {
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

function pick<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  const v = String(value ?? "").toLowerCase().trim() as T;
  return allowed.includes(v) ? v : fallback;
}

function createClient(log: (message: string) => void): ModelClient {
  const api = createModelClient(
    resolveModelConfig("NICHE_RESEARCH", { model: "gemini-3.5-flash-lite", fallbackModel: "gemini-3.1-flash-lite" }),
  );
  // Máy quét bật NICHE_RESEARCH_USE_CODEX=1: dùng hạn mức Codex trước, hết thì API
  return codexEnabled() ? codexFirstClient(api, log) : api;
}

export async function classifyAsins(
  products: Array<{ asin: string; title: string }>,
  options: { client?: ModelClient; onProgress?: (message: string) => void; productType?: string } = {},
): Promise<Map<string, AsinClassification>> {
  const log = options.onProgress ?? (() => {});
  const client = options.client ?? createClient(log);
  const result = new Map<string, AsinClassification>();
  const knownNiches = new Set<string>();
  const productType = options.productType?.trim().toLowerCase() || "Christmas ornament";
  const prompt = systemPrompt(productType);

  for (let i = 0; i < products.length; i += BATCH_SIZE) {
    const batch = products.slice(i, i + BATCH_SIZE);
    const userContent =
      `KNOWN NICHES: ${Array.from(knownNiches).join(", ") || "(none yet)"}\n\nPRODUCTS:\n` +
      batch.map((p) => `${p.asin} | ${p.title}`).join("\n");

    let items: unknown[] = [];
    for (let attempt = 0; attempt < 2 && items.length === 0; attempt++) {
      try {
        const response = await client.complete({
          messages: [
            { role: "system", content: prompt },
            { role: "user", content: userContent },
          ],
          temperature: 0,
        });
        items = parseJsonArray(response.content);
      } catch (error) {
        log(`Phân loại lô ${i / BATCH_SIZE + 1} lỗi: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    for (const raw of items) {
      const item = raw as Record<string, unknown>;
      const asin = String(item.asin ?? "").toUpperCase();
      if (!batch.some((p) => p.asin === asin)) continue;
      const normalized = normalizeNiche(String(item.niche ?? ""));
      const niche = options.productType ? stripProductType(normalized, options.productType) : normalized;
      knownNiches.add(niche);
      result.set(asin, {
        asin,
        niche,
        nicheGroup: String(item.niche_group ?? "other").toLowerCase(),
        material: pick(item.material, MATERIALS, "unknown"),
        form: pick(item.form, FORMS, "unknown"),
        personalized: item.personalized === true,
        production: pick(item.production, PRODUCTIONS, "unknown"),
        designType: pick(item.design_type, DESIGN_TYPES, "unknown"),
        ...(normalizeProductType(item.product_type) ? { productType: normalizeProductType(item.product_type) } : {}),
      });
    }
    log(`Phân loại ngách: ${Math.min(i + BATCH_SIZE, products.length)}/${products.length} ASIN`);
  }
  return result;
}
