// Ảnh minh hoạ AI cho một cặp trống: design (chủ đề) của ngách đặt lên phôi đích — để team hình dung sản phẩm.
// Dùng chung key + hàng đợi ảnh với Auto Mockup (CheapKeyAI gpt-image-2, lib/mockup-generator.ts). Ảnh lưu như ảnh
// chụp máy quét: R2 khi OBJECT_STORAGE_DRIVER=r2, không thì bytes trong DB (bảng rnd_gap_images, migration 236).
import "server-only";

import { createHash, randomUUID } from "node:crypto";
import OpenAI, { toFile } from "openai";
import sharp from "sharp";

import { getDatabaseClient } from "../db";
import { acquireMockupImageSlot } from "../mockup-capacity";
import { normalizeObjectKeyPrefix, retainDatabaseObjectBytes } from "../object-storage-core";
import { getStoredObject, objectStorageDriver, putStoredObject, r2KeyPrefix } from "../object-storage";
import type { ArtVariant } from "./gap-art";
import type { GapIdea } from "./gap-store";

const MIME = "image/webp";
const FETCH_TIMEOUT_MS = 20_000;
const IMAGE_TIMEOUT_MS = 240_000;

export interface GapImage {
  id: string;
  createdAt: string;
  createdBy: string;
}

const bigAmazonImage = (url: string) => url.replace(/\._[^/]*_\.(jpg|jpeg|png)$/i, "._AC_SL1000_.$1");

