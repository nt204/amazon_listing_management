// Lịch sử thị trường cho AI R&D (migration 235): chỉ số ASIN theo ngày quan sát, lịch sử ngày từ Xray, search volume
// theo tháng. Các nguồn gốc ghi đè (helium10_xray_cache, keyword_search_volumes) nên ghi thêm một bản ở đây để sau
// này tính được tốc độ tăng / mùa vụ. Gọi từ: completeRun + importNicheRun (store.ts), completeNrRun
// (new-releases-store.ts), writeCache (helium10-xray-cache.ts), upsertVolumes (ppc/search-volume.ts).
// Nơi gọi luôn bắt lỗi: ghi lịch sử hỏng không được làm hỏng việc lưu chính. Nạp dữ liệu cũ:
// scripts/market-history-backfill.ts (dùng chung các hàm write* bên dưới).
import type { Sql } from "postgres";

import type { XrayRaw } from "../helium10-xray";
import type { NicheResearchRow } from "./types";

const VN_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });

/** Ngày theo giờ VN, dạng YYYY-MM-DD. */
export function vnDate(at: Date = new Date()): string {
  return VN_DATE.format(at);
}

/** Cùng cách chuẩn hoá keyword của keyword_search_volumes (lib/ppc/search-volume.ts normalizeKeyword). */
export function normalizeVolumeKeyword(raw: string | null | undefined): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
const dec = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface AsinSnapshotRecord {
  asin: string;
  snapshot_date: string;
  source: "scan" | "xray";
  monthly_sales: number | null;
  parent_sales: number | null;
  sales_source: string | null;
  bsr: number | null;
  price: number | null;
  reviews: number | null;
  rating: number | null;
  variations: number | null;
  available_days: number | null;
}

/** Dòng quét ngách / New Release → chỉ số ASIN trong ngày (bỏ dòng không có số liệu nào). */
export function scanSnapshotRecords(rows: NicheResearchRow[], date: string): AsinSnapshotRecord[] {
  const byAsin = new Map<string, AsinSnapshotRecord>();
  for (const row of rows) {
    const m = row.metrics;
    const asin = row.hit?.asin;
    if (!m || !asin) continue;
    const record: AsinSnapshotRecord = {
      asin,
      snapshot_date: date,
      source: "scan",
      monthly_sales: int(m.monthlySales),
      parent_sales: int(m.parentSales),
      sales_source: m.salesSource ?? (m.monthlySales != null ? "sellersprite" : null),
      bsr: int(m.bsr),
      price: dec(m.price),
      reviews: int(m.reviews),
      rating: dec(m.rating),
      variations: int(m.variations),
      available_days: int(m.availableDays),
    };
    if (record.monthly_sales == null && record.bsr == null && record.reviews == null && record.price == null) continue;
    byAsin.set(asin, record);
  }
  return Array.from(byAsin.values());
}

export interface AsinDailyRecord {
  asin: string;
  day: string;
  bsr: number | null;
  child_sales: number | null;
}

/** Phản hồi Xray một ASIN → chuỗi ngày (bsrHistory.history + childSales.history, dạng {"YYYY-MM-DD": số}). */
export function xrayDailyRecords(asin: string, raw: XrayRaw | undefined | null): AsinDailyRecord[] {
  if (!raw || (typeof raw.error === "string" && raw.error)) return [];
  const days = new Map<string, AsinDailyRecord>();
  const at = (day: string) => {
    let rec = days.get(day);
    if (!rec) days.set(day, (rec = { asin, day, bsr: null, child_sales: null }));
    return rec;
  };
  const bsr = raw.bsrHistory?.history;
  if (bsr && typeof bsr === "object") {
    for (const [day, v] of Object.entries(bsr)) if (ISO_DAY.test(day) && int(v) != null) at(day).bsr = int(v);
  }
  const sales = raw.childSales?.history;
  if (sales && typeof sales === "object" && !Array.isArray(sales)) {
    for (const [day, v] of Object.entries(sales as Record<string, unknown>)) {
      if (ISO_DAY.test(day) && dec(v) != null) at(day).child_sales = Math.round((v as number) * 100) / 100;
    }
  }
  return Array.from(days.values());
}

