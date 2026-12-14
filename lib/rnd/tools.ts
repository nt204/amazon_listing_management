import { getHelium10PlaywrightConfig, mineHelium10Keywords } from "@/lib/helium10-playwright";
import {
  ALL_EVENTS,
  loadInternalLaunchCohorts,
  loadInternalNicheStats,
  loadInternalProductStats,
  loadMarketClusters,
  loadPpcProvenTerms,
  query,
  resolveEventLifecycle,
} from "./engine";
import type { RndToolDescriptor } from "./types";

export interface RndToolResult {
  toolName: string;
  status: "ok" | "unavailable" | "error";
  summary: string;
  evidenceCount: number;
  durationMs: number;
  data?: unknown;
  error?: string;
}

export function listRegisteredTools(): RndToolDescriptor[] {
  const hasH10KeywordApi = Boolean(
    process.env.HELIUM10_COOKIES?.trim() ||
      process.env.HELIUM10_SINGLE_COOKIES?.trim() ||
      process.env.HELIUM10_XRAY_COOKIES?.trim() ||
      process.env.HELIUM10_API_KEY?.trim() ||
      process.env.HELIUM10_COOKIE?.trim()
  );
  const hasMockupKey = Boolean(
    process.env.CHEAPKEYAI_IMAGE_API_KEY?.trim() ||
      process.env.CHEAPKEYAI_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim()
  );

  return [
    {
      name: "accounting_intelligence",
      label: "Accounting, Orders & Launch Cohorts",
      category: "internal",
      capabilityStatus: "available",
      dataSource: "accounting_sku_master + accounting_sku_monthly + fbm",
      cachePolicy: "Live Postgres aggregate",
    },
    {
      name: "ppc_search_terms",
      label: "PPC Proven Search Terms",
      category: "keyword",
      capabilityStatus: "available",
      dataSource: "ppc_sale_kw_summary (pre-aggregated)",
      cachePolicy: "Daily summary table",
    },
    {
      name: "niche_research_xray",
      label: "Niche Research & H10 Xray Cache",
      category: "market",
      capabilityStatus: "available",
      dataSource: "niche_research_items (deduped Parent ASIN) + helium10_xray_cache",
      cachePolicy: "14-day snapshot cache",
    },
    {
      name: "new_releases_pulse",
      label: "Amazon Hot New Releases",
      category: "market",
      capabilityStatus: "available",
      dataSource: "nr_items + nr_runs",
      cachePolicy: "Twice-weekly Mon/Thu crawl",
    },
    {
      name: "store_research",
      label: "Store Research (Đối thủ)",
      category: "market",
      capabilityStatus: "available",
      dataSource: "niche_store_requests + niche_research_runs",
      cachePolicy: "On-demand store crawl",
    },
    {
      name: "asin_child_sales",
      label: "ASIN Child Sales (Biến thể)",
      category: "market",
      capabilityStatus: "available",
      dataSource: "niche_asin_child_sales",
      cachePolicy: "On-demand ASIN lookup",
    },
    {
      name: "event_calendar",
      label: "Event & Seasonality Calendar (2026–2027)",
      category: "seasonal",
      capabilityStatus: "available",
      dataSource: "Internal Event Registry + 35-day launch deadline",
      cachePolicy: "Deterministic calendar",
    },
    {
      name: "mockup_image_gen",
      label: "Concept Visual Generator (Mockup AI)",
      category: "creative",
      capabilityStatus: hasMockupKey ? "available" : "unavailable",
      unavailableReason: hasMockupKey ? undefined : "Chưa cấu hình CHEAPKEYAI_IMAGE_API_KEY / CHEAPKEYAI_API_KEY",
      dataSource: "CheapKeyAI gpt-image-2-c",
      cachePolicy: "On-demand per concept",
    },
    {
      name: "h10_cerebro_magnet",
      label: "Helium 10 Cerebro & Search Volume",
      category: "keyword",
      capabilityStatus: "available",
      unavailableReason: hasH10KeywordApi
        ? undefined
        : "Đang dùng kho Search Volume & Cerebro đã lưu; cấu hình thêm Helium 10 Cookie trong Cài đặt để quét live.",
      dataSource: "ppc_keyword_search_volume + Helium 10 Cerebro Playwright",
      cachePolicy: "24h keyword cache + live Cerebro",
    },
    {
      name: "h10_black_box",
      label: "Helium 10 Black Box",
      category: "market",
      capabilityStatus: "unavailable",
      unavailableReason: "Chưa có adapter/API Helium 10 Black Box trong NCE HUB.",
      dataSource: "Not connected",
      cachePolicy: "N/A",
    },
    {
      name: "sourcing_api",
      label: "Supplier Sourcing & MOQ API",
      category: "sourcing",
      capabilityStatus: "unavailable",
      unavailableReason: "Chưa kết nối API báo giá nhà cung cấp; dùng New Product Financial Simulator.",
      dataSource: "Manual / Simulator",
      cachePolicy: "N/A",
    },
  ];
}