async function fetchImage(url: string, name: string) {
  const res = await fetch(bigAmazonImage(url), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Không tải được ảnh mẫu (${res.status}).`);
  const png = await sharp(Buffer.from(await res.arrayBuffer())).resize({ width: 1024, height: 1024, fit: "inside" }).png().toBuffer();
  return toFile(png, `${name}.png`, { type: "image/png" });
}

export function gapImagePrompt(
  idea: Pick<GapIdea, "nicheLabel" | "phoiLabel" | "productType" | "material" | "ai" | "kind">,
  designRefs: number,
  variant?: ArtVariant,
) {
  const refs = Array.from({ length: designRefs }, (_, i) => i + 1).join(" and ");
  const blank = designRefs + 1;
  const sameBlank = idea.kind === "deepen" || idea.kind === "emerging";
  if (variant) {
    // Art ghép từ các phần của mẫu đang bán (ảnh tham chiếu = chính các mẫu nguồn của biến thể)
    return [
      `Product concept photo for an Amazon listing: a ${idea.material} ${idea.productType} (${idea.phoiLabel}) with a "${idea.nicheLabel}" design.`,
      `Image ${refs}: best-selling "${idea.nicheLabel}" products — the artwork elements below are taken from them; combine them into ONE new design (do not reproduce any single reference as-is).`,
      `Image ${blank}: the target blank — copy its material, shape, thickness, finish, hanging/stand hardware and size feel. Ignore its artwork.`,
      idea.ai?.phoi ? `Blank details: ${idea.ai.phoi}` : "",
      `Artwork = combine exactly these proven elements: ${variant.parts.map((p) => (p.what ? `${p.what}: ${p.text}` : p.text)).join("; ")}.`,
      variant.quote ? `Printed text: "${variant.quote}"` : "",
      idea.ai?.avoid ? `Avoid: ${idea.ai.avoid}` : "",
      "Do not copy names, photos of people, logos or brands from the reference images; use generic placeholder names if names are needed.",
      "Single product, centred, soft studio light, clean simple background, photorealistic, no watermark, no extra captions.",
    ].filter(Boolean).join("\n");
  }
  return [
    `Product concept photo for an Amazon listing: a ${idea.material} ${idea.productType} (${idea.phoiLabel}) with a "${idea.nicheLabel}" design.`,
    sameBlank
      ? `Image ${refs}: best-selling "${idea.nicheLabel}" products on this same blank — copy the blank (material, shape, hardware) and what buyers like, but make NEW artwork that looks clearly different.`
      : `Image ${refs}: best-selling "${idea.nicheLabel}" products on OTHER blanks — use them only to understand the theme, mood and colour style buyers like.`,
    `Image ${blank}: the target blank — copy its material, shape, thickness, finish, hanging/stand hardware and size feel. Ignore its artwork.`,
    idea.ai?.phoi ? `Blank details: ${idea.ai.phoi}` : "",
    idea.ai?.keep ? `Keep (what buyers like): ${idea.ai.keep}` : "",
    idea.ai?.change || idea.ai?.art ? `Artwork idea (make it different): ${idea.ai.change || idea.ai.art}` : "",
    idea.ai?.avoid ? `Avoid: ${idea.ai.avoid}` : "",
    "Create ORIGINAL artwork on the theme printed/engraved on the target blank as a real manufacturer would make it.",
    "Do not copy any exact artwork, text, names, photos of people, logos or brands from the reference images; use generic placeholder text if text is needed.",
    "Single product, centred, soft studio light, clean simple background, photorealistic, no watermark, no extra captions.",
  ].filter(Boolean).join("\n");
}

function imageClient() {
  const apiKey = process.env.CHEAPKEYAI_IMAGE_API_KEY?.trim() || process.env.CHEAPKEYAI_API_KEY?.trim();
  if (!apiKey) throw new Error("Chưa cấu hình CHEAPKEYAI_IMAGE_API_KEY (key tạo ảnh của Auto Mockup).");
  const baseURL = process.env.CHEAPKEYAI_BASE_URL?.trim().replace(/\/+$/, "") || "https://cheapkeyai.shop/v1";
  return new OpenAI({ apiKey, baseURL });
}

/** Tạo một ảnh minh hoạ cho cặp, lưu lại, trả id. Chạy 30–90 giây. */
export async function generateGapImage(idea: GapIdea, actor: string, signal?: AbortSignal): Promise<GapImage> {
  const sql = await getDatabaseClient();
  // Có biến thể art: mỗi lần tạo vẽ biến thể kế tiếp (ảnh thứ n của cặp → biến thể n mod số biến thể)
  const variants = idea.ai?.variants ?? [];
  let variant: ArtVariant | undefined;
  if (variants.length) {
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM rnd_gap_images WHERE niche = ${idea.niche} AND phoi = ${idea.phoi}`;
    variant = variants[n % variants.length];
  }
  const sourceOf = new Map((idea.ai?.sources ?? []).map((s) => [s.asin, s]));
  const variantRefs = variant
    ? Array.from(new Set(variant.parts.map((p) => p.asin))).map((a) => sourceOf.get(a)).filter((s) => s != null).slice(0, 2)
    : [];
  const designs = variantRefs.length ? variantRefs : idea.nicheTop.slice(0, 2);
  const blank = idea.phoiTop[0];
  if (!designs.length || !blank) throw new Error("Thiếu ảnh mẫu design / phôi để tạo ảnh.");
  const inputs = await Promise.all([
    ...designs.map((a, i) => fetchImage(a.image, `design-${i + 1}`)),
    fetchImage(blank.image, "blank"),
  ]);
  const prompt = gapImagePrompt(idea, designs.length, variantRefs.length ? variant : undefined);

  const client = imageClient();
  const configured = process.env.CHEAPKEYAI_UPSTREAM_MODEL?.trim();
  const models = configured ? [configured] : ["gpt-image-2", "gpt-image-2-c"];
  const slot = await acquireMockupImageSlot(signal, "cheapkeyai");
  let b64: string | undefined;
  try {
    let lastError: unknown = null;
    for (const model of models) {
      try {
        const response = await client.images.edit(
          { model, image: inputs, prompt, n: 1, size: "1024x1024", quality: "medium", output_format: "png", background: "opaque" },
          { maxRetries: 0, timeout: IMAGE_TIMEOUT_MS, signal },
        );
        b64 = response.data?.[0]?.b64_json ?? undefined;
        if (b64) break;
        lastError = new Error("Dịch vụ ảnh không trả ảnh.");
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
      }
    }
    if (!b64) throw lastError instanceof Error ? lastError : new Error("Không tạo được ảnh.");
  } finally {
    await slot.release();
  }

  const webp = await sharp(Buffer.from(b64, "base64")).webp({ quality: 85 }).toBuffer();
  const id = randomUUID();
  const useR2 = objectStorageDriver() === "r2";
  const key = useR2 ? `${normalizeObjectKeyPrefix(r2KeyPrefix())}/rnd-gap-images/${id}.webp` : null;
  if (key) {
    await putStoredObject({ key, bytes: webp, contentType: MIME, sha256: createHash("sha256").update(webp).digest("hex"), metadata: { kind: "rnd-gap-image" } });
  }
  const [row] = await sql<{ created_at: Date }[]>`
    INSERT INTO rnd_gap_images (id, niche, phoi, object_key, bytes, prompt, created_by)
    VALUES (${id}, ${idea.niche}, ${idea.phoi}, ${key}, ${!useR2 || retainDatabaseObjectBytes() ? webp : null}, ${prompt}, ${actor})
    RETURNING created_at
  `;
  return { id, createdAt: row.created_at.toISOString(), createdBy: actor };
}

