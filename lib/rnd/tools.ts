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
  const hasH10KeywordApi = Boolean(process.env.HELIUM10_API_KEY?.trim() || process.env.HELIUM10_COOKIE?.trim());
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
      label: "Helium 10 Cerebro & Magnet",
      category: "keyword",
      capabilityStatus: hasH10KeywordApi ? "available" : "unavailable",
      unavailableReason: hasH10KeywordApi
        ? undefined
        : "Chưa cấu hình HELIUM10_API_KEY / session Cerebro-Magnet; dùng PPC Search Terms & Niche keywords thay thế.",
      dataSource: "Helium 10 Keyword API",
      cachePolicy: "24h keyword cache",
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
