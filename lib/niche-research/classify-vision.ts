// Bước 2 của phân loại: cho AI xem ẢNH sản phẩm với những ASIN mà tiêu đề không đủ để kết luận
// (chưa rõ POD / design / phôi). Tiêu đề hay thiếu chất liệu và kiểu in, còn ảnh thì thấy ngay
// "acrylic in phẳng" hay "tượng resin đúc".
// Gọi thẳng OpenAI SDK (model-gateway chỉ nhận nội dung chữ) nhưng dùng chung cấu hình key/base URL.
import OpenAI from "openai";
import { resolveModelConfig } from "../agent-core/model-gateway";
import { runWithConcurrency } from "../run-with-concurrency";
import { recordAiUsage } from "./ai-usage";
import { normalizeProductType } from "./classify";
import { agyCliEnabled, agyCliVision } from "./agy-cli-client";
import { claudeCliEnabled, claudeCliVision } from "./claude-cli-client";
import { codexEnabled, codexFirstVision, withDownloadedImages } from "./codex-client";
import {
  isBigBrand,
  titleNamesProduct,
  type DesignType,
  type NicheResearchRow,
  type OrnamentForm,
  type OrnamentMaterial,
  type ProductionType,
} from "./types";

const BATCH_SIZE = 8;
const CONCURRENCY = 3;

const MATERIALS: OrnamentMaterial[] = [
  "acrylic", "resin", "wooden", "ceramic", "porcelain", "glass", "metal", "fabric", "other", "unknown",
];
const FORMS: OrnamentForm[] = ["flat_2d", "layered_2d", "3d", "unknown"];
const PRODUCTIONS: ProductionType[] = ["pod", "manufactured", "unknown"];
const DESIGN_TYPES: DesignType[] = ["quote", "text", "art", "none", "unknown"];

const promptFor = (productType: string) => `You see Amazon ${productType} product images, one per product, in the order listed.
For each product decide from the IMAGE (title is only a hint):
- product_type: what the product in the image actually is, 1-2 lowercase English words, singular (e.g. "ornament",
  "mug", "tumbler", "t-shirt", "blanket", "pillow", "spoon", "shovel", "necklace", "keychain", "sign", "gift basket").
  Search results mix many product types — name what you SEE, not what the search or title suggests; "unknown" if unclear.
- material: ${MATERIALS.join(", ")}
- form: flat_2d (flat printed/cut sheet), layered_2d (several stacked flat layers), 3d (sculpted, molded, blown), unknown
- production: "pod" if a design is printed/engraved/UV-printed/sublimated on a flat or simple standard blank (acrylic, wood,
  ceramic or porcelain disc, metal sheet, printed glass ball; mugs, tumblers; signs, plaques, posters, canvas, doormats,
  garden flags, keychains, phone cases, stickers, notebooks); "manufactured" if it is a sculpted/molded figurine, hand-blown
  or hand-painted glass shape, plush, licensed toy (LEGO etc.) or a set of plain baubles; "unknown" if you cannot tell.
  Clothing/textiles: "pod" ONLY for one design printed on a standard blank (plain t-shirt, hoodie, sweatshirt, tank,
  onesie, tote, pillow cover, blanket); "manufactured" for all-over/3D realistic prints on cut-and-sew garments
  (button-down/hawaiian shirts, pajama pants, leggings), knitted/woven patterns (sweaters, beanies), embroidery,
  rhinestones/sequins, masks/balaclavas, costumes and multi-packs.
  Socks: "pod" for one pair with a themed picture, pattern or saying on it (the seller prints socks); "manufactured" only for
  plain/basic socks and multi-pair packs.
- design_type: "quote" (a saying/pun/funny phrase is printed), "text" (names, years, short words), "art" (an
  illustration/graphic/cartoon printed), "none" (no printed design), "unknown".
Answer ONLY a JSON array: [{"asin":"...","product_type":"...","material":"...","form":"...","production":"...","design_type":"..."}]`;