/** Phản hồi Xray một ASIN → chỉ số ngày tra (monthly_sales = số riêng ASIN, parent_sales = cả nhóm). */
export function xraySnapshotRecord(asin: string, raw: XrayRaw | undefined | null, date: string): AsinSnapshotRecord | null {
  if (!raw || (typeof raw.error === "string" && raw.error)) return null;
  const product = raw.productData && !Array.isArray(raw.productData) ? raw.productData : null;
  const variations = int(product?.numberOfVariations);
  const parentSales = int(raw.salesHistory?.last30DaysSales);
  const childSales = int(raw.childSales?.last30DaysSales) ?? (variations != null && variations <= 1 ? parentSales : null);
  const bsr = int(product?.bsr);
  if (childSales == null && parentSales == null && bsr == null) return null;
  return {
    asin,
    snapshot_date: date,
    source: "xray",
    monthly_sales: childSales,
    parent_sales: parentSales,
    sales_source: "helium10_xray",
    bsr,
    price: dec(product?.price),
    reviews: null,
    rating: null,
    variations,
    available_days: null,
  };
}

export interface KeywordMonthRecord {
  marketplace: string;
  keyword_norm: string;
  month: string;
  source: string;
  search_volume: number;
}

/** "202510" / "2025-10" → "2025-10-01"; sai dạng → null. */
export function monthStart(raw: string): string | null {
  const m = /^(\d{4})-?(\d{2})$/.exec(String(raw).trim());
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? `${m[1]}-${m[2]}-01` : null;
}

/** Chuỗi monthlySearches (SellerSprite) trong keywords của các dòng quét → search volume theo tháng. */
export function keywordMonthRecords(rows: NicheResearchRow[], marketplace = "US"): KeywordMonthRecord[] {
  const out = new Map<string, KeywordMonthRecord>();
  for (const row of rows) {
    for (const k of row.keywords ?? []) {
      const series = k.monthlySearches;
      if (!Array.isArray(series) || !series.length) continue;
      const keyword_norm = normalizeVolumeKeyword(k.keyword);
      if (!keyword_norm) continue;
      for (const entry of series) {
        if (!Array.isArray(entry)) continue;
        const month = monthStart(String(entry[0]));
        const volume = int(entry[1]);
        if (!month || volume == null || volume < 0) continue;
        out.set(`${keyword_norm}|${month}`, { marketplace, keyword_norm, month, source: "sellersprite", search_volume: volume });
      }
    }
  }
  return Array.from(out.values());
}

/** Số hiện tại của keyword_search_volumes → tháng lúc tra (bỏ keyword không có số / số 0). */
export function currentVolumeRecords(
  marketplace: string,
  source: string,
  items: Array<{ keyword: string; search_volume?: number | null }>,
  at: Date = new Date(),
): KeywordMonthRecord[] {
  const month = `${vnDate(at).slice(0, 7)}-01`;
  const out = new Map<string, KeywordMonthRecord>();
  for (const item of items) {
    const keyword_norm = normalizeVolumeKeyword(item.keyword);
    const volume = int(item.search_volume);
    if (!keyword_norm || volume == null || volume <= 0) continue;
    out.set(keyword_norm, { marketplace, keyword_norm, month, source, search_volume: volume });
  }
  return Array.from(out.values());
}

const CHUNK = 500;

/**
 * Xếp theo khoá chính trước khi ghi: nhiều luồng quét ghi cùng lúc các dòng trùng nhau mà khác thứ tự thì khoá chéo
 * nhau (deadlock, 24/12/2026 mất lịch sử của lượt bị huỷ).
 */
