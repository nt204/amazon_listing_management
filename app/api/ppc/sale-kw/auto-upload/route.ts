import { ApiError, authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { normalizeKeywordList, normalizeKeywordText } from "@/lib/ppc/keyword-text";
import { getDatabaseClient } from "@/lib/db";
import { applySaleKwSb, parseSbOverrides, saleKwSbRun } from "@/lib/ppc/sale-kw-sb";
import { invalidateCachePattern } from "@/lib/redis";
import { objectStorageDriver, putStoredObject, r2KeyPrefix } from "@/lib/object-storage";
import { exportSaleKwBulksheetExcel, type SaleKwCampaignPayload } from "@/lib/ppc/service";
import { assertActorPpcStoreActionAccess } from "@/lib/ppc/store-user-access";
import {
  isAsinProductTarget,
  generateSaleKwCampaignTriad,
  normalizeSaleKwDate,
  resolveSkuForSearchTerm,
} from "@/lib/ppc/sku-extractor";
import crypto from "node:crypto";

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
    const actor = await authorize(request, "write", "ppc");
    enforceRequestSize(request);

    const body = await request.json().catch(() => ({}));
    const rawItems: SaleKwItemInput[] = Array.isArray(body?.items) ? body.items : [];
    const directCampaigns = Array.isArray(body?.campaigns) ? body.campaigns : null;
    const requestedStoreName = String(body?.storeName || "").trim();
    const requestedStoreId = String(body?.storeId || "").trim();
    const defaultDailyBudget = Number(body?.dailyBudget) || 5.0;
    const defaultBidVal = Number(body?.defaultBid) || 1.0;
    const globalNegateInSource = Boolean(body?.negateInSource);
    const activeDateStr = normalizeSaleKwDate(String(body?.dateStr || "").trim());
    const activeUser = String(body?.userName || "").trim() || (actor.displayName ? actor.displayName.split(/\s+/)[0] : "Loan");
    const activeAdType = String(body?.adTypeCode || "").trim() || "SP03";
    const requestedRunTypes = [activeAdType, ...(Array.isArray(body?.adTypeCodes) ? body.adTypeCodes.map(String) : [])];
    if (requestedRunTypes.some((t) => /SP04|AUTO/i.test(t))) throw new ApiError("Sale KW chưa hỗ trợ SP04 Auto — chọn SP03, SB01 hoặc SB05.", 400);

    if (rawItems.length === 0 && (!directCampaigns || directCampaigns.length === 0)) {
      throw new ApiError("Không có Search Term nào được chọn để Auto Upload lên Camp Sale KW.", 400);
    }

    const sql = await getDatabaseClient();

    // 1. Resolve store: prioritize explicit requestedStoreName if valid and not ALL
    let storeRow: { id: string; name: string } | null = null;
    if (requestedStoreName && requestedStoreName !== "ALL") {
      const rows = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE LOWER(name) = LOWER(${requestedStoreName}) AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (rows.length > 0) storeRow = rows[0];
    }

    if (!storeRow && requestedStoreId && requestedStoreId !== "ALL") {
      const rows = await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM ppc_stores
        WHERE id = ${requestedStoreId} AND team_id = ${actor.teamId}
        LIMIT 1
      `;
      if (rows.length > 0) storeRow = rows[0];
    }

    if (!storeRow) {
      const itemStoreNames = Array.from(new Set(rawItems.map((i) => i.storeName).filter(Boolean)));
      const itemStoreIds = Array.from(new Set(rawItems.map((i) => i.storeId).filter(Boolean)));
      if (itemStoreNames.length > 1 || itemStoreIds.length > 1) {
        throw new ApiError(
          `Các từ khóa được chọn thuộc nhiều Store khác nhau (${itemStoreNames.join(", ")}). Để tránh nhầm lẫn tài khoản Amazon Ads, vui lòng lọc từng Store trước khi Auto Upload.`,
          400
        );
      }
      const targetStoreName = itemStoreNames[0];
      const targetStoreId = itemStoreIds[0];
      if (itemStoreNames.length === 1 && targetStoreName) {
        const rows = await sql<{ id: string; name: string }[]>`
          SELECT id, name FROM ppc_stores
          WHERE LOWER(name) = LOWER(${targetStoreName}) AND team_id = ${actor.teamId}
          LIMIT 1
        `;
        if (rows.length > 0) storeRow = rows[0];
      } else if (itemStoreIds.length === 1 && targetStoreId) {
        const rows = await sql<{ id: string; name: string }[]>`
          SELECT id, name FROM ppc_stores
          WHERE id = ${targetStoreId} AND team_id = ${actor.teamId}
          LIMIT 1
        `;
        if (rows.length > 0) storeRow = rows[0];
      }
    }

    if (!storeRow) {
      throw new ApiError(
        "Không thể Auto Upload khi chưa xác định Store cụ thể (đang ở chế độ Tất cả Store hoặc thiếu thông tin Store). Vui lòng chọn 1 Store cụ thể trên thanh công cụ để bảo vệ tài khoản.",
        400
      );
    }

    const storeId = storeRow.id;
    const storeName = storeRow.name;

    // Kiểm tra quyền phụ trách store: Chỉ người được phân quyền phụ trách store mới có thể action lên camp Sale KW
    await assertActorPpcStoreActionAccess(actor.teamId, actor.userId, storeId);

    // Cross-validate that all items actually belong to this resolved store
    const conflictingItem = rawItems.find((item) => {
      if (item.storeId && item.storeId !== storeId && item.storeId !== "ALL") return true;
      if (item.storeName && item.storeName.toLowerCase() !== storeName.toLowerCase() && item.storeName !== "ALL") return true;
      return false;
    });
    if (conflictingItem) {
      throw new ApiError(
        `Phát hiện từ khóa "${conflictingItem.customerSearchTerm}" thuộc Store "${conflictingItem.storeName || conflictingItem.storeId}", không khớp với Store đích "${storeName}". Hệ thống đã chặn Auto Upload để tránh upload nhầm tài khoản!`,
        400
      );
    }

    // 2. Chuẩn bị payload danh sách campaigns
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
        storeName: storeName,
        fulfillment: body?.channel === "FBM" ? "FBM" : "FBA",
        overrides: sbOverrides,
        bidPct: Number(sbPcts[run] ?? body?.sbBidPct),
      })));
    }
    if (sbMissing.length) {
      throw new ApiError(`Thiếu thông tin SB, chưa Auto Upload được (xuất file vẫn được):\n${[...new Set(sbMissing)].join("\n")}`, 400);
    }

    const totalKeywords = campaignsPayload.reduce((sum, c) => sum + c.keywords.length, 0);

    // 3. Xuất file Excel chuẩn Amazon Bulksheet
    const buffer = await exportSaleKwBulksheetExcel(campaignsPayload);

    const cleanStore = storeName
      .replace(/[/\\?%*:|"<>]/g, "_")
      .trim()
      .replace(/\s+/g, "_");
    const fileName = `Upload_${cleanStore}_Sale_KW_${campaignsPayload.length}Camps_${totalKeywords}Terms_${exportTimestamp(new Date())}.xlsx`;

    const jobId = crypto.randomUUID();
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const safeStore = storeName.replace(/[^A-Za-z0-9._-]+/g, "-");
    const r2Key = `${r2KeyPrefix()}/ppc-bulk-upload/${safeStore}/${jobId}/${fileName}`;

    if (objectStorageDriver() !== "r2") {
      throw new Error("Auto Upload remote yêu cầu OBJECT_STORAGE_DRIVER=r2.");
    }

    // 4. Upload file lên Cloudflare R2 để Mac mini worker tải về
    await putStoredObject({
      key: r2Key,
      bytes: buffer,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sha256,
      metadata: { purpose: "amazon-ads-bulk-upload", store: safeStore, job: jobId },
    });

    const distinctSkus = Array.from(new Set(campaignsPayload.map((c) => c.sku || c.skus?.[0] || "").filter(Boolean)));

    const actionsPayload = campaignsPayload.flatMap((camp) =>
      camp.keywords.map((kw, idx) => ({
        id: `sale-kw-${jobId.slice(0, 8)}-${idx}`,
        sku: camp.sku || "SALE_KW",
        campaignName: camp.targetCampaignName,
        sourceCampaignName: camp.sourceCampaignName,
        adGroupName: camp.adGroupName || camp.targetCampaignName,
        targetKeyword: kw.customerSearchTerm,
        matchType: kw.matchType || "exact",
        actionType: "CREATE_CAMPAIGN_KW",
        bid: kw.bid,
        dailyBudget: camp.dailyBudget,
        orders: kw.orders,
        sales: kw.sales,
        status: "PENDING",
      }))
    );

    // 5. Ghi nhận tác vụ vào ppc_auto_upload_logs ở trạng thái PENDING để Mac mini worker pick up
    await sql`
      INSERT INTO ppc_auto_upload_logs (
        id, team_id, store_id, file_name, action_count, skus, status, stage,
        file_status, progress_pct, action_ids, actions_payload, r2_key, sha256, updated_at, created_by
      ) VALUES (
        ${jobId}, ${actor.teamId}, ${storeId}, ${fileName}, ${totalKeywords},
        ${sql.json(distinctSkus)}, 'PENDING', 'FILE_READY',
        'SUCCESS', 25, ${sql.json([])}, ${sql.json(actionsPayload)}, ${r2Key}, ${sha256}, NOW(), ${actor.userId}
      )
    `;

    // 6. Đăng ký các từ khóa vào bảng ppc_sale_kw_registry
    try {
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
              state, source, source_job_id, created_at, updated_at
            ) VALUES (
              ${actor.teamId}, ${storeId}, ${storeName},
              ${camp.sourceCampaignId || null}, ${camp.sourceCampaignName},
              ${camp.targetCampaignName}, ${camp.adGroupName || camp.targetCampaignName},
              ${kw.customerSearchTerm}, ${kw.matchType || "exact"},
              ${isProd ? "PRODUCT" : "KEYWORD"}, ${camp.sku || null},
              ${kw.bid || camp.defaultBid || defaultBidVal},
              ${camp.dailyBudget || defaultDailyBudget},
              ${kw.orders || 0}, ${kw.sales || 0}, ${kw.clicks || 0}, ${kw.spend || 0},
              ${(kw.clicks || 0) > 0 ? Math.round(((kw.spend || 0) / (kw.clicks || 1)) * 100) / 100 : 0},
              'pending', 'AUTO_UPLOAD', ${jobId}, NOW(), NOW()
            )
            ON CONFLICT (store_id, target_campaign_name, keyword_text, match_type) DO UPDATE SET
              updated_at = NOW(),
              state = 'pending',
              source_job_id = EXCLUDED.source_job_id,
              orders = EXCLUDED.orders,
              sales = EXCLUDED.sales,
              clicks = EXCLUDED.clicks,
              spend = EXCLUDED.spend,
              bid = EXCLUDED.bid
          `;
        }
      }
      await invalidateCachePattern(`ppc:query:sale-kw:${actor.teamId}:*`).catch(() => {});
    } catch (registryErr) {
      console.error("Lỗi khi ghi nhận vào ppc_sale_kw_registry từ auto-upload:", registryErr);
    }

    return Response.json(
      {
        success: true,
        jobId,
        fileName,
        campaignCount: campaignsPayload.length,
        actionCount: totalKeywords,
        storeName,
        message: `Đã tạo file Bulk và xếp hàng upload trên Mac mini (${campaignsPayload.length} Camp Sale KW mới, ${totalKeywords} Search Terms tiềm năng).`,
      },
      { status: 202 }
    );
  } catch (error) {
    return routeErrorResponse(error, "Lỗi khi xếp hàng Auto Upload Sale KW.", 500);
  }
}