export async function researchSearchTermsWithH10(params: {
  keyword?: string;
  asin?: string;
  asins?: string[];
  limit?: number;
}): Promise<{
  source: "helium10_live" | "helium10_cache" | "none";
  keywords: Array<{
    term: string;
    searchVolume: number | null;
    searchVolumeTrend: number | null;
    cpc: number | null;
    keywordSales: number | null;
    competingProducts: number | null;
    iqScore: number | null;
  }>;
}> {
  const limit = params.limit ?? 15;
  const kw = (params.keyword ?? "").trim().toLowerCase();
  const tokens = kw
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3)
    .slice(0, 3);
  const whereKw = tokens.length
    ? `AND (${tokens.map((_, i) => `keyword ~* $${i + 1}`).join(" OR ")})`
    : "";
  const sqlParams = tokens.map((t) => `\\m${t}\\M`);

  const { rows: cached } = await query<{
    keyword: string;
    search_volume: number | null;
    search_volume_trend: string | number | null;
    cpc: number | null;
    competing_products: number | null;
  }>(
    `SELECT keyword, search_volume, search_volume_trend, cpc, competing_products
     FROM keyword_search_volumes
     WHERE search_volume IS NOT NULL AND search_volume > 0 ${whereKw}
     ORDER BY search_volume DESC
     LIMIT ${limit}`,
    sqlParams
  ).catch(() => ({ rows: [] }));

  const targetAsins = Array.from(
    new Set([...(params.asins ?? []), ...(params.asin ? [params.asin] : [])].map((a) => a.trim()).filter(Boolean))
  ).slice(0, 3);

  if (cached.length >= 8 && targetAsins.length <= 1) {
    return {
      source: "helium10_cache",
      keywords: cached.map((r) => ({
        term: r.keyword,
        searchVolume: r.search_volume,
        searchVolumeTrend: r.search_volume_trend != null ? Number(r.search_volume_trend) : null,
        cpc: r.cpc != null ? Number(r.cpc) : null,
        keywordSales: null,
        competingProducts: r.competing_products,
        iqScore: null,
      })),
    };
  }

  // Always use dedicated H10 Xray account ("xray") for AI R&D when configured — Single Multi-ASIN Cerebro call
  if (targetAsins.length > 0 || kw.length >= 4) {
    try {
      const xrayCfg = await getHelium10PlaywrightConfig("xray").catch(() => null);
      const account = xrayCfg?.cookies?.trim() ? "xray" : "single";
      const merged = new Map<string, {
        term: string;
        searchVolume: number | null;
        searchVolumeTrend: number | null;
        cpc: number | null;
        keywordSales: number | null;
        competingProducts: number | null;
        iqScore: number | null;
      }>();

      const addRows = (rows: Array<{
        keyword: string;
        search_volume: number | null;
        search_volume_trend?: number | null;
        cpc: number | null;
        keyword_sales?: number | null;
        competing_products?: number | null;
        iq_score?: number | null;
      }>) => {
        for (const k of rows) {
          const key = k.keyword.trim().toLowerCase();
          if (!key) continue;
          const prev = merged.get(key);
          const sv = k.search_volume ?? null;
          if (!prev || (sv ?? 0) > (prev.searchVolume ?? 0)) {
            merged.set(key, {
              term: k.keyword.trim(),
              searchVolume: sv,
              searchVolumeTrend: k.search_volume_trend ?? prev?.searchVolumeTrend ?? null,
              cpc: k.cpc ?? prev?.cpc ?? null,
              keywordSales: k.keyword_sales ?? prev?.keywordSales ?? null,
              competingProducts: k.competing_products ?? prev?.competingProducts ?? null,
              iqScore: k.iq_score ?? prev?.iqScore ?? null,
            });
          }
        }
      };

      if (targetAsins.length > 0) {
        const cerebroRes = await mineHelium10Keywords({
          account,
          asins: targetAsins,
          marketplace: "US",
          limit,
          directApiOnly: true,
          reuseSearchSince: new Date(Date.now() - 7 * 86400 * 1000),
        }).catch(() => null);
        if (cerebroRes && cerebroRes.keywords.length > 0) {
          addRows(cerebroRes.keywords);
        }
      }

      if (merged.size < 5 && kw.length >= 4) {
        const magnetRes = await mineHelium10Keywords({
          account,
          keyword: kw,
          marketplace: "US",
          limit,
          directApiOnly: true,
          reuseSearchSince: new Date(Date.now() - 7 * 86400 * 1000),
        }).catch(() => null);
        if (magnetRes && magnetRes.keywords.length > 0) {
          addRows(magnetRes.keywords);
        }
      }

      if (merged.size > 0) {
        const sorted = Array.from(merged.values())
          .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0))
          .slice(0, limit);
        return {
          source: "helium10_live",
          keywords: sorted,
        };
      }
    } catch {
      // Fallback to cached rows if H10 cookie is missing/expired
    }
  }

  if (cached.length > 0) {
    return {
      source: "helium10_cache",
      keywords: cached.map((r) => ({
        term: r.keyword,
        searchVolume: r.search_volume,
        searchVolumeTrend: r.search_volume_trend != null ? Number(r.search_volume_trend) : null,
        cpc: r.cpc != null ? Number(r.cpc) : null,
        keywordSales: null,
        competingProducts: r.competing_products,
        iqScore: null,
      })),
    };
  }

  return { source: "none", keywords: [] };
}

