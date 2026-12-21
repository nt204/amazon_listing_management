// Hàm thuần dùng chung cho Excel và giao diện web: nhãn mô hình bán (POD-FBA…) và tổng hợp theo ngách.
import { rowListingDays } from "./asin-age";
import { asinSales, parentSales, shownRevenue, shownSales } from "./sales-basis";
import { detectBusinessModel, normalizeFulfillment, searchVolumeTrend, type NicheResearchRow } from "./types";

/** "POD-FBA", "POD-FBM", "Hãng/xưởng-FBA"… — dùng để lọc nhanh theo mô hình bán. */
export function businessModelLabel(row: NicheResearchRow): string {
  const c = row.classification;
  const model = detectBusinessModel(row.metrics?.brand ?? "", c?.production, c?.personalized);
  const fulfillment = normalizeFulfillment(row.metrics?.fulfillment ?? "");
  return fulfillment ? `${model}-${fulfillment}` : model;
}

export const isPodRow = (row: NicheResearchRow) => businessModelLabel(row).startsWith("POD");

/**
 * SellerSprite (và H10 Sales Estimator) trả sales/tháng ở cấp ASIN CHA: mọi ASIN con cùng cha mang cùng một số (đối
 * chiếu nhãn "bought in past month" của Amazon 03/12/2026: ASIN nhiều biến thể gấp ~6,7 lần nhãn, ASIN đơn ~1,1 lần).
 * Mọi tổng / đếm theo sales đi qua salesUnits() để không cộng lặp số cả nhóm.
 */
export const parentKey = (row: NicheResearchRow) => (row.metrics?.parentAsin || row.hit.asin).toUpperCase();

/** Một đơn vị để cộng / đếm / xếp hạng sales: một ASIN có số riêng, hoặc phần cả nhóm biến thể chưa có số riêng. */
export interface SalesUnit {
  row: NicheResearchRow;
  sales: number;
}

/**
 * Gom dòng thành đơn vị sales (10/12/2026): ASIN có số RIÊNG (SellerSprite 1 biến thể, Xray số con, nhãn Amazon) là
 * một đơn vị; ASIN chỉ có số CẢ NHÓM thì mỗi nhóm cha một đơn vị. Nhóm có cả hai: phần cả nhóm = số cả nhóm trừ các
 * con đã có số riêng (không cộng lặp, không hụt).
 */