export interface VisionVerdict {
  asin: string;
  material: OrnamentMaterial;
  form: OrnamentForm;
  production: ProductionType;
  designType: DesignType;
  /** Không có = ảnh không cho biết (unknown). */
  productType?: string;
}

/** Gửi một lô (ảnh + tiêu đề) tới model, trả về nội dung chữ. Test truyền bản giả. */
export type VisionCaller = (items: Array<{ asin: string; title: string; image: string }>) => Promise<string>;

function pick<T extends string>(value: unknown, allowed: T[]): T {
  const v = String(value ?? "").toLowerCase().trim() as T;
  return allowed.includes(v) ? v : ("unknown" as T);
}

/** Ảnh nhỏ cho AI xem: đổi hậu tố cỡ ảnh của Amazon (._AC_UL320_.jpg → ._AC_US300_.jpg). */
export function amazonThumbnail(url: string, size = 300) {
  return url.replace(/\._[A-Z0-9_,]+_\.(jpg|jpeg|png)$/i, `._AC_US${size}_.$1`);
}

function defaultCaller(productType: string, log: (message: string) => void): VisionCaller {
  const PROMPT = promptFor(productType);
  const config = resolveModelConfig("NICHE_RESEARCH", {
    model: "gemini-3.5-flash-lite",
    fallbackModel: "gemini-3.1-flash-lite",
  });
  const client = new OpenAI({ apiKey: config.apiKey, baseURL: config.baseURL, maxRetries: 1 });
  const ask = async (model: string, items: Array<{ asin: string; title: string; image: string }>) => {
    const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
      { type: "text", text: `${PROMPT}\n\nPRODUCTS:\n${items.map((it, i) => `${i + 1}. ${it.asin} | ${it.title}`).join("\n")}` },
      ...items.map((it) => ({ type: "image_url" as const, image_url: { url: amazonThumbnail(it.image) } })),
    ];
    // Luôn stream: gateway cheapkey làm mất xuống dòng ở phản hồi non-stream
    const stream = await client.chat.completions.create(
      {
        model,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0,
        messages: [{ role: "user", content }],
      },
      { signal: AbortSignal.timeout(config.timeoutMs) },
    );
    let text = "";
    let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
    for await (const chunk of stream) {
      text += chunk.choices?.[0]?.delta?.content ?? "";
      if (chunk.usage) usage = chunk.usage;
    }
    recordAiUsage(model, usage?.prompt_tokens ?? 0, usage?.completion_tokens ?? 0);
    if (!text.trim()) throw new Error("Model không trả về kết quả.");
    return text;
  };
  const api: VisionCaller = async (items) => {
    try {
      return await ask(config.model, items);
    } catch (error) {
      if (!config.fallbackModel) throw error;
      return ask(config.fallbackModel, items);
    }
  };
  // Máy quét bật Codex (NICHE_RESEARCH_USE_CODEX=1 hoặc file cờ): xem ảnh bằng Codex trước, lỗi thì API
  // Bật thêm CLI thì đứng giữa: Codex → Antigravity → Claude → API
  if (!codexEnabled()) return api;
  const small = (url: string) => amazonThumbnail(url);
  const withImages: Parameters<typeof claudeCliVision>[2] = (items, run) => withDownloadedImages(items, small, run);
  let next = api;
  let backup = "API";
  if (claudeCliEnabled()) {
    next = claudeCliVision(PROMPT, next, withImages, log);
    backup = `Claude/${backup}`;
  }
  if (agyCliEnabled()) {
    next = agyCliVision(PROMPT, next, withImages, log);
    backup = `Antigravity/${backup}`;
  }
  return codexFirstVision(PROMPT, next, small, log, backup);
}

