// lib/ppc/h10-rank-crawl-config.ts
// Cấu hình lượt crawl Helium 10 (Search Volume + Organic/SP Rank) cho PPC, sửa ở Admin → H10:
// store nào, ngưỡng spend 30 ngày, bao lâu thì kéo lại rank. Lượt bấm tay ở Admin và cron hằng tháng đều dùng cấu hình này.
// Không import gì của server để client dùng chung kiểu + hàm hiển thị.

export const H10_RANK_CRAWL_CONFIG_KEY = "ppc_h10_rank_crawl_config";

export type H10RankCrawlConfig = {
  /** Tên store PPC (viết hoa). Rỗng = mọi store của team. */
  stores: string[];
  /** Chỉ quét ASIN có spend SP 30 ngày (snapshot 30D đang dùng) >= ngưỡng này, đơn vị $. 0 = mọi ASIN có trong báo cáo. */
  minSpend: number;
  /** ASIN đã có rank trong bấy nhiêu ngày thì bỏ qua. null = mỗi tháng lịch kéo lại một lần (ngày 1). */
  refreshDays: number | null;
  /** Chỉ ASIN có quảng cáo đang bật (ad, ad group, campaign không paused/archived). */
  activeOnly: boolean;
};

export const DEFAULT_H10_RANK_CRAWL_CONFIG: H10RankCrawlConfig = {
  stores: [],
  minSpend: 0,
  refreshDays: null,
  activeOnly: true,
};

/** Làm sạch giá trị người dùng gửi lên / đọc từ DB: store viết hoa bỏ trùng, số trong khoảng hợp lệ. */
export function normalizeH10RankCrawlConfig(raw: unknown): H10RankCrawlConfig {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof H10RankCrawlConfig, unknown>>;
  const stores = Array.isArray(input.stores)
    ? Array.from(new Set(input.stores.map((s) => String(s).trim().toUpperCase()).filter(Boolean))).sort()
    : DEFAULT_H10_RANK_CRAWL_CONFIG.stores;
  const minSpend = Number(input.minSpend);
  const refreshDays = input.refreshDays == null || input.refreshDays === "" ? null : Math.round(Number(input.refreshDays));
  return {
    stores,
    minSpend: Number.isFinite(minSpend) && minSpend > 0 ? Math.min(100_000, Math.round(minSpend * 100) / 100) : 0,
    refreshDays: refreshDays != null && Number.isFinite(refreshDays) && refreshDays >= 1 ? Math.min(90, refreshDays) : null,
    activeOnly: typeof input.activeOnly === "boolean" ? input.activeOnly : DEFAULT_H10_RANK_CRAWL_CONFIG.activeOnly,
  };
}

/** Mô tả ngắn phạm vi một lượt, lưu vào lịch sử run và dùng để so lượt nào cùng phạm vi. */
export function describeH10RankCrawlScope(config: H10RankCrawlConfig): string {
  return [
    config.stores.length ? config.stores.join(", ") : "Tất cả store",
    config.minSpend > 0 ? `spend 30N ≥ $${config.minSpend}` : "mọi spend",
    config.activeOnly ? "ads đang bật" : "cả ads tạm dừng",
    config.refreshDays ? `kéo lại sau ${config.refreshDays} ngày` : "kéo lại mỗi tháng",
  ].join(" · ");
}