export function salesUnits(rows: NicheResearchRow[]): SalesUnit[] {
  const groups = new Map<string, NicheResearchRow[]>();
  for (const row of rows) {
    if (row.metrics?.monthlySales == null) continue;
    const key = parentKey(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const units: SalesUnit[] = [];
  for (const members of groups.values()) {
    const own = members.filter((r) => asinSales(r) != null);
    const groupOnly = members.filter((r) => asinSales(r) == null);
    let ownSum = 0;
    for (const r of own) {
      units.push({ row: r, sales: asinSales(r)! });
      ownSum += asinSales(r)!;
    }
    if (!groupOnly.length) continue;
    // Đại diện: ASIN đứng cao nhất trên search trong các con chưa có số riêng
    const rep = groupOnly.reduce((best, r) => (r.hit.page * 1000 + r.hit.position < best.hit.page * 1000 + best.hit.position ? r : best));
    const group = Math.max(...groupOnly.map((r) => parentSales(r) ?? r.metrics?.monthlySales ?? 0));
    units.push({ row: rep, sales: Math.max(0, own.length ? group - ownSum : group) });
  }
  return units;
}

const sumUnits = (units: SalesUnit[]) => units.reduce((sum, u) => sum + u.sales, 0);
const sumSales = (rows: NicheResearchRow[]) => sumUnits(salesUnits(rows));
/**
 * Listing "mới" để đánh giá ngách (11/12/2026): listing lâu năm team không cạnh tranh được → chỉ số ngách tính sẵn theo
 * các mốc tuổi listing (3 / 6 / 12 tháng), màn Khám phá ngách mặc định 12 tháng. Thiếu ngày SellerSprite thì ước tính
 * từ mã ASIN; vẫn không rõ thì không tính.
 */
export const LISTING_AGE_WINDOWS = ["90", "180", "365"] as const;
export type ListingAgeWindow = (typeof LISTING_AGE_WINDOWS)[number];
export const FRESH_MAX_DAYS = 365;
/** Số ngày lên kệ: SellerSprite, không có thì ước tính từ mã ASIN (asin-age.ts). */
const listingDays = (row: NicheResearchRow) => rowListingDays(row).days;
export const isFreshRow = (row: NicheResearchRow, maxDays: number = FRESH_MAX_DAYS) => {
  const days = listingDays(row);
  return days != null && days <= maxDays;
};

const isNewWinner = (u: SalesUnit) => (listingDays(u.row) ?? 9999) <= 120 && u.sales >= 50;
const topUnit = (units: SalesUnit[]) => units.reduce<SalesUnit | null>((best, u) => (!best || u.sales > best.sales ? u : best), null);

function countBy<T>(items: T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
}

export interface NicheSummary {
  niche: string;
  group: string;
  count: number;
  sales: number;
  avgSales: number;
  /** ASIN có sales ≥ 100/tháng. */
  winners: number;
  /** ASIN lên kệ ≤ 120 ngày mà đã có sales ≥ 50/tháng — dấu hiệu ngách mới nổi. */
  newWinners: number;
  avgPrice: number | null;
  fbaPct: number | null;
  podFba: number;
  podFbm: number;
  podSales: number;
  materials: string;
  forms: string;
  topAsin: string;
  topSales: number | null;
}

export function summarizeNiches(rows: NicheResearchRow[]): NicheSummary[] {
  const byNiche = new Map<string, NicheResearchRow[]>();
  for (const row of rows) {
    const niche = row.classification?.niche ?? "(chưa phân loại)";
    byNiche.set(niche, [...(byNiche.get(niche) ?? []), row]);
  }
  return Array.from(byNiche.entries())
    .map(([niche, items]) => {
      const units = salesUnits(items);
      const prices = items.map((r) => r.metrics?.price).filter((p): p is number => p != null);
      const withFulfillment = items.filter((r) => normalizeFulfillment(r.metrics?.fulfillment ?? ""));
      const top = topUnit(units);
      const total = sumUnits(units);
      const labels = items.map(businessModelLabel);
      return {
        niche,
        group: items[0].classification?.nicheGroup ?? "",
        count: items.length,
        sales: total,
        avgSales: units.length ? Math.round(total / units.length) : 0,
        winners: units.filter((u) => u.sales >= 100).length,
        newWinners: units.filter(isNewWinner).length,
        avgPrice: prices.length ? Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(2)) : null,
        fbaPct: withFulfillment.length
          ? Math.round(
              (100 * withFulfillment.filter((r) => normalizeFulfillment(r.metrics!.fulfillment) !== "FBM").length) /
                withFulfillment.length,
            )
          : null,
        podFba: labels.filter((l) => l === "POD-FBA").length,
        podFbm: labels.filter((l) => l === "POD-FBM").length,
        podSales: sumSales(items.filter(isPodRow)),
        materials: countBy(items, (r) => r.classification?.material ?? "unknown"),
        forms: countBy(items, (r) => r.classification?.form ?? "unknown"),
        topAsin: top?.row.hit.asin ?? items[0].hit.asin,
        topSales: top?.sales ?? null,
      };
    })
    .sort((a, b) => b.sales - a.sales);
}

/** Loại sản phẩm của ASIN: AI gắn theo từng ASIN; lượt cũ chưa có thì dùng phôi của lượt (mặc định ornament). */
export function rowProductType(row: NicheResearchRow, fallback = "ornament"): string {
  return row.classification?.productType || fallback || "ornament";
}

export interface KeywordSummary {
  keyword: string;
  searchVolume: number | null;
  cpc: number | null;
  bidMin: number | null;
  bidMax: number | null;
  /** Lượt mua/tháng từ keyword, % đổi search volume tháng gần nhất, số ASIN chạy QC toàn Amazon, CPR. */
  purchases: number | null;
  trend: number | null;
  sponsoredAsins: number | null;
  spr: number | null;
  /** Số ASIN (trong các ASIN đã tra keyword) có keyword này. */
  asinCount: number;
  /** Số ASIN rank tự nhiên ≤ 20. */
  organicTop: number;
  /** Số ASIN đang chạy quảng cáo (có SP rank). */
  adCount: number;
  bestOrganic: { rank: number; asin: string } | null;
  bestAd: { rank: number; page: number | null; asin: string } | null;
  /** Tổng sales/tháng của các ASIN có keyword này (mỗi ASIN cha tính một lần). */
  sales: number;
  niches: string;
}

/** Gom keyword của mọi ASIN: keyword nào nhiều đối thủ cùng rank / cùng chạy QC. */
export function summarizeKeywords(rows: NicheResearchRow[], maxRank = 20): KeywordSummary[] {
  const byKeyword = new Map<string, { keyword: string; items: Array<{ row: NicheResearchRow; k: NicheResearchRow["keywords"][number] }> }>();
  for (const row of rows) {
    for (const k of row.keywords) {
      const key = k.keyword.toLowerCase().trim();
      if (!key) continue;
      const entry = byKeyword.get(key) ?? { keyword: k.keyword, items: [] };
      entry.items.push({ row, k });
      byKeyword.set(key, entry);
    }
  }
  return Array.from(byKeyword.values())
    .map(({ keyword, items }) => {
      let bestOrganic: KeywordSummary["bestOrganic"] = null;
      let bestAd: KeywordSummary["bestAd"] = null;
      for (const { row, k } of items) {
        if (k.organicRank != null && (!bestOrganic || k.organicRank < bestOrganic.rank)) {
          bestOrganic = { rank: k.organicRank, asin: row.hit.asin };
        }
        if (k.adRank != null && (!bestAd || k.adRank < bestAd.rank)) {
          bestAd = { rank: k.adRank, page: k.adRankPage ?? null, asin: row.hit.asin };
        }
      }
      return {
        keyword,
        searchVolume: items.reduce<number | null>((max, { k }) => (k.searchVolume != null ? Math.max(max ?? 0, k.searchVolume) : max), null),
        cpc: items.find(({ k }) => k.cpc != null)?.k.cpc ?? null,
        bidMin: items.find(({ k }) => k.bidMin != null)?.k.bidMin ?? null,
        bidMax: items.find(({ k }) => k.bidMax != null)?.k.bidMax ?? null,
        purchases: items.find(({ k }) => k.purchases != null)?.k.purchases ?? null,
        trend: searchVolumeTrend(items.find(({ k }) => (k.monthlySearches?.length ?? 0) >= 2)?.k ?? {}),
        sponsoredAsins: items.find(({ k }) => k.sponsoredAsins != null)?.k.sponsoredAsins ?? null,
        spr: items.find(({ k }) => k.spr != null)?.k.spr ?? null,
        asinCount: new Set(items.map(({ row }) => row.hit.asin)).size,
        organicTop: items.filter(({ k }) => k.organicRank != null && k.organicRank <= maxRank).length,
        adCount: items.filter(({ k }) => k.adRank != null).length,
        bestOrganic,
        bestAd,
        sales: sumSales(Array.from(new Set(items.map(({ row }) => row)))),
        niches: countBy(items.map(({ row }) => row), (r) => r.classification?.niche ?? "?"),
      };
    })
    .sort((a, b) => (b.searchVolume ?? -1) - (a.searchVolume ?? -1) || b.asinCount - a.asinCount);
}

export interface BlankSummary {
  productType: string;
  material: string;
  count: number;
  sales: number;
  avgSales: number;
  winners: number;
  newWinners: number;
  avgPrice: number | null;
  podFba: number;
  podFbm: number;
  /** Ngách bán nhiều nhất trên phôi này. */
  niches: string;
  topAsin: string;
  topSales: number | null;
  topImage?: string;
  topTitle?: string;
}

/** Gom theo phôi = loại sản phẩm + chất liệu (vd ornament · acrylic). */
export function summarizeBlanks(rows: NicheResearchRow[], fallbackType = "ornament"): BlankSummary[] {
  const groups = new Map<string, NicheResearchRow[]>();
  for (const row of rows) {
    const key = `${rowProductType(row, fallbackType)}|${row.classification?.material ?? "unknown"}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return Array.from(groups.entries())
    .map(([key, items]) => {
      const [productType, material] = key.split("|");
      const units = salesUnits(items);
      const total = sumUnits(units);
      const prices = items.map((r) => r.metrics?.price).filter((p): p is number => p != null);
      const labels = items.map(businessModelLabel);
      const topU = topUnit(units);
      const top = topU?.row ?? items[0];
      const nicheSales = new Map<string, number>();
      for (const u of units) {
        const niche = u.row.classification?.niche ?? "?";
        nicheSales.set(niche, (nicheSales.get(niche) ?? 0) + u.sales);
      }
      return {
        productType,
        material,
        count: items.length,
        sales: total,
        avgSales: units.length ? Math.round(total / units.length) : 0,
        winners: units.filter((u) => u.sales >= 100).length,
        newWinners: units.filter(isNewWinner).length,
        avgPrice: prices.length ? Number((prices.reduce((a, b) => a + b, 0) / prices.length).toFixed(2)) : null,
        podFba: labels.filter((l) => l === "POD-FBA").length,
        podFbm: labels.filter((l) => l === "POD-FBM").length,
        niches: Array.from(nicheSales.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([n]) => n)
          .join(", "),
        topImage: top.hit.image || top.metrics?.image || undefined,
        topTitle: top.metrics?.title || top.hit.title || undefined,
        topAsin: top.hit.asin,
        topSales: topU?.sales ?? null,
      };
    })
    .sort((a, b) => b.sales - a.sales);
}

/** Tóm tắt thị trường của một lượt chạy (một ngách) — lưu sẵn vào niche_research_runs.summary cho màn Tổng quan. */
export interface RunSummary {
  asinCount: number;
  podCount: number;
  /** "parent" = mọi tổng / đếm theo sales không cộng lặp số cả nhóm (salesUnits). Tóm tắt cũ không có → API tính lại. */
  salesBasis?: "parent";
  /** Tổng sales/tháng của mọi ASIN / của ASIN POD — số riêng ASIN nếu có, không thì số cả nhóm tính một lần. */
  totalSales: number;
  podSales: number;
  /** ASIN bán ≥ 100/tháng. */
  winners: number;
  /** Lên kệ ≤ 120 ngày mà đã bán ≥ 50/tháng. */
  newWinners: number;
  medianPrice: number | null;
  fbaPct: number | null;
  /** Trung vị số review của 10 ASIN bán chạy nhất — thấp = người mới dễ vào. */
  top10MedianReviews: number | null;
  /** Số review trung bình của mọi ASIN có số review (bản tóm tắt cũ chưa có — API tính bù). */
  avgReviews?: number | null;
  /** Phần sales của 3 ASIN đầu trên tổng — cao = thị trường tập trung vào vài ASIN. */
  top3SharePct: number | null;
  /** % ASIN lạc đề keyword trong số ASIN quét được (bản tóm tắt cũ chưa có — API tính bù). */
  offTopicPct?: number | null;
  /** Tổng units/tháng, tiền bán được ($), số ASIN có số riêng và trung bình trên các ASIN có số riêng. */
  ownUnits?: number;
  ownRevenue?: number;
  ownUnitsCount?: number;
  ownRevenueCount?: number;
  avgUnits?: number | null;
  avgRevenue?: number | null;
  /** Chất liệu chính, vd "wooden 40, acrylic 22". */
  materials: string;
  top: Array<{ asin: string; sales: number | null; price: number | null; reviews: number | null; image: string; title: string }>;
  /**
   * [sales/tháng, số ngày lên kệ] của mọi ASIN — để màn Thị trường đếm lại "Bán tốt" / "Mới nổi" theo ngưỡng
   * người dùng tự đặt. Lượt tóm tắt trước khi có trường này thì không có (API tính bù).
   */
  points?: Array<[number | null, number | null]>;
  /**
   * Cùng các chỉ số nhưng chỉ tính ASIN lên kệ ≤ N ngày (N = 90 / 180 / 365, isFreshRow) — màn Khám phá ngách chọn
   * trong bảng lọc. Tóm tắt cũ chưa có → API / scripts/niche-summary-backfill.ts tính bù.
   */
  byAge?: Record<ListingAgeWindow, AgeSummary>;
  /** Số ASIN đúng chủ đề không rõ ngày lên kệ, kể cả ước tính từ mã ASIN (không nằm trong byAge). */
  unknownAgeCount?: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
}

export type AgeSummary = Omit<RunSummary, "byAge" | "unknownAgeCount">;

export function summarizeRun(allRows: NicheResearchRow[]): RunSummary {
  const onTopic = allRows.filter((r) => !r.offTopic);
  const byAge = Object.fromEntries(
    LISTING_AGE_WINDOWS.map((w) => [w, summarizeRows(allRows.filter((r) => isFreshRow(r, Number(w))))]),
  ) as Record<ListingAgeWindow, AgeSummary>;
  return {
    ...summarizeRows(allRows),
    byAge,
    unknownAgeCount: onTopic.filter((r) => listingDays(r) == null).length,
  };
}

function summarizeRows(allRows: NicheResearchRow[]): AgeSummary {
  const rows = allRows.filter((r) => !r.offTopic); // ASIN lạc đề keyword không tính vào ngách
  const units = salesUnits(rows);
  const bySales = [...units].sort((a, b) => b.sales - a.sales);
  const totalSales = sumUnits(units);
  const pod = rows.filter(isPodRow);
  const withFulfillment = rows.filter((r) => normalizeFulfillment(r.metrics?.fulfillment ?? ""));
  const top3 = bySales.slice(0, 3).reduce((sum, u) => sum + u.sales, 0);
  const unitValues = rows.map((r) => shownSales(r).value).filter((v): v is number => v != null);
  const revValues = rows.map((r) => shownRevenue(r).value).filter((v): v is number => v != null);
  const ownUnits = Math.round(unitValues.reduce((sum, v) => sum + v, 0));
  const ownRevenue = Math.round(revValues.reduce((sum, v) => sum + v, 0));
  return {
    salesBasis: "parent",
    asinCount: rows.length,
    podCount: pod.length,
    totalSales,
    podSales: sumSales(pod),
    ownUnits,
    ownRevenue,
    ownUnitsCount: unitValues.length,
    ownRevenueCount: revValues.length,
    avgUnits: unitValues.length ? Math.round(ownUnits / unitValues.length) : null,
    avgRevenue: revValues.length ? Math.round(ownRevenue / revValues.length) : null,
    winners: units.filter((u) => u.sales >= 100).length,
    newWinners: units.filter(isNewWinner).length,
    medianPrice: median(rows.map((r) => r.metrics?.price).filter((p): p is number => p != null)),
    fbaPct: withFulfillment.length
      ? Math.round(
          (100 * withFulfillment.filter((r) => normalizeFulfillment(r.metrics!.fulfillment) !== "FBM").length) /
            withFulfillment.length,
        )
      : null,
    top10MedianReviews: median(
      bySales.slice(0, 10).map((u) => u.row.metrics?.reviews).filter((n): n is number => n != null),
    ),
    top3SharePct: totalSales > 0 ? Math.round((100 * top3) / totalSales) : null,
    offTopicPct: allRows.length ? Math.round((100 * (allRows.length - rows.length)) / allRows.length) : null,
    avgReviews: (() => {
      const reviews = rows.map((r) => r.metrics?.reviews).filter((n): n is number => n != null);
      return reviews.length ? Math.round(reviews.reduce((a, b) => a + b, 0) / reviews.length) : null;
    })(),
    materials: countBy(rows, (r) => r.classification?.material ?? "unknown")
      .split(", ")
      .slice(0, 3)
      .join(", "),
    points: units.map((u) => [u.sales, listingDays(u.row)]),
    top: bySales.slice(0, 3).map(({ row: r, sales }) => ({
      asin: r.hit.asin,
      sales,
      price: r.metrics?.price ?? null,
      reviews: r.metrics?.reviews ?? null,
      image: r.hit.image || r.metrics?.image || "",
      title: (r.metrics?.title || r.hit.title).slice(0, 120),
    })),
  };
}
