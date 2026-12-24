// Nhớ kết quả AI phân loại theo ASIN (bảng niche_asin_classifications) để lần quét sau không gửi AI đọc lại:
// phôi/design/POD của một sản phẩm gần như không đổi, còn sales/BSR/giá thì lượt nào cũng lấy mới.
// Đo 03/12/2026: 37% ASIN giữ lại trong 3 ngày đã gặp ở ngách khác; quét lại hàng tuần thì phần lớn ASIN đã có.
// Dùng lại khi: tiêu đề không đổi (người bán có thể đổi hẳn sản phẩm trên cùng ASIN) và kết quả chưa quá 90 ngày.
// Chỉ lưu dòng đã rõ POD + design + chất liệu — dòng còn "unknown" để lần sau AI thử lại.
// Máy quét không có DB: đọc/ghi qua /api/niche-research/worker (action "classify-cache-get" / "classify-cache-save").
import { titleNamesProduct, type AsinClassification } from "./types";

export interface CachedClassification {
  title: string;
  classification: AsinClassification;
  updatedAt: string;
}

export interface ClassificationCacheEntry {
  asin: string;
  title: string;
  classification: AsinClassification;
}

export interface ClassificationCacheStore {
  get(asins: string[], productType: string): Promise<Record<string, CachedClassification>>;
  save(entries: ClassificationCacheEntry[], productType: string): Promise<void>;
}

export const CLASSIFICATION_MAX_AGE_DAYS = 90;
/** Mỗi request máy quét → server tối đa từng này ASIN. */
export const CLASSIFICATION_CACHE_BATCH = 500;

/** Khoá phôi: '' = ornament (mặc định của máy quét). */
export function cacheProductType(productType: string | undefined): string {
  return productType?.trim().toLowerCase() ?? "";
}

/** Từ lúc này tất in được tính là POD (team in được tất) — bản lưu "tất = hàng xưởng" cũ hơn thì phân loại lại. */
const SOCKS_POD_SINCE = Date.parse("2026-12-24T03:00:00Z");

/** So tiêu đề bỏ qua hoa/thường, dấu câu; chỉ 60 ký tự đầu vì tiêu đề trên trang search hay bị cắt. */
export function titleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 60);
}

/** Phân loại đủ rõ để lưu/dùng lại (POD + design + chất liệu đã biết). */
export function isSettled(c: AsinClassification | null | undefined): c is AsinClassification {
  return (
    !!c &&
    !!c.niche &&
    c.production !== "unknown" &&
    !!c.designType &&
    c.designType !== "unknown" &&
    c.material !== "unknown"
  );
}

export function canReuse(cached: CachedClassification | undefined, title: string, now = Date.now()): boolean {
  if (!cached || !isSettled(cached.classification)) return false;
  // Tiêu đề không nói sản phẩm là gì mà chưa xem ảnh → loại sản phẩm chỉ là đoán (bản lưu trước 16/12/2026): phân loại lại
  const c = cached.classification;
  if (c.productType && !c.productTypeChecked && !titleNamesProduct(cached.title, c.productType)) return false;
  const savedAt = new Date(cached.updatedAt).getTime();
  if (c.production === "manufactured" && /\bsocks?\b/.test(c.productType ?? "") && savedAt < SOCKS_POD_SINCE) return false;
  const age = now - savedAt;
  if (!(age >= 0 && age < CLASSIFICATION_MAX_AGE_DAYS * 86_400_000)) return false;
  const a = titleKey(cached.title);
  const b = titleKey(title);
  // Tiêu đề rỗng (thiếu dữ liệu) thì không đủ chắc để dùng lại
  return a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a));
}

const ASIN_RE = /^[A-Z0-9]{10}$/;

/** Đọc/ghi thẳng DB (web app, route worker). */
export const dbClassificationCache: ClassificationCacheStore = {
  async get(asins, productType) {
    const list = asins.filter((a) => ASIN_RE.test(a));
    if (list.length === 0) return {};
    const { getDatabaseClient } = await import("../db");
    const sql = await getDatabaseClient();
    const rows = await sql<{ asin: string; title: string; classification: AsinClassification; updated_at: Date }[]>`
      SELECT asin, title, classification, updated_at FROM niche_asin_classifications
      WHERE product_type = ${productType} AND asin = ANY(${list})
        AND updated_at > NOW() - make_interval(days => ${CLASSIFICATION_MAX_AGE_DAYS})
    `;
    const out: Record<string, CachedClassification> = {};
    for (const r of rows) {
      out[r.asin] = { title: r.title, classification: r.classification, updatedAt: new Date(r.updated_at).toISOString() };
    }
    return out;
  },
  async save(entries, productType) {
    const records = entries
      .filter((e) => ASIN_RE.test(e.asin) && isSettled(e.classification))
      .map((e) => ({
        asin: e.asin,
        product_type: productType,
        title: e.title.slice(0, 500),
        classification: JSON.parse(JSON.stringify({ ...e.classification, asin: e.asin })),
      }));
    if (records.length === 0) return;
    const { getDatabaseClient } = await import("../db");
    const sql = await getDatabaseClient();
    for (let i = 0; i < records.length; i += 200) {
      await sql`
        INSERT INTO niche_asin_classifications ${sql(records.slice(i, i + 200), "asin", "product_type", "title", "classification")}
        ON CONFLICT (asin, product_type) DO UPDATE
        SET title = EXCLUDED.title, classification = EXCLUDED.classification, updated_at = NOW()
      `;
    }
  },
};

let store: ClassificationCacheStore = dbClassificationCache;
/** Máy quét thay bằng bản gọi server. */
export function setClassificationCacheStore(next: ClassificationCacheStore) {
  store = next;
}

/** Tra phân loại cũ; lỗi thì coi như không có (AI phân loại lại như trước). */
export async function lookupClassifications(asins: string[], productType: string, log: (m: string) => void) {
  const result: Record<string, CachedClassification> = {};
  try {
    for (let i = 0; i < asins.length; i += CLASSIFICATION_CACHE_BATCH) {
      Object.assign(result, await store.get(asins.slice(i, i + CLASSIFICATION_CACHE_BATCH), productType));
    }
  } catch (error) {
    log(`Không đọc được phân loại cũ (${error instanceof Error ? error.message.slice(0, 120) : error}) → AI phân loại hết`);
  }
  return result;
}

/** Lưu phân loại mới; lỗi chỉ ghi log, không làm hỏng lượt quét. */
export async function saveClassifications(entries: ClassificationCacheEntry[], productType: string, log: (m: string) => void) {
  const settled = entries.filter((e) => isSettled(e.classification));
  try {
    for (let i = 0; i < settled.length; i += CLASSIFICATION_CACHE_BATCH) {
      await store.save(settled.slice(i, i + CLASSIFICATION_CACHE_BATCH), productType);
    }
  } catch (error) {
    log(`Không lưu được phân loại để dùng lại (${error instanceof Error ? error.message.slice(0, 120) : error})`);
  }
}