// Ảnh đang tạo (trong tiến trình app) và lỗi gần nhất mỗi cặp — giao diện hỏi lại cho đến khi xong.
const globalState = globalThis as unknown as { rndGapImageJobs?: Map<string, { startedAt: number; error?: string }> };
const jobs = (globalState.rndGapImageJobs ??= new Map());
const pairKey = (niche: string, phoi: string) => `${niche}|${phoi}`;

/** Bắt đầu tạo ảnh chạy nền; false nếu cặp đang có ảnh đang tạo. */
export function startGapImage(idea: GapIdea, actor: string): boolean {
  const key = pairKey(idea.niche, idea.phoi);
  const job = jobs.get(key);
  if (job && !job.error && Date.now() - job.startedAt < 10 * 60_000) return false;
  jobs.set(key, { startedAt: Date.now() });
  generateGapImage(idea, actor)
    .then(() => jobs.delete(key))
    .catch((error: unknown) => {
      console.warn("[rnd-gap-image]", error);
      jobs.set(key, { startedAt: Date.now(), error: error instanceof Error ? error.message : String(error) });
    });
  return true;
}

/** Trạng thái ảnh đang tạo / lỗi của các cặp. Khoá: "niche|phoi". */
export function gapImageJobs(): Record<string, { generating: boolean; error?: string }> {
  const out: Record<string, { generating: boolean; error?: string }> = {};
  for (const [key, job] of jobs) out[key] = { generating: !job.error, error: job.error };
  return out;
}

/** Ảnh mới nhất (tối đa 3) của mỗi cặp. Khoá: "niche|phoi". */
export async function listGapImages(pairs: Array<{ niche: string; phoi: string }>): Promise<Record<string, GapImage[]>> {
  if (!pairs.length) return {};
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; niche: string; phoi: string; created_at: Date; created_by: string }[]>`
    SELECT id, niche, phoi, created_at, created_by FROM (
      SELECT id, niche, phoi, created_at, created_by,
             row_number() OVER (PARTITION BY niche, phoi ORDER BY created_at DESC) AS n
      FROM rnd_gap_images
      WHERE (niche, phoi) IN (SELECT * FROM unnest(${pairs.map((p) => p.niche)}::text[], ${pairs.map((p) => p.phoi)}::text[]))
    ) t WHERE n <= 3
    ORDER BY created_at DESC
  `;
  const out: Record<string, GapImage[]> = {};
  for (const r of rows) (out[`${r.niche}|${r.phoi}`] ??= []).push({ id: r.id, createdAt: r.created_at.toISOString(), createdBy: r.created_by });
  return out;
}

export async function getGapImageBytes(id: string): Promise<Buffer | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ object_key: string | null; bytes: Buffer | null }[]>`
    SELECT object_key, bytes FROM rnd_gap_images WHERE id = ${id}
  `;
  if (!row) return null;
  if (row.object_key && objectStorageDriver() === "r2") {
    const object = await getStoredObject(row.object_key);
    if (object) return object.bytes;
  }
  return row.bytes;
}