export function parseVisionVerdicts(content: string, asins: string[]): VisionVerdict[] {
  const start = content.indexOf("[");
  const end = content.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(content.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((raw: Record<string, unknown>, index: number) => {
        const asin = String(raw.asin ?? "").toUpperCase().trim();
        // Model đôi khi chép sai 1 ký tự ASIN (B0DGQCKMKQ → B0DGQCKKQ): đủ số dòng thì khớp theo thứ tự
        return { raw, asin: asins.includes(asin) || parsed.length !== asins.length ? asin : asins[index] };
      })
      .map(({ raw, asin }) => ({
        asin,
        material: pick(raw.material, MATERIALS),
        form: pick(raw.form, FORMS),
        production: pick(raw.production, PRODUCTIONS),
        designType: pick(raw.design_type, DESIGN_TYPES),
        ...(normalizeProductType(raw.product_type) ? { productType: normalizeProductType(raw.product_type) } : {}),
      }))
      .filter((v) => asins.includes(v.asin));
  } catch {
    return [];
  }
}

/**
 * ASIN cần xem ảnh: có ảnh, không phải brand lớn, và tiêu đề chưa cho biết POD / design / chất liệu — hoặc tiêu đề
 * không nói sản phẩm là gì (loại sản phẩm AI ghi chỉ là đoán).
 */
export function needsVision(row: NicheResearchRow): boolean {
  const c = row.classification;
  if (!c || !(row.hit.image || row.metrics?.image)) return false;
  if (isBigBrand(row.metrics?.brand ?? "")) return false;
  if (c.productType && !c.productTypeChecked && !titleNamesProduct(row.metrics?.title || row.hit.title, c.productType)) return true;
  return c.production === "unknown" || (c.designType ?? "unknown") === "unknown" || c.material === "unknown";
}

/**
 * Bổ sung phân loại bằng ảnh, sửa thẳng vào row.classification. Chỉ ghi đè trường mà ảnh cho kết quả rõ
 * (khác "unknown"); ngách vẫn giữ theo tiêu đề.
 */
export async function refineWithImages(
  rows: NicheResearchRow[],
  options: { caller?: VisionCaller; onProgress?: (message: string) => void; productType?: string; concurrency?: number } = {},
): Promise<number> {
  const targets = rows.filter(needsVision);
  if (targets.length === 0) return 0;
  const log = options.onProgress ?? (() => {});
  const caller = options.caller ?? defaultCaller(options.productType?.trim().toLowerCase() || "Christmas ornament", log);
  const batches: NicheResearchRow[][] = [];
  for (let i = 0; i < targets.length; i += BATCH_SIZE) batches.push(targets.slice(i, i + BATCH_SIZE));

  let done = 0;
  let updated = 0;
  let failedBatches = 0;
  await runWithConcurrency(batches, options.concurrency ?? CONCURRENCY, async (batch) => {
    const items = batch.map((r) => ({
      asin: r.hit.asin,
      title: r.metrics?.title || r.hit.title,
      image: r.hit.image || r.metrics?.image || "",
    }));
    try {
      const verdicts = parseVisionVerdicts(await caller(items), items.map((it) => it.asin));
      for (const verdict of verdicts) {
        const row = batch.find((r) => r.hit.asin === verdict.asin);
        const c = row?.classification;
        if (!c) continue;
        if (verdict.material !== "unknown") c.material = verdict.material;
        if (verdict.form !== "unknown") c.form = verdict.form;
        if (verdict.production !== "unknown") c.production = verdict.production;
        if (verdict.designType !== "unknown") c.designType = verdict.designType;
        if (verdict.productType) c.productType = verdict.productType;
        // Đã xem ảnh: lần sau dùng lại phân loại này, không bắt xem lại
        c.productTypeChecked = true;
        updated += 1;
      }
    } catch (error) {
      failedBatches += 1;
      log(`Xem ảnh lỗi 1 lô: ${error instanceof Error ? error.message : String(error)}`);
    }
    done += batch.length;
    if (done % 40 < BATCH_SIZE || done === targets.length) log(`AI xem ảnh: ${done}/${targets.length} ASIN`);
  });
  // API hết tiền / hỏng: quá nửa số lô lỗi → báo lỗi để lượt được quét lại, không lưu phân loại thiếu ảnh
  if (batches.length >= 2 && failedBatches * 2 > batches.length) {
    throw new Error(`AI phân loại lỗi: xem ảnh hỏng ${failedBatches}/${batches.length} lô (kiểm tra số dư API).`);
  }
  return updated;
}