function sortedByKey<T>(records: T[], key: (r: T) => string): T[] {
  return records
    .map((r) => ({ r, k: key(r) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .map((x) => x.r);
}

export async function writeAsinSnapshots(sql: Sql, records: AsinSnapshotRecord[]): Promise<number> {
  const sorted = sortedByKey(records, (r) => `${r.asin}|${r.snapshot_date}|${r.source}`);
  for (let i = 0; i < sorted.length; i += CHUNK) {
    await sql`
      INSERT INTO market_asin_snapshots ${sql(sorted.slice(i, i + CHUNK) as never[])}
      ON CONFLICT (asin, snapshot_date, source) DO UPDATE SET
        monthly_sales = COALESCE(EXCLUDED.monthly_sales, market_asin_snapshots.monthly_sales),
        parent_sales = COALESCE(EXCLUDED.parent_sales, market_asin_snapshots.parent_sales),
        sales_source = COALESCE(EXCLUDED.sales_source, market_asin_snapshots.sales_source),
        bsr = COALESCE(EXCLUDED.bsr, market_asin_snapshots.bsr),
        price = COALESCE(EXCLUDED.price, market_asin_snapshots.price),
        reviews = COALESCE(EXCLUDED.reviews, market_asin_snapshots.reviews),
        rating = COALESCE(EXCLUDED.rating, market_asin_snapshots.rating),
        variations = COALESCE(EXCLUDED.variations, market_asin_snapshots.variations),
        available_days = COALESCE(EXCLUDED.available_days, market_asin_snapshots.available_days),
        updated_at = NOW()
    `;
  }
  return records.length;
}

export async function writeAsinDaily(sql: Sql, records: AsinDailyRecord[]): Promise<number> {
  const sorted = sortedByKey(records, (r) => `${r.asin}|${r.day}`);
  for (let i = 0; i < sorted.length; i += CHUNK) {
    await sql`
      INSERT INTO market_asin_daily ${sql(sorted.slice(i, i + CHUNK) as never[])}
      ON CONFLICT (asin, day) DO UPDATE SET
        bsr = COALESCE(EXCLUDED.bsr, market_asin_daily.bsr),
        child_sales = COALESCE(EXCLUDED.child_sales, market_asin_daily.child_sales),
        updated_at = NOW()
    `;
  }
  return records.length;
}

export async function writeKeywordMonths(sql: Sql, records: KeywordMonthRecord[]): Promise<number> {
  const sorted = sortedByKey(records, (r) => `${r.marketplace}|${r.keyword_norm}|${r.month}|${r.source}`);
  for (let i = 0; i < sorted.length; i += CHUNK) {
    await sql`
      INSERT INTO keyword_volume_monthly ${sql(sorted.slice(i, i + CHUNK) as never[])}
      ON CONFLICT (marketplace, keyword_norm, month, source) DO UPDATE SET
        search_volume = EXCLUDED.search_volume, updated_at = NOW()
    `;
  }
  return records.length;
}

/** Sau khi lưu một lượt quét ngách / New Release: chỉ số ASIN trong ngày + search volume theo tháng. */
export async function recordScanHistory(sql: Sql, rows: NicheResearchRow[], at: Date = new Date()): Promise<void> {
  await writeAsinSnapshots(sql, scanSnapshotRecords(rows, vnDate(at)));
  await writeKeywordMonths(sql, keywordMonthRecords(rows));
}

/** Sau mỗi lô Xray: chuỗi ngày + chỉ số ngày tra. */
export async function recordXrayHistory(
  sql: Sql,
  entries: Array<{ asin: string; raw: XrayRaw | undefined | null }>,
  at: Date = new Date(),
): Promise<void> {
  const date = vnDate(at);
  await writeAsinDaily(sql, entries.flatMap((e) => xrayDailyRecords(e.asin, e.raw)));
  await writeAsinSnapshots(
    sql,
    entries.map((e) => xraySnapshotRecord(e.asin, e.raw, date)).filter((r): r is AsinSnapshotRecord => r != null),
  );
}

/** Lỗi ghi lịch sử chỉ cảnh báo — không làm hỏng việc lưu chính. */
export function warnHistory(where: string) {
  return (error: unknown) => {
    console.warn(`[Lịch sử thị trường] ${where}:`, error instanceof Error ? error.message : String(error));
  };
}
