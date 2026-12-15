// Bộ nhớ Helium 10 Xray (bảng helium10_xray_cache, migration 212). Hạn mức Xray có hạn (5,000 lượt/kỳ) nên MỌI lượt
// gọi Xray đi qua đây: lưu NGUYÊN VĂN phản hồi của từng ASIN (số con, số cả nhóm, lịch sử ngày, BSR, giá, biến thể…)
// để sau này cần trường nào cũng đọc lại được, không phải tra lại. ASIN đã tra còn mới thì lấy từ bộ nhớ, không tốn lượt.
// Dùng ở: bù sales lúc quét (h10-sales), hàng chờ bù số liệu + sales riêng ASIN (h10-backfill), crawl lại ASIN (child-sales).
import "server-only";

import { getDatabaseClient, setAppSetting } from "./db";
import { recordXrayHistory, warnHistory } from "./niche-research/market-history";
import { fetchXrayRaw, parseXray, XRAY_ASINS_PER_REQUEST, type XrayAsinSales, type XrayRaw } from "./helium10-xray";

/** ASIN có số liệu tra trong chừng này ngày thì dùng lại (khớp CHILD_SALES_REUSE_DAYS). */
export const XRAY_CACHE_DAYS = 7;
/** ASIN Xray không có số liệu: chừng này ngày sau mới tra lại (khớp NO_CHILD_RECHECK_DAYS). */
const XRAY_MISS_CACHE_DAYS = 30;

export interface XrayCacheOptions {
  /** Tuổi tối đa của số liệu trong bộ nhớ (ngày); 0 = luôn tra mới. */
  maxAgeDays?: number;
  /** Chỉ đọc bộ nhớ, không gọi Xray (khi H10 đang hết lượt / chặn). */
  cacheOnly?: boolean;
  /** Tra mới tối đa từng này ASIN (phần thừa coi như chưa tra — không có trong kết quả). */
  maxFetch?: number;
  /** Sau mỗi lô tra mới: số ASIN đã tốn lượt + lượt còn lại (đếm hạn mức tài khoản mượn — xray-borrow.ts). */
  onFetched?: (asins: number, left: number | null) => Promise<void> | void;
}

type RawEntry = { data?: XrayRaw } | null;

/** Đọc bộ nhớ: ASIN còn mới → kết quả đã phân tích (null = Xray không có số liệu). */
async function readCache(asins: string[], maxAgeDays: number): Promise<Map<string, XrayAsinSales | null>> {
  const out = new Map<string, XrayAsinSales | null>();
  if (!asins.length || maxAgeDays <= 0) return out;
  const missDays = maxAgeDays < XRAY_CACHE_DAYS ? maxAgeDays : XRAY_MISS_CACHE_DAYS;
  const sql = await getDatabaseClient();
  const rows = await sql<{ asin: string; raw: RawEntry }[]>`
    SELECT asin, raw FROM helium10_xray_cache
    WHERE asin IN ${sql(asins)}
      AND fetched_at > NOW() - make_interval(days => CASE WHEN found THEN ${maxAgeDays}::int ELSE ${missDays}::int END)
  `;
  // Phân tích lại từ nguyên văn mỗi lần đọc → sửa parseXray thì số liệu cũ trong bộ nhớ cũng đúng theo
  for (const row of rows) out.set(row.asin, parseXray(row.asin, row.raw?.data));
  return out;
}

async function writeCache(asins: string[], data: Record<string, RawEntry | undefined>) {
  const sql = await getDatabaseClient();
  const records = asins.map((asin) => {
    const raw = data[asin] ?? null;
    return {
      asin,
      found: parseXray(asin, raw?.data) != null,
      raw: raw == null ? null : sql.json(JSON.parse(JSON.stringify(raw))),
      fetched_at: new Date(),
    };
  });
  await sql`
    INSERT INTO helium10_xray_cache ${sql(records)}
    ON CONFLICT (asin) DO UPDATE SET found = EXCLUDED.found, raw = EXCLUDED.raw, fetched_at = EXCLUDED.fetched_at
  `;
  // Bộ nhớ trên ghi đè (lịch sử ngày ~30 ngày bị thay mỗi lần tra lại) → gộp chuỗi ngày vào bảng lịch sử
  await recordXrayHistory(sql, asins.map((asin) => ({ asin, raw: data[asin]?.data }))).catch(warnHistory("Xray"));
}

/**
 * Số liệu Xray của các ASIN: lấy từ bộ nhớ nếu còn mới, còn lại tra Xray theo lô 50 rồi lưu nguyên văn.
 * Kết quả như fetchXraySales (ASIN không có số liệu thì không có trong Map). Xray lỗi giữa chừng thì các lô đã tra
 * vẫn được lưu, rồi ném lỗi như cũ (nơi gọi xử lý hết lượt / quá tải / hết phiên).
 */
export async function getXraySales(asins: string[], cookie: string, options: XrayCacheOptions = {}): Promise<Map<string, XrayAsinSales>> {
  const unique = Array.from(new Set(asins));
  const cached = await readCache(unique, options.maxAgeDays ?? XRAY_CACHE_DAYS);
  const out = new Map<string, XrayAsinSales>();
  for (const [asin, parsed] of cached) if (parsed) out.set(asin, parsed);
  const missing = unique.filter((asin) => !cached.has(asin)).slice(0, Math.max(0, options.maxFetch ?? Infinity));
  if (options.cacheOnly || !missing.length) return out;
  for (let i = 0; i < missing.length; i += XRAY_ASINS_PER_REQUEST) {
    const batch = missing.slice(i, i + XRAY_ASINS_PER_REQUEST);
    const result = await fetchXrayRaw(batch, cookie);
    await writeCache(batch, result.data);
    await options.onFetched?.(batch.length, result.left);
    for (const asin of batch) {
      const parsed = parseXray(asin, result.data[asin]?.data);
      if (parsed) out.set(asin, parsed);
    }
    if (result.left != null) {
      await setAppSetting("helium10_xray_quota", { left: result.left, total: result.total, at: new Date().toISOString() }).catch(() => undefined);
    }
    console.info(
      `[Xray] tra ${batch.length} ASIN (bộ nhớ có sẵn ${cached.size})${result.left != null ? ` — còn ${result.left}/${result.total ?? "?"} lượt` : ""}`,
    );
  }
  return out;
}
