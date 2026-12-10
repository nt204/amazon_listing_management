// Bộ nhớ SellerSprite theo ASIN (bảng sellersprite_asin_cache, migration 213). SellerSprite hay chặn máy quét
// (ERR_ROBOT_CHECK — 10/12/2026 chặn từ 5h49 tới quá trưa) nên mỗi lượt gọi đã tốn thì giữ lại đủ:
//   metrics  = NGUYÊN VĂN bản ghi competitor-lookup của MỌI ASIN đã tra (cả ASIN bị bộ lọc loại, cả ASIN thiếu số bán —
//              vẫn có số biến thể, seller, giá…); null = SellerSprite không có bản ghi của ASIN đó.
//   keywords = danh sách keyword ngược của ASIN (mỗi ASIN = 1 lượt gọi — phần tốn lượt nhất của một ngách).
// Cùng một ASIN hay có ở nhiều ngách / lượt quét lại → còn mới thì lấy từ bộ nhớ, không gọi SellerSprite.
// Máy quét không có DB: đọc/ghi qua /api/niche-research/worker ("ss-cache-get" / "ss-cache-save").
import type { KeywordRank } from "./types";

export type SellerSpriteCacheKind = "metrics" | "keywords";

/** Số liệu bán là số 30 ngày gần nhất: dùng lại trong chừng này ngày vẫn sát. */
export const SS_METRICS_MAX_AGE_DAYS = 3;
/** Keyword ngược (bộ keyword, search volume, rank) đổi chậm hơn. */
export const SS_KEYWORDS_MAX_AGE_DAYS = 7;
/** Mỗi request máy quét → server tối đa từng này ASIN. */
export const SS_CACHE_BATCH = 300;

export interface SellerSpriteCacheEntry {
  asin: string;
  kind: SellerSpriteCacheKind;
  /** metrics: bản ghi nguyên văn (null = không có bản ghi); keywords: KeywordRank[]. */
  data: unknown;
}

export interface SellerSpriteCacheStore {
  /** ASIN → dữ liệu còn mới (null = đã tra, SellerSprite không có). ASIN không có trong kết quả = chưa tra / đã cũ. */
  get(asins: string[], kind: SellerSpriteCacheKind, maxAgeDays: number): Promise<Record<string, unknown>>;
  save(entries: SellerSpriteCacheEntry[]): Promise<void>;
}

const ASIN_RE = /^[A-Z0-9]{10}$/;

export function maxAgeDays(kind: SellerSpriteCacheKind) {
  return kind === "metrics" ? SS_METRICS_MAX_AGE_DAYS : SS_KEYWORDS_MAX_AGE_DAYS;
}

/** Đọc/ghi thẳng DB (web app, route worker). */
export const dbSellerSpriteCache: SellerSpriteCacheStore = {
  async get(asins, kind, maxAge) {
    const list = asins.filter((a) => ASIN_RE.test(a));
    if (list.length === 0 || maxAge <= 0) return {};
    const { getDatabaseClient } = await import("../db");
    const sql = await getDatabaseClient();
    const rows = await sql<{ asin: string; data: unknown }[]>`
      SELECT asin, data FROM sellersprite_asin_cache
      WHERE kind = ${kind} AND asin = ANY(${list}) AND fetched_at > NOW() - make_interval(days => ${maxAge})
    `;
    return Object.fromEntries(rows.map((r) => [r.asin, r.data ?? null]));
  },
  async save(entries) {
    const records = entries
      .filter((e) => ASIN_RE.test(e.asin) && (e.kind === "metrics" || e.kind === "keywords"))
      .map((e) => ({ asin: e.asin, kind: e.kind, data: e.data == null ? null : JSON.parse(JSON.stringify(e.data)) }));
    if (records.length === 0) return;
    const { getDatabaseClient } = await import("../db");
    const sql = await getDatabaseClient();
    for (let i = 0; i < records.length; i += 200) {
      const chunk = records.slice(i, i + 200).map((r) => ({ ...r, data: r.data == null ? null : sql.json(r.data) }));
      await sql`
        INSERT INTO sellersprite_asin_cache ${sql(chunk, "asin", "kind", "data")}
        ON CONFLICT (asin, kind) DO UPDATE SET data = EXCLUDED.data, fetched_at = NOW()
      `;
    }
  },
};

let store: SellerSpriteCacheStore = dbSellerSpriteCache;
/** Máy quét thay bằng bản gọi server. */
export function setSellerSpriteCacheStore(next: SellerSpriteCacheStore) {
  store = next;
}

/** Đọc bộ nhớ; lỗi thì coi như không có (gọi SellerSprite như trước). */
export async function readSellerSpriteCache(
  asins: string[],
  kind: SellerSpriteCacheKind,
  log: (m: string) => void = () => {},
  maxAge = maxAgeDays(kind),
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (maxAge <= 0) return out;
  try {
    for (let i = 0; i < asins.length; i += SS_CACHE_BATCH) {
      const part = await store.get(asins.slice(i, i + SS_CACHE_BATCH), kind, maxAge);
      for (const [asin, data] of Object.entries(part)) out.set(asin, data);
    }
  } catch (error) {
    log(`Không đọc được bộ nhớ SellerSprite (${error instanceof Error ? error.message.slice(0, 120) : error}) → tra SellerSprite như thường`);
  }
  return out;
}

/** Lưu vào bộ nhớ; lỗi chỉ ghi log, không làm hỏng lượt quét. */
export async function writeSellerSpriteCache(entries: SellerSpriteCacheEntry[], log: (m: string) => void = () => {}) {
  try {
    for (let i = 0; i < entries.length; i += SS_CACHE_BATCH) await store.save(entries.slice(i, i + SS_CACHE_BATCH));
  } catch (error) {
    log(`Không lưu được bộ nhớ SellerSprite (${error instanceof Error ? error.message.slice(0, 120) : error})`);
  }
}

/** Ép kiểu dữ liệu keyword từ bộ nhớ (dữ liệu từ ngoài): chỉ nhận mảng. */
export function cachedKeywords(data: unknown): KeywordRank[] | null {
  return Array.isArray(data) ? (data as KeywordRank[]) : null;
}
