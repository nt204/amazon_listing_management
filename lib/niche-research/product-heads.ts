import "server-only";
import { listDictionaryProductTypes } from "./dictionary";
import { productHeads } from "./gifts-variant";

let headsCache: { at: number; heads: Set<string> } | null = null;

/** Phôi (từ cuối tên phôi trong từ điển + danh sách sẵn, số ít) — nhớ 10 phút. */
export async function productHeadsCached(): Promise<Set<string>> {
  if (headsCache && Date.now() - headsCache.at < 10 * 60_000) return headsCache.heads;
  const types = await listDictionaryProductTypes().catch(() => []);
  headsCache = { at: Date.now(), heads: productHeads(types.map((t) => t.name)) };
  return headsCache.heads;
}