export async function executeRndTool(
  toolName: string,
  teamId: string,
  input: { keyword?: string; horizonDays?: number } = {}
): Promise<RndToolResult> {
  const started = Date.now();
  const reg = listRegisteredTools().find((t) => t.name === toolName);
  if (!reg) {
    return {
      toolName,
      status: "error",
      summary: `Tool "${toolName}" không tồn tại trong Tool Registry.`,
      evidenceCount: 0,
      durationMs: Date.now() - started,
      error: "UNKNOWN_TOOL",
    };
  }
  if (reg.capabilityStatus === "unavailable") {
    return {
      toolName,
      status: "unavailable",
      summary: reg.unavailableReason ?? `Tool ${reg.label} hiện chưa khả dụng.`,
      evidenceCount: 0,
      durationMs: Date.now() - started,
    };
  }

  try {
    if (toolName === "accounting_intelligence") {
      const [productStats, nicheStats, cohorts] = await Promise.all([
        loadInternalProductStats(teamId),
        loadInternalNicheStats(teamId),
        loadInternalLaunchCohorts(teamId),
      ]);
      return {
        toolName,
        status: "ok",
        summary: `Đã đọc ${productStats.size} nhóm phôi, ${nicheStats.length} ngách nội bộ và ${cohorts.size} Launch Cohorts (gồm cả SKU 0 đơn).`,
        evidenceCount: productStats.size + nicheStats.length,
        durationMs: Date.now() - started,
        data: { productStats, nicheStats, cohorts },
      };
    }

    if (toolName === "ppc_search_terms") {
      const terms = await loadPpcProvenTerms(teamId);
      return {
        toolName,
        status: "ok",
        summary: `Tìm thấy ${terms.length} search terms đã ra >= 2 đơn trong ppc_sale_kw_summary.`,
        evidenceCount: terms.length,
        durationMs: Date.now() - started,
        data: { terms },
      };
    }

    if (toolName === "niche_research_xray") {
      const market = await loadMarketClusters(teamId);
      const { rows: xrayRows } = await query<{ cnt: string }>(
        `SELECT COUNT(*)::int AS cnt FROM helium10_xray_cache`
      ).catch(() => ({ rows: [{ cnt: "0" }] }));
      const xrayCount = Number(xrayRows[0]?.cnt) || 0;
      return {
        toolName,
        status: "ok",
        summary: `Đọc ${market.rawNicheRowsCount} dòng Niche Research -> ${market.clusters.length} cụm thị trường (đã loại trùng ${market.dedupedRemovedCount} Child ASIN) + ${xrayCount} bản ghi Xray cache.`,
        evidenceCount: market.clusters.length + xrayCount,
        durationMs: Date.now() - started,
        data: market,
      };
    }

    if (toolName === "new_releases_pulse") {
      const { rows } = await query<{ cnt: string }>(
        `SELECT COUNT(DISTINCT i.asin)::int AS cnt
         FROM nr_items i JOIN nr_runs r ON r.id = i.run_id
         WHERE r.started_at >= (now() - INTERVAL '14 days')`
      ).catch(() => ({ rows: [{ cnt: "0" }] }));
      const cnt = Number(rows[0]?.cnt) || 0;
      return {
        toolName,
        status: "ok",
        summary: `Kiểm tra bảng Hot New Releases 14 ngày qua: ${cnt} ASIN mới nổi.`,
        evidenceCount: cnt,
        durationMs: Date.now() - started,
        data: { count: cnt },
      };
    }

    if (toolName === "store_research") {
      const { rows } = await query<{ cnt: string; asins: string }>(
        `SELECT COUNT(*)::int AS cnt, COALESCE(SUM(asin_count), 0)::int AS asins
         FROM niche_store_requests WHERE team_id = $1`,
        [teamId]
      ).catch(() => ({ rows: [{ cnt: "0", asins: "0" }] }));
      const cnt = Number(rows[0]?.cnt) || 0;
      const asins = Number(rows[0]?.asins) || 0;
      return {
        toolName,
        status: "ok",
        summary: `Đã đối chiếu ${cnt} store đối thủ (${asins} ASIN) trong Store Research.`,
        evidenceCount: asins || cnt,
        durationMs: Date.now() - started,
        data: { storeCount: cnt, asinCount: asins },
      };
    }

    if (toolName === "asin_child_sales") {
      const { rows } = await query<{ cnt: string }>(
        `SELECT COUNT(*)::int AS cnt FROM niche_asin_child_sales`
      ).catch(() => ({ rows: [{ cnt: "0" }] }));
      const cnt = Number(rows[0]?.cnt) || 0;
      return {
        toolName,
        status: "ok",
        summary: `Đã kiểm tra ${cnt} bản ghi doanh số cấp Child ASIN trong niche_asin_child_sales.`,
        evidenceCount: cnt,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === "event_calendar") {
      const horizon = input.horizonDays ?? 120;
      const now = new Date();
      const active = ALL_EVENTS.filter((ev) => {
        const lc = resolveEventLifecycle(ev.eventDate, now);
        return lc.lifecycleStatus === "active_window" || (lc.daysUntil !== null && lc.daysUntil > 0 && lc.daysUntil <= horizon);
      });
      return {
        toolName,
        status: "ok",
        summary: `Phát hiện ${active.length} sự kiện trong tầm nhìn ${horizon} ngày còn đủ thời gian trước hạn launch (-35 ngày).`,
        evidenceCount: active.length,
        durationMs: Date.now() - started,
        data: { activeEvents: active.map((e) => e.name) },
      };
    }

    if (toolName === "h10_cerebro_magnet") {
      const h10 = await researchSearchTermsWithH10({ keyword: input.keyword, limit: 20 });
      return {
        toolName,
        status: "ok",
        summary:
          h10.keywords.length > 0
            ? `Helium 10 (${h10.source === "helium10_live" ? "Live Cerebro/Magnet" : "Search Volume Cache"}) trả về ${h10.keywords.length} từ khóa (top: "${h10.keywords[0].term}" — ${h10.keywords[0].searchVolume?.toLocaleString("en-US") ?? "?"}/th).`
            : "Chưa có từ khóa khớp từ Helium 10 (kiểm tra Cookie H10 hoặc dùng PPC Search Terms bổ sung).",
        evidenceCount: h10.keywords.length,
        durationMs: Date.now() - started,
        data: { source: h10.source, keywords: h10.keywords.slice(0, 10) },
      };
    }

    return {
      toolName,
      status: "ok",
      summary: `Tool ${reg.label} sẵn sàng.`,
      evidenceCount: 0,
      durationMs: Date.now() - started,
    };
  } catch (err: any) {
    return {
      toolName,
      status: "error",
      summary: `Lỗi thực thi ${reg.label}: ${err?.message ?? "Unknown error"}`,
      evidenceCount: 0,
      durationMs: Date.now() - started,
      error: err?.message ?? "TOOL_ERROR",
    };
  }
}
