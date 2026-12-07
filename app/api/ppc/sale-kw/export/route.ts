import { ApiError, authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { normalizeKeywordList, normalizeKeywordText } from "@/lib/ppc/keyword-text";
import { getDatabaseClient } from "@/lib/db";
import { applySaleKwSb, parseSbOverrides, saleKwSbRun } from "@/lib/ppc/sale-kw-sb";
import { invalidateCachePattern } from "@/lib/redis";
import { exportSaleKwBulksheetExcel, type SaleKwCampaignPayload } from "@/lib/ppc/service";
import {
  isAsinProductTarget,
  generateSaleKwCampaignTriad,
  normalizeSaleKwDate,
  resolveSkuForSearchTerm,
} from "@/lib/ppc/sku-extractor";

export const runtime = "nodejs";

export interface SaleKwItemInput {
  customerSearchTerm: string;
  campaignName?: string;
  adGroupName?: string;
  campaignId?: string;
  adGroupId?: string;
  targetKeyword?: string;
  matchType?: string;
  clicks: number;
  orders: number;
  spend: number;
  sales: number;
  cpc?: number;
  sku?: string;
  bid?: number;
  storeId?: string;
  storeName?: string;
}

function exportTimestamp(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${value("year")}${value("month")}${value("day")}_${value("hour")}${value("minute")}${value("second")}`;
}

export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "export", "ppc");
    enforceRequestSize(request);
    const sql = await getDatabaseClient();

    const body = await request.json().catch(() => ({}));
    const storeName = String(body?.storeName || "STORE").trim();
    const rawItems: SaleKwItemInput[] = Array.isArray(body?.items) ? body.items : [];
    const directCampaigns = Array.isArray(body?.campaigns) ? body.campaigns : null;
    const defaultDailyBudget = Number(body?.dailyBudget) || 5.0;
    const defaultBidVal = Number(body?.defaultBid) || 1.0;
    const globalNegateInSource = Boolean(body?.negateInSource);
    const activeDateStr = normalizeSaleKwDate(String(body?.dateStr || "").trim());
    const activeUser = String(body?.userName || "").trim() || (actor.displayName ? actor.displayName.split(/\s+/)[0] : "Loan");
    const activeAdType = String(body?.adTypeCode || "").trim() || "SP03";
    const requestedRunTypes = [activeAdType, ...(Array.isArray(body?.adTypeCodes) ? body.adTypeCodes.map(String) : [])];
    if (requestedRunTypes.some((t) => /SP04|AUTO/i.test(t))) throw new ApiError("Sale KW chưa hỗ trợ SP04 Auto — chọn SP03, SB01 hoặc SB05.", 400);

    if (rawItems.length === 0 && (!directCampaigns || directCampaigns.length === 0)) {
      throw new ApiError("Không có Search Term nào được chọn để lên Camp Sale KW.", 400);
    }

    // Kiểm tra an toàn: Chặn xuất file nếu các Search Term thuộc nhiều Store khác nhau
    const itemStoreNames = Array.from(new Set(rawItems.map((i) => i.storeName).filter(Boolean)));
    const itemStoreIds = Array.from(new Set(rawItems.map((i) => i.storeId).filter(Boolean)));
    if (itemStoreNames.length > 1 || itemStoreIds.length > 1) {
      throw new ApiError(
        `Các từ khóa được chọn thuộc nhiều Store khác nhau (${itemStoreNames.join(", ")}). Để tránh nhầm lẫn tài khoản Amazon Ads, vui lòng lọc từng Store cụ thể trước khi xuất file.`,
        400,
      );
    }

    const requestedStoreId = String(body?.storeId || "").trim();

    // Resolve store id with full precision
    let resolvedStoreId = "";
    let finalStoreName = storeName;
    if (requestedStoreId && requestedStoreId !== "ALL") {
      const storeRes = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE id = ${requestedStoreId} AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (storeRes.length > 0) {
        resolvedStoreId = storeRes[0].id;
        finalStoreName = storeRes[0].name;
      }
    }
    if (!resolvedStoreId && storeName && storeName !== "STORE" && storeName !== "ALL") {
      const storeRes = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE LOWER(name) = LOWER(${storeName}) AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (storeRes.length > 0) {
        resolvedStoreId = storeRes[0].id;
        finalStoreName = storeRes[0].name;
      }
    }
    if (!resolvedStoreId && itemStoreNames.length === 1 && itemStoreNames[0]) {
      const storeRes = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE LOWER(name) = LOWER(${itemStoreNames[0]}) AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (storeRes.length > 0) {
        resolvedStoreId = storeRes[0].id;
        finalStoreName = storeRes[0].name;
      }
    }
    if (!resolvedStoreId && itemStoreIds.length === 1 && itemStoreIds[0]) {
      const storeRes = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE id = ${itemStoreIds[0]} AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (storeRes.length > 0) {
        resolvedStoreId = storeRes[0].id;
        finalStoreName = storeRes[0].name;
      }
    }
    if (!resolvedStoreId && (storeName === "ALL" || storeName === "STORE" || !storeName)) {
      throw new ApiError(
        "Vui lòng chọn 1 Store cụ thể để xuất file Lên Camp Sale KW.",
        400,
      );
    }

    let campaignsPayload: SaleKwCampaignPayload[] = [];

    if (directCampaigns && directCampaigns.length > 0) {
      campaignsPayload = directCampaigns;
    } else {
      // 1. Chỉ lấy Keyword thôi, ASIN bỏ qua hoàn toàn
      const filteredItems = rawItems.filter((it) => !isAsinProductTarget(it.customerSearchTerm));
      if (filteredItems.length === 0) {
        throw new ApiError("Không có Search Term (từ khóa chữ) nào hợp lệ. Đã lọc bỏ ASIN.", 400);
      }

      // 2. Nhóm theo SKU
      const skuMap = new Map<string, SaleKwItemInput[]>();
      for (const item of filteredItems) {
        const sku = resolveSkuForSearchTerm(item);
        if (!skuMap.has(sku)) skuMap.set(sku, []);
        skuMap.get(sku)!.push(item);
      }

      for (const [sku, items] of skuMap.entries()) {
        const triad = generateSaleKwCampaignTriad({
          sku,
          adTypeCode: activeAdType,
          userName: activeUser,
          dateStr: activeDateStr,
        });

        const totalSkuSpend = items.reduce((s, it) => s + (it.spend || 0), 0);
        const totalSkuClicks = items.reduce((s, it) => s + (it.clicks || 0), 0);
        const skuAvgCpc = totalSkuClicks > 0 ? Math.round((totalSkuSpend / totalSkuClicks) * 100) / 100 : defaultBidVal;

        const configs: Array<{ matchTypeLower: "exact" | "phrase" | "broad"; campName: string }> = [
          { matchTypeLower: "exact", campName: triad.exact },
          { matchTypeLower: "phrase", campName: triad.phrase },
          { matchTypeLower: "broad", campName: triad.broad },
        ];

        for (const cfg of configs) {
          // Keyword Text chuẩn hoá (bỏ dấu gạch phân cách Amazon không nhận), trùng sau chuẩn hoá thì bỏ
          const keywords = normalizeKeywordList(items.map((it) => {
            const kwBid = it.bid && it.bid > 0
              ? it.bid
              : it.cpc && it.cpc > 0
                ? Math.max(0.1, Math.round(it.cpc * 100) / 100)
                : it.clicks > 0
                  ? Math.max(0.1, Math.round(((it.spend || 0) / it.clicks) * 100) / 100)
                  : defaultBidVal;

            return {
              customerSearchTerm: it.customerSearchTerm.trim(),
              keyword: normalizeKeywordText(it.customerSearchTerm),
              matchType: cfg.matchTypeLower,
              bid: kwBid,
              orders: it.orders || 0,
              sales: it.sales || 0,
              clicks: it.clicks || 0,
              spend: it.spend || 0,
              sourceCampaignId: it.campaignId || "",
              sourceCampaignName: it.campaignName || "",
              sourceAdGroupId: it.adGroupId || "",
              sourceAdGroupName: it.adGroupName || "",
            };
          }), (k) => k.keyword, (k, keyword) => ({ ...k, keyword }));

          campaignsPayload.push({
            sourceCampaignName: items[0]?.campaignName || sku,
            sourceCampaignId: items[0]?.campaignId || "",
            sourceAdGroupId: items[0]?.adGroupId || "",
            sourceAdGroupName: items[0]?.adGroupName || items[0]?.campaignName || sku,
            targetCampaignName: cfg.campName,
            adGroupName: cfg.campName,
            sku,
            dailyBudget: defaultDailyBudget,
            defaultBid: skuAvgCpc > 0 ? skuAvgCpc : defaultBidVal,
            biddingStrategy: "Dynamic bids - down only",
            negateInSource: globalNegateInSource,
            runType: activeAdType,
            keywords,
          });
        }
      }
    }

    // SB01 / SB05 (theo dạng chạy từng camp): camp Sponsored Brands + creative theo SKU, bid = % CPC
    const sbMissing: string[] = [];
    const sbOverrides = parseSbOverrides(body?.sbOverrides);
    const sbPcts = (body?.sbBidPcts && typeof body.sbBidPcts === "object" ? body.sbBidPcts : {}) as Record<string, unknown>;
    for (const run of ["SB01", "SB05"] as const) {
      const camps = campaignsPayload.filter((c) => saleKwSbRun(c.runType || activeAdType) === run);
      if (camps.length === 0) continue;
      sbMissing.push(...(await applySaleKwSb(camps, {
        run,
        storeName: finalStoreName,
        fulfillment: body?.channel === "FBM" ? "FBM" : "FBA",
        overrides: sbOverrides,
        bidPct: Number(sbPcts[run] ?? body?.sbBidPct),
      })));
    }

    // Xuất file Excel chuẩn Amazon Bulksheet
    const buffer = await exportSaleKwBulksheetExcel(campaignsPayload);

    // Ghi nhận vào ppc_sale_kw_registry
    try {
      if (resolvedStoreId) {
        for (const camp of campaignsPayload) {
          for (const kw of camp.keywords) {
            const isProd =
              kw.customerSearchTerm.toLowerCase().startsWith("b0") ||
              kw.customerSearchTerm.toLowerCase().startsWith("asin=") ||
              kw.customerSearchTerm.toLowerCase().startsWith("category=");

            await sql`
              INSERT INTO ppc_sale_kw_registry (
                team_id, store_id, store_name, source_campaign_id, source_campaign_name,
                target_campaign_name, ad_group_name, keyword_text, match_type,
                target_type, sku, bid, daily_budget, orders, sales, clicks, spend, cpc,
                state, source, created_at, updated_at
              ) VALUES (
                ${actor.teamId}, ${resolvedStoreId}, ${finalStoreName},
                ${camp.sourceCampaignId || null}, ${camp.sourceCampaignName},
                ${camp.targetCampaignName}, ${camp.adGroupName || camp.targetCampaignName},
                ${kw.customerSearchTerm}, ${kw.matchType || "exact"},
                ${isProd ? "PRODUCT" : "KEYWORD"}, ${camp.sku || null},
                ${kw.bid || camp.defaultBid || defaultBidVal},
                ${camp.dailyBudget || defaultDailyBudget},
                ${kw.orders || 0}, ${kw.sales || 0}, ${kw.clicks || 0}, ${kw.spend || 0},
                ${(kw.clicks || 0) > 0 ? Math.round(((kw.spend || 0) / (kw.clicks || 1)) * 100) / 100 : 0},
                'enabled', 'MANUAL_EXPORT', NOW(), NOW()
              )
              ON CONFLICT (store_id, target_campaign_name, keyword_text, match_type) DO UPDATE SET
                updated_at = NOW(),
                orders = EXCLUDED.orders,
                sales = EXCLUDED.sales,
                clicks = EXCLUDED.clicks,
                spend = EXCLUDED.spend,
                bid = EXCLUDED.bid
            `;
          }
        }
        await invalidateCachePattern(`ppc:query:sale-kw:${actor.teamId}:*`).catch(() => {});
      }
    } catch (registryErr) {
      console.error("Lỗi khi ghi nhận vào ppc_sale_kw_registry từ export:", registryErr);
    }

    const cleanStore = storeName
      .replace(/[/\\?%*:|"<>]/g, "_")
      .trim()
      .replace(/\s+/g, "_");
    const totalKeywords = campaignsPayload.reduce((sum, campaign) => sum + campaign.keywords.length, 0);
    const fileName = `Upload_${cleanStore}_Sale_KW_${campaignsPayload.length}Camps_${totalKeywords}Terms_${exportTimestamp(new Date())}.xlsx`;

    const asciiFileName = fileName
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9 ._+()-]+/g, "")
      .replace(/\s+/g, " ")
      .trim() || "Sale_KW_Campaigns.xlsx";

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Lỗi khi xuất file Bulksheet Sale KW.", 500);
  }
}
