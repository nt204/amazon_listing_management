import { resolveSkuForSearchTerm } from "./sku-extractor";

// Export KW bản "Full": mỗi dòng đã tick là 1 dòng Excel (không gộp theo keyword), đủ cột như bảng trên màn hình.

export interface KwExportSourceRow {
  customerSearchTerm: string;
  campaignName: string;
  adGroupName?: string;
  portfolioName?: string;
  sku?: string;
  adType?: string;
  matchType?: string;
  currentBid?: number;
  impressions?: number;
  clicks: number;
  spend: number;
  sales?: number;
  orders: number;
  searchVolume?: number | null;
  estImpressionShare?: number | null;
  organicRank?: number | null;
  sponsoredRank?: number | null;
  grouped?: boolean;
}

export interface KwExportColumn {
  header: string;
  key: string;
  width: number;
  numFmt?: string;
}

export type KwExportRow = Record<string, string | number | null>;

const COLUMNS: KwExportColumn[] = [
  { header: "SKU", key: "sku", width: 18 },
  { header: "Keyword", key: "term", width: 40 },
  { header: "Bid", key: "bid", width: 10, numFmt: "0.00" },
  { header: "Ad Type", key: "adType", width: 10 },
  { header: "Match Type", key: "matchType", width: 13 },
  { header: "Campaign", key: "campaign", width: 50 },
  { header: "Bid hiện tại", key: "currentBid", width: 12, numFmt: "0.00" },
  { header: "SV", key: "sv", width: 10, numFmt: "#,##0" },
  { header: "IS ước tính (%)", key: "impressionShare", width: 15, numFmt: "0.0" },
  { header: "Org Rank", key: "orgRank", width: 10 },
  { header: "Spon Rank", key: "sponRank", width: 10 },
  { header: "Impression", key: "impressions", width: 12, numFmt: "#,##0" },
  { header: "Clicks", key: "clicks", width: 9, numFmt: "#,##0" },
  { header: "CTR", key: "ctr", width: 9, numFmt: "0.00%" },
  { header: "Spend", key: "spend", width: 11, numFmt: "$#,##0.00" },
  { header: "Sales", key: "sales", width: 11, numFmt: "$#,##0.00" },
  { header: "Orders", key: "orders", width: 9, numFmt: "#,##0" },
  { header: "CVR", key: "cvr", width: 9, numFmt: "0.0%" },
  { header: "CPC", key: "cpc", width: 9, numFmt: "$0.00" },
  { header: "ACOS", key: "acos", width: 10, numFmt: "0.0%" },
];

// Cột chỉ có ở bảng chi tiết: dòng tổng không có dữ liệu thì bỏ hẳn cột
const DETAIL_ONLY = new Set(["adType", "matchType", "campaign", "currentBid"]);

// SV / rank chưa có dữ liệu (null, 0, -1) → ô trống
const positive = (v: number | null | undefined) => (v != null && v > 0 ? Number(v) : null);

export function buildFullKwExport(
  source: KwExportSourceRow[],
  selectedSku: string,
  bidForCpc: (cpc: number) => number,
): { columns: KwExportColumn[]; rows: KwExportRow[] } {
  const termKey = (row: KwExportSourceRow) => (row.customerSearchTerm || "").trim().toLowerCase();
  // Đã tick dòng tổng của keyword thì bỏ dòng chi tiết cùng keyword (tránh tính 2 lần, giống lúc lên camp)
  const groupedTerms = new Set(source.filter((r) => r.grouped).map(termKey));
  const rows = source
    .filter((r) => termKey(r) && (r.grouped || !groupedTerms.has(termKey(r))))
    .map((r): KwExportRow => {
      const impressions = Number(r.impressions) || 0;
      const clicks = Number(r.clicks) || 0;
      const spend = Number(r.spend) || 0;
      const sales = Number(r.sales) || 0;
      const orders = Number(r.orders) || 0;
      const cpc = clicks > 0 ? Math.round((spend / clicks) * 100) / 100 : 0;
      const sku = resolveSkuForSearchTerm(r, selectedSku);
      return {
        sku: sku === "UNKNOWN_SKU" ? null : sku,
        term: r.customerSearchTerm.trim(),
        bid: bidForCpc(cpc),
        adType: r.grouped ? null : r.adType || null,
        matchType: r.grouped ? null : r.matchType || null,
        campaign: r.grouped ? null : r.campaignName || null,
        currentBid: r.grouped ? null : positive(r.currentBid),
        sv: positive(r.searchVolume),
        impressionShare: positive(r.searchVolume) ? r.estImpressionShare ?? null : null,
        orgRank: positive(r.organicRank),
        sponRank: positive(r.sponsoredRank),
        impressions,
        clicks,
        ctr: impressions > 0 ? clicks / impressions : 0,
        spend,
        sales,
        orders,
        cvr: clicks > 0 ? orders / clicks : 0,
        cpc: clicks > 0 ? cpc : null,
        acos: sales > 0 ? spend / sales : null,
      };
    });
  const columns = COLUMNS.filter((c) => !DETAIL_ONLY.has(c.key) || rows.some((r) => r[c.key] != null));
  return { columns, rows };
}
