import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { detectRasterImageMimeType } from "@/lib/image-processing";
import {
  headStoredObject,
  objectStorageDriver,
  putStoredObject,
  r2KeyPrefix,
} from "@/lib/object-storage";
import { objectExtension } from "@/lib/object-storage-core";

const MAX_SHEET_IMAGE_DIMENSION = 1_600;
const OPTIMIZE_SIZE_THRESHOLD_BYTES = 2_500_000;

function signingSecret() {
  const secret =
    process.env.AMAZON_LISTING_IMAGE_SIGNING_SECRET?.trim() ||
    process.env.LISTING_DESK_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "Cần cấu hình AMAZON_LISTING_IMAGE_SIGNING_SECRET hoặc LISTING_DESK_SESSION_SECRET tối thiểu 32 ký tự.",
    );
  }
  return secret;
}

function signPayload(payload: string) {
  return createHmac("sha256", signingSecret())
    .update(payload)
    .digest("base64url");
}

export function createPublicSheetImageToken(objectKey: string) {
  const payload = Buffer.from(objectKey, "utf8").toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

export function verifyPublicSheetImageToken(token: string) {
  const [payload, suppliedSignature] = token.split(".");
  if (!payload || !suppliedSignature) return null;
  const expected = signPayload(payload);
  const suppliedBytes = Buffer.from(suppliedSignature);
  const expectedBytes = Buffer.from(expected);
  if (
    suppliedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return null;
  }
  try {
    const objectKey = Buffer.from(payload, "base64url").toString("utf8");
    const requiredPrefix = `${r2KeyPrefix()}/public/sheet-mockups/`;
    return objectKey.startsWith(requiredPrefix) ? objectKey : null;
  } catch {
    return null;
  }
}

export interface UploadedSheetImage {
  url: string;
  formula: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  size: number;
}

async function normalizeForSheet(rawBytes: Buffer, detectedMimeType: string) {
  const image = sharp(rawBytes, { failOn: "error" }).rotate();
  const meta = await image.metadata();
  const width = meta.width ?? null;
  const height = meta.height ?? null;
  const needsResize =
    (width !== null && width > MAX_SHEET_IMAGE_DIMENSION) ||
    (height !== null && height > MAX_SHEET_IMAGE_DIMENSION);

  if (!needsResize && rawBytes.byteLength <= OPTIMIZE_SIZE_THRESHOLD_BYTES) {
    return {
      bytes: rawBytes,
      mimeType: detectedMimeType,
      width,
      height,
    };
  }

  let pipeline = sharp(rawBytes, { failOn: "error" }).rotate();
  if (needsResize) {
    pipeline = pipeline.resize({
      width: MAX_SHEET_IMAGE_DIMENSION,
      height: MAX_SHEET_IMAGE_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  let outBuffer: Buffer;
  let outMime: string;
  if (detectedMimeType === "image/png" && meta.hasAlpha) {
    outBuffer = await pipeline.png({ compressionLevel: 9, palette: true }).toBuffer();
    outMime = "image/png";
  } else if (detectedMimeType === "image/webp") {
    outBuffer = await pipeline.webp({ quality: 86 }).toBuffer();
    outMime = "image/webp";
  } else {
    outBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    outMime = "image/jpeg";
  }

  const outMeta = await sharp(outBuffer).metadata();
  return {
    bytes: outBuffer,
    mimeType: outMime,
    width: outMeta.width ?? width,
    height: outMeta.height ?? height,
  };
}

export async function uploadSheetMockupImage(options: {
  rawBytes: Buffer;
  publicOrigin: string;
}): Promise<UploadedSheetImage> {
  if (objectStorageDriver() !== "r2") {
    throw new Error("Chức năng up ảnh yêu cầu OBJECT_STORAGE_DRIVER=r2.");
  }

  const detectedMime = detectRasterImageMimeType(options.rawBytes);
  const normalized = await normalizeForSheet(options.rawBytes, detectedMime);
  const sha256 = createHash("sha256").update(normalized.bytes).digest("hex");
  const ext = objectExtension(normalized.mimeType);
  const objectKey = `${r2KeyPrefix()}/public/sheet-mockups/${sha256.slice(0, 2)}/${sha256}.${ext}`;

  if (!(await headStoredObject(objectKey))) {
    await putStoredObject({
      key: objectKey,
      bytes: normalized.bytes,
      contentType: normalized.mimeType,
      sha256,
      metadata: { purpose: "sheet-mockup-image" },
    });
  }

  const customR2PublicUrl =
    process.env.R2_PUBLIC_URL?.trim() || process.env.R2_PUBLIC_DEV_URL?.trim();
  const url = customR2PublicUrl
    ? `${customR2PublicUrl.replace(/\/+$/, "")}/${objectKey}`
    : `${options.publicOrigin}/api/public/sheet-images/${encodeURIComponent(createPublicSheetImageToken(objectKey))}`;

  return {
    url,
    formula: `=IMAGE("${url}")`,
    mimeType: normalized.mimeType,
    width: normalized.width,
    height: normalized.height,
    size: normalized.bytes.byteLength,
  };
}
