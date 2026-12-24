import { getDatabaseClient, getLatestListingForTrelloCard, getListingTemplate, type DataScope } from "@/lib/db";
import { batchFailureReasons } from "@/lib/batch-failures";
import { executeSingleTrelloListing } from "@/lib/trello-listing-processor";
import { listingErrorMessage } from "@/lib/listing-error";
import { notifyLarkEventBestEffort } from "@/lib/lark-notifications";
import JSZip from "jszip";
import type { SalesChannel } from "@/lib/types";
import { attachFileToTrelloCard, fetchTrelloCardDetail, selectTrelloListingImageAttachments, parseTrelloCardTitle } from "@/lib/trello";
import { resolveListingTemplateForBrand } from "@/lib/listing-template-resolver";
import { createAmazonTemplate } from "@/lib/excel-automation";
import { getTrelloServerCredentials } from "@/lib/trello-server-config";
import { publicRequestOrigin, publishTrelloListingImages } from "@/lib/amazon-listing-image-publisher";
import { runWithConcurrency } from "@/lib/run-with-concurrency";
import { objectStorageDriver, putStoredObject, r2KeyPrefix } from "@/lib/object-storage";
import type { AmazonTemplateItem } from "@/lib/excel-batch";
import { mergedVariationParentSku, newVariationParentSku, skusInVariationSets, splitVariationSets } from "@/lib/sku-variation";
import { invalidateCachePattern } from "@/lib/redis";
import { listingReviewNote } from "@/lib/validation";

export interface TrelloListingBatchRecord {
  id: string;
  team_id: string;
  actor_id: string;
  brand_profile_id: string;
  brand_name: string | null;
  shop_id: string;
  shop_name: string | null;
  template_id: string;
  template_name: string | null;
  marketplace: string;
  model: string | null;
  sales_channel: SalesChannel | null;
  parent_sku: string | null;
  /** NULL = tự gộp thẻ cùng bộ thành parent/child; merged = mọi thẻ vào một parent mới. */
  variation_mode: "single" | "merged" | null;
  status: "queued" | "running" | "paused" | "completed" | "cancelled" | "failed";
  total_cards: number;
  completed_cards: number;
  failed_cards: number;
  concurrency: number;
  zip_r2_key: string | null;
  zip_url: string | null;
  zip_filename: string | null;
  excel_combined_r2_key: string | null;
  excel_combined_url: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface TrelloListingBatchItemRecord {
  id: string;
  batch_id: string;
  card_id: string;
  card_name: string;
  sku: string | null;
  item_name: string | null;
  /** Template của phôi trên thẻ; NULL = template của batch. */
  template_id: string | null;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;
  current_stage: string | null;
  stage_message: string | null;
  listing_id: string | null;
  trello_attachment_id: string | null;
  excel_r2_key: string | null;
  excel_url: string | null;
  excel_filename: string | null;
  error_message: string | null;
  attempt_count: number;
  timings_ms: Record<string, number>;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// In-memory registry of running batch abort controllers so user can pause/cancel immediately
// Để trên globalThis: mỗi route của Next có thể nạp một bản module riêng.
const batchRegistry = globalThis as typeof globalThis & {
  listingBatchControllers?: Map<string, AbortController>;
  listingBatchWorkers?: Set<string>;
  listingBatchFilesBuilding?: Set<string>;
};
const batchControllers = (batchRegistry.listingBatchControllers ??= new Map());
/** Batch vừa chạy xong, server đang dựng file: tải lúc này sẽ dựng trùng lần nữa. */
export const batchFilesBuilding = (batchRegistry.listingBatchFilesBuilding ??= new Set());
const activeBatchWorkerRunning = (batchRegistry.listingBatchWorkers ??= new Set());

export async function createTrelloListingBatch(params: {
  teamId: string;
  actorId: string;
  brandProfileId: string;
  brandName?: string;
  shopId: string;
  shopName?: string;
  templateId: string;
  templateName?: string;
  marketplace?: "US" | "UK" | "DE";
  model?: string;
  salesChannel?: SalesChannel;
  parentSku?: string;
  variationMode?: "single" | "merged";
  concurrency?: number;
  cards: Array<{ id: string; name: string; templateId?: string }>;
  publicOrigin?: string;
}): Promise<TrelloListingBatchRecord> {
  const sql = await getDatabaseClient();
  const {
    teamId,
    actorId,
    brandProfileId,
    brandName = "Brand",
    shopId,
    shopName = "Shop",
    templateId,
    templateName = "Template",
    marketplace = "US",
    model = "gpt-5-mini",
    salesChannel,
    parentSku,
    variationMode,
    concurrency = 2,
    cards,
    publicOrigin,
  } = params;

  if (cards.length === 0) {
    throw new Error("Không có thẻ Trello nào để tạo Batch Listing.");
  }

  // 1. Create batch record
  const [batch] = await sql<TrelloListingBatchRecord[]>`
    INSERT INTO trello_listing_batches (
      team_id, actor_id, brand_profile_id, brand_name,
      shop_id, shop_name, template_id, template_name,
      marketplace, model, sales_channel, parent_sku, variation_mode, concurrency, total_cards, status
    ) VALUES (
      ${teamId}, ${actorId}, ${brandProfileId}, ${brandName},
      ${shopId}, ${shopName}, ${templateId}, ${templateName},
      ${marketplace}, ${model}, ${salesChannel ?? null}, ${parentSku || null}, ${variationMode ?? null}, ${concurrency}, ${cards.length}, 'running'
    )
    RETURNING *;
  `;

  // 2. Create batch items
  for (const card of cards) {
    const { sku, itemName } = parseTrelloCardTitle(card.name);
    await sql`
      INSERT INTO trello_listing_batch_items (
        batch_id, card_id, card_name, sku, item_name, template_id, status, progress, stage_message
      ) VALUES (
        ${batch.id}, ${card.id}, ${card.name}, ${sku || null}, ${itemName || null}, ${card.templateId ?? null},
        'queued', 0, 'Đang chờ đến lượt xử lý...'
      );
    `;
  }

  // 3. Trigger worker process in background (detached promise)
  setTimeout(() => {
    void processBatchQueue(batch.id, publicOrigin);
  }, 100);

  return batch;
}

export async function getActiveListingBatches(teamId?: string, actorId?: string): Promise<{
  activeBatches: TrelloListingBatchRecord[];
  activeItems: Record<string, TrelloListingBatchItemRecord[]>;
}> {
  const sql = await getDatabaseClient();
  const batches = actorId
    ? await sql<TrelloListingBatchRecord[]>`
        SELECT * FROM trello_listing_batches
        WHERE actor_id = ${actorId}
          AND (
            status IN ('running', 'paused', 'queued')
            OR (status IN ('completed', 'failed', 'cancelled') AND updated_at > NOW() - INTERVAL '10 minutes')
          )
        ORDER BY created_at DESC
        LIMIT 5;
      `
    : await sql<TrelloListingBatchRecord[]>`
        SELECT * FROM trello_listing_batches
        WHERE status IN ('running', 'paused', 'queued')
           OR (status IN ('completed', 'failed', 'cancelled') AND updated_at > NOW() - INTERVAL '10 minutes')
        ORDER BY created_at DESC
        LIMIT 5;
      `;

  // 1 truy vấn cho mọi batch (trước đây 1 truy vấn / batch)
  const activeItems: Record<string, TrelloListingBatchItemRecord[]> = {};
  for (const b of batches) activeItems[b.id] = [];
  if (batches.length) {
    const items = await sql<TrelloListingBatchItemRecord[]>`
      SELECT * FROM trello_listing_batch_items
      WHERE batch_id IN ${sql(batches.map((b) => b.id))}
      ORDER BY created_at ASC;
    `;
    for (const item of items) activeItems[item.batch_id]?.push(item);
  }

  void resumeInterruptedBatches(batches, activeItems).catch((error) => console.error("[Batch Worker] Không chạy tiếp được batch bị ngắt:", error));
  return { activeBatches: batches, activeItems };
}

/** Server khởi động lại (deploy) giữa chừng thì worker mất, batch đứng ở "running": đưa thẻ dở về hàng chờ và chạy tiếp. */
async function resumeInterruptedBatches(
  batches: TrelloListingBatchRecord[],
  itemsByBatch: Record<string, TrelloListingBatchItemRecord[]>,
): Promise<void> {
  for (const batch of batches) {
    if (batch.status !== "running" || activeBatchWorkerRunning.has(batch.id)) continue;
    const lastActivity = Math.max(...[batch, ...(itemsByBatch[batch.id] ?? [])].map((row) => new Date(row.updated_at).getTime()));
    if (Date.now() - lastActivity < 3 * 60_000) continue;
    const sql = await getDatabaseClient();
    await sql`
      UPDATE trello_listing_batch_items
      SET status = 'queued', progress = 0, stage_message = 'Server vừa khởi động lại, đang chờ chạy tiếp...', updated_at = NOW()
      WHERE batch_id = ${batch.id} AND status = 'running';
    `;
    void processBatchQueue(batch.id);
  }
}

export async function getListingBatchDetail(batchId: string): Promise<{
  batch: TrelloListingBatchRecord | null;
  items: TrelloListingBatchItemRecord[];
}> {
  const sql = await getDatabaseClient();
  const [batch] = await sql<TrelloListingBatchRecord[]>`
    SELECT * FROM trello_listing_batches WHERE id = ${batchId} LIMIT 1;
  `;
  if (!batch) return { batch: null, items: [] };

  const items = await sql<TrelloListingBatchItemRecord[]>`
    SELECT * FROM trello_listing_batch_items
    WHERE batch_id = ${batchId}
    ORDER BY created_at ASC;
  `;
  return { batch, items };
}

export async function listListingBatchHistory(limit = 30): Promise<TrelloListingBatchRecord[]> {
  const sql = await getDatabaseClient();
  return await sql<TrelloListingBatchRecord[]>`
    SELECT * FROM trello_listing_batches
    ORDER BY created_at DESC
    LIMIT ${limit};
  `;
}

export async function pauseListingBatch(batchId: string): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE trello_listing_batches
    SET status = 'paused', updated_at = NOW()
    WHERE id = ${batchId} AND status = 'running';
  `;
  batchControllers.get(batchId)?.abort(new Error("Batch đã bị tạm dừng bởi người dùng."));
  batchControllers.delete(batchId);
}

export async function resumeListingBatch(batchId: string, publicOrigin?: string): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE trello_listing_batches
    SET status = 'running', updated_at = NOW()
    WHERE id = ${batchId} AND status = 'paused';
  `;
  setTimeout(() => {
    void processBatchQueue(batchId, publicOrigin);
  }, 100);
}

export async function cancelListingBatch(batchId: string): Promise<void> {
  const sql = await getDatabaseClient();
  batchControllers.get(batchId)?.abort(new Error("Batch đã bị hủy bởi người dùng."));
  batchControllers.delete(batchId);

  await sql`
    UPDATE trello_listing_batch_items
    SET status = 'cancelled', stage_message = 'Đã hủy theo yêu cầu batch', updated_at = NOW()
    WHERE batch_id = ${batchId} AND status = 'queued';
  `;

  await sql`
    UPDATE trello_listing_batches
    SET status = 'cancelled', completed_at = NOW(), updated_at = NOW()
    WHERE id = ${batchId};
  `;

  // Các thẻ đã viết xong trước khi hủy vẫn cần file của bộ.
  void (async () => {
    const { batch, items } = await getListingBatchDetail(batchId);
    const completedCards = items.filter((item) => item.status === "completed");
    if (!batch || completedCards.length === 0) return;
    if (batch.sales_channel === "FBM") await attachVariationSetFiles(await resolveBatchItems(batch, completedCards));
  })().catch((error) => console.error(`[Batch Worker ${batchId}] Không đính được file sau khi hủy:`, error));
}

export async function retryBatchItem(itemId: string, publicOrigin?: string): Promise<void> {
  const sql = await getDatabaseClient();
  const [item] = await sql<TrelloListingBatchItemRecord[]>`
    UPDATE trello_listing_batch_items
    SET status = 'queued', progress = 0, error_message = NULL, stage_message = 'Đang chờ thử lại...', updated_at = NOW()
    WHERE id = ${itemId}
    RETURNING *;
  `;
  if (!item) return;

  await sql`
    UPDATE trello_listing_batches
    SET status = 'running', updated_at = NOW()
    WHERE id = ${item.batch_id} AND status IN ('completed', 'failed', 'paused');
  `;

  setTimeout(() => {
    void processBatchQueue(item.batch_id, publicOrigin);
  }, 100);
}

export async function retryAllFailedBatchItems(batchId: string, publicOrigin?: string): Promise<void> {
  const sql = await getDatabaseClient();
  await sql`
    UPDATE trello_listing_batch_items
    SET status = 'queued', progress = 0, error_message = NULL, stage_message = 'Đang chờ thử lại...', updated_at = NOW()
    WHERE batch_id = ${batchId} AND status = 'failed';
  `;

  await sql`
    UPDATE trello_listing_batches
    SET status = 'running', updated_at = NOW()
    WHERE id = ${batchId};
  `;

  setTimeout(() => {
    void processBatchQueue(batchId, publicOrigin);
  }, 100);
}

/**
 * Worker chính xử lý hàng đợi Batch chạy nền trên Server
 */
async function processBatchQueue(batchId: string, publicOrigin?: string): Promise<void> {
  if (activeBatchWorkerRunning.has(batchId)) return;
  activeBatchWorkerRunning.add(batchId);

  const abortController = new AbortController();
  batchControllers.set(batchId, abortController);

  const sql = await getDatabaseClient();

  try {
    while (!abortController.signal.aborted) {
      // 1. Kiểm tra trạng thái batch
      const [batch] = await sql<TrelloListingBatchRecord[]>`
        SELECT * FROM trello_listing_batches WHERE id = ${batchId} LIMIT 1;
      `;
      if (!batch || batch.status !== "running") break;

      const concurrency = Math.max(1, Math.min(4, batch.concurrency || 2));

      // 2. Lấy các item đang chạy xem còn chỗ không
      const runningCountRows = await sql<{ count: string }[]>`
        SELECT COUNT(*)::text as count FROM trello_listing_batch_items
        WHERE batch_id = ${batchId} AND status = 'running';
      `;
      const currentRunning = parseInt(runningCountRows[0]?.count || "0", 10);
      const slotsAvailable = concurrency - currentRunning;

      if (slotsAvailable <= 0) {
        // Đợi 1.5 giây rồi kiểm tra lại
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }

      // 3. Claim các item kế tiếp trong hàng đợi
      const queuedItems = await sql<TrelloListingBatchItemRecord[]>`
        SELECT * FROM trello_listing_batch_items
        WHERE batch_id = ${batchId} AND status = 'queued'
        ORDER BY created_at ASC
        LIMIT ${slotsAvailable};
      `;

      if (queuedItems.length === 0) {
        if (currentRunning === 0) {
          // Toàn bộ các item đã hoàn thành (hoặc failed/cancelled)
          await finalizeBatchCompletion(batchId);
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }

      // 4. Kích hoạt xử lý song song các item đã claim
      for (const item of queuedItems) {
        void executeBatchItemTask({
          batch,
          item,
          publicOrigin,
          signal: abortController.signal,
        });
      }

      await new Promise((r) => setTimeout(r, 800));
    }
  } catch (err: any) {
    console.error(`[Batch Worker ${batchId}] Lỗi tiến trình worker:`, err);
  } finally {
    activeBatchWorkerRunning.delete(batchId);
    if (batchControllers.get(batchId) === abortController) {
      batchControllers.delete(batchId);
    }
  }
}

async function executeBatchItemTask(params: {
  batch: TrelloListingBatchRecord;
  item: TrelloListingBatchItemRecord;
  publicOrigin?: string;
  signal: AbortSignal;
}): Promise<void> {
  const { batch, item, publicOrigin, signal } = params;
  const sql = await getDatabaseClient();

  // Đánh dấu item sang trạng thái running
  await sql`
    UPDATE trello_listing_batch_items
    SET status = 'running', progress = 5, started_at = NOW(), stage_message = 'Bắt đầu xử lý...', updated_at = NOW()
    WHERE id = ${item.id};
  `;

  const scope: DataScope = { teamId: batch.team_id, actorId: batch.actor_id };

  try {
    // Tính theo toàn bộ thẻ của batch, kể cả thẻ lỗi, để bấm "Thử lại" vẫn ra cùng kiểu listing.
    // Chỉ gộp parent/child trong cùng một phôi.
    const templateId = item.template_id ?? batch.template_id;
    const batchCards = await sql<{ card_name: string }[]>`
      SELECT card_name FROM trello_listing_batch_items
      WHERE batch_id = ${batch.id} AND COALESCE(template_id, ${batch.template_id}::text) = ${templateId};
    `;
    const cardSku = (name: string) => parseTrelloCardTitle(name).sku;
    const batchSkus = batchCards.map((card) => cardSku(card.card_name));
    const itemSku = cardSku(item.card_name);
    const mergedParentSku = batch.variation_mode === "merged" ? mergedVariationParentSku(batchSkus) : undefined;
    const inVariationSet = batch.variation_mode !== "single"
      && (Boolean(batch.parent_sku || mergedParentSku) || skusInVariationSets(batchSkus).has(itemSku));
    const result = await executeSingleTrelloListing({
      cardId: item.card_id,
      brandProfileId: batch.brand_profile_id,
      shopId: batch.shop_id,
      templateId,
      marketplace: (batch.marketplace as any) || "US",
      model: batch.model || undefined,
      salesChannel: batch.sales_channel || undefined,
      inVariationSet,
      parentSku: batch.parent_sku || undefined,
      newParentSku: mergedParentSku ?? newVariationParentSku(itemSku, batchSkus),
      scope,
      publicOrigin,
      signal,
      skipNotification: true,
      attachesSetFileLater: true,
      emit: (event) => {
        if (event.type === "progress") {
          void sql`
            UPDATE trello_listing_batch_items
            SET progress = ${event.progress}, current_stage = ${event.stage},
                stage_message = ${event.message}, timings_ms = ${JSON.stringify(event.timings_ms)},
                updated_at = NOW()
            WHERE id = ${item.id};
          `.catch(() => {});
        } else if (event.type === "warning") {
          void sql`
            UPDATE trello_listing_batch_items
            SET stage_message = ${event.message}, updated_at = NOW()
            WHERE id = ${item.id};
          `.catch(() => {});
        }
      },
    });

    // Thành công
    const reviewNote = listingReviewNote(result.listing.result.policy_validation.errors);
    await sql`
      UPDATE trello_listing_batch_items
      SET status = 'completed', progress = 100, current_stage = 'complete',
          stage_message = ${reviewNote || "Đã hoàn tất listing."},
          listing_id = ${result.listing.id},
          trello_attachment_id = ${result.trelloAttachment?.id || null},
          sku = ${result.sku},
          item_name = ${result.itemName},
          timings_ms = ${JSON.stringify(result.timings_ms)},
          completed_at = NOW(), updated_at = NOW()
      WHERE id = ${item.id};
    `;

    // Cập nhật số lượng hoàn thành trên batch
    await sql`
      UPDATE trello_listing_batches
      SET completed_cards = (
        SELECT COUNT(*) FROM trello_listing_batch_items WHERE batch_id = ${batch.id} AND status = 'completed'
      ), updated_at = NOW()
      WHERE id = ${batch.id};
    `;
  } catch (err: any) {
    const isCancelled = signal.aborted || String(err?.message || "").includes("hủy") || String(err?.message || "").includes("ngắt");
    await sql`
      UPDATE trello_listing_batch_items
      SET status = ${isCancelled ? "cancelled" : "failed"},
          progress = ${isCancelled ? 0 : 100},
          error_message = ${isCancelled ? null : listingErrorMessage(err)},
          stage_message = ${isCancelled ? "Đã dừng." : "Chưa tạo được."},
          completed_at = NOW(), updated_at = NOW()
      WHERE id = ${item.id};
    `;

    await sql`
      UPDATE trello_listing_batches
      SET failed_cards = (
        SELECT COUNT(*) FROM trello_listing_batch_items WHERE batch_id = ${batch.id} AND status = 'failed'
      ), updated_at = NOW()
      WHERE id = ${batch.id};
    `;
  }
}

interface ResolvedBatchItem {
  batchItemId: string;
  cardId: string;
  item: AmazonTemplateItem;
  reviewNote: string;
  templateId: string;
  template: NonNullable<Awaited<ReturnType<typeof getListingTemplate>>>;
}

function safeFilePart(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function groupByTemplate(entries: ResolvedBatchItem[]): ResolvedBatchItem[][] {
  const groups = new Map<string, ResolvedBatchItem[]>();
  for (const entry of entries) groups.set(entry.templateId, [...(groups.get(entry.templateId) ?? []), entry]);
  return [...groups.values()];
}

async function zipFiles(files: Array<{ name: string; workbook: Buffer }>): Promise<Buffer> {
  const zip = new JSZip();
  for (const file of files) zip.file(file.name, file.workbook);
  return zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
}

async function resolveBatchItems(
  batch: TrelloListingBatchRecord,
  completedCards: TrelloListingBatchItemRecord[],
  signal?: AbortSignal,
): Promise<ResolvedBatchItem[]> {
  const scope = { teamId: batch.team_id, actorId: batch.actor_id };
  const { apiKey, token } = getTrelloServerCredentials();
  const resolvedItems: Array<ResolvedBatchItem | null> = Array(completedCards.length).fill(null);
  const errors: string[] = [];
  // File template nặng: 200 thẻ cùng phôi chỉ đọc một lần.
  const templateCache = new Map<string, ReturnType<typeof resolveListingTemplateForBrand>>();
  const templateFor = (templateId: string, brand: { id: string; name: string }) => {
    const key = `${templateId}:${brand.id}`;
    const cached = templateCache.get(key) ?? resolveListingTemplateForBrand(scope, templateId, brand);
    templateCache.set(key, cached);
    return cached;
  };

  await runWithConcurrency(completedCards, 6, async (item, index) => {
    try {
      const stored = await getLatestListingForTrelloCard(scope, item.card_id, item.sku || undefined);
      if (!stored) throw new Error("không tìm thấy listing đã lưu");
      if (!stored.input.brand || !stored.input.brand_profile_id) {
        throw new Error("listing chưa có Brand hợp lệ");
      }

      const resolvedTemplate = await templateFor(item.template_id ?? batch.template_id, {
        id: stored.input.brand_profile_id,
        name: stored.input.brand,
      });
      if (!resolvedTemplate) {
        throw new Error(`Brand ${stored.input.brand} chưa có template`);
      }

      let imageUrls: string[] = [];
      if (/^[a-fA-F0-9]{24}$/.test(item.card_id)) {
        const card = await fetchTrelloCardDetail(item.card_id, apiKey, token, signal).catch(() => null);
        if (card) {
          imageUrls = await publishTrelloListingImages({
            scope,
            cardId: card.id,
            attachments: selectTrelloListingImageAttachments(card, stored.input.configuration?.sales_channel),
            apiKey,
            token,
            publicOrigin: publicRequestOrigin(),
            signal,
          }).catch(() => []);
        }
      }

      if (imageUrls.length === 0) {
        imageUrls = (stored.input.images || []).slice(0, 7).map((image) =>
          typeof image === "string" ? image : image.download_url || image.data_url || "",
        ).filter(Boolean);
      }

      const listing = stored.current_listing || stored.result.listing;
      resolvedItems[index] = {
        batchItemId: item.id,
        cardId: item.card_id,
        reviewNote: listingReviewNote(stored.result.policy_validation.errors),
        templateId: resolvedTemplate.id,
        template: resolvedTemplate,
        item: {
          sku: stored.input.internal_name || item.sku || "SKU",
          in_variation_set: stored.input.configuration?.variation_set,
          parent_sku: stored.input.configuration?.variation_parent_sku,
          new_parent_sku: stored.input.configuration?.variation_new_parent_sku,
          image_urls: imageUrls,
          brand: stored.input.brand,
          listing: {
            title: listing.title,
            bullet_points: listing.bullet_points,
            description: listing.description,
            backend_search_terms: listing.backend_search_terms,
          },
          product_information: stored.input.product_information,
        },
      };
    } catch (err: any) {
      errors.push(`${item.card_name || item.card_id}: ${err?.message || "lỗi"}`);
      // File vẫn được tạo từ các thẻ còn lại, nên phải ghi rõ thẻ nào không có trong file.
      const sql = await getDatabaseClient();
      await sql`
        UPDATE trello_listing_batch_items
        SET stage_message = ${`Thẻ này không có trong file Excel: ${err?.message || "lỗi"}`}, updated_at = NOW()
        WHERE id = ${item.id};
      `.catch(() => null);
    }
  });

  const successful = resolvedItems.filter((entry): entry is ResolvedBatchItem => Boolean(entry));
  if (successful.length === 0) {
    throw new Error(`Không thể tạo file Excel tổng hợp: ${errors.join("; ")}`);
  }
  return successful;
}

/**
 * Tự động tạo file Excel tổng hợp cho Batch và lưu trữ lên Cloudflare R2 (nếu có cấu hình)
 */
export async function generateAndSaveBatchExcel(batchId: string, signal?: AbortSignal): Promise<{
  fileName: string;
  bytes: Uint8Array;
  contentType: string;
  publicUrl: string;
  resolvedItems: ResolvedBatchItem[];
}> {
  const { batch, items } = await getListingBatchDetail(batchId);
  if (!batch) {
    throw new Error("Không tìm thấy batch listing.");
  }

  const completedCards = items.filter((i) => i.status === "completed");
  if (completedCards.length === 0) {
    throw new Error("Batch chưa có thẻ nào hoàn tất thành công.");
  }

  const successful = await resolveBatchItems(batch, completedCards, signal);
  const groups = groupByTemplate(successful);
  const files: Array<{ name: string; workbook: Buffer; extension: string }> = [];
  await runWithConcurrency(groups, 2, async (entries) => {
    const { template } = entries[0];
    const build = () => createAmazonTemplate(
      template.workbook, template.original_filename, entries.map((entry) => entry.item), template.metadata.variation,
    );
    // Một phôi lỗi không được làm mất file của các phôi khác: thử lại một lần, vẫn lỗi thì ghi rõ lên từng thẻ.
    const file = await build().catch(build).catch((error: unknown) => {
      console.error(`[Batch Excel] Không dựng được file ${template.name}:`, error);
      return null;
    });
    if (!file) {
      const db = await getDatabaseClient();
      await db`
        UPDATE trello_listing_batch_items
        SET stage_message = ${`Listing đã lưu nhưng chưa dựng được file ${template.phoi_name}. Bấm tên phôi ở Lịch Sử Batch để tải riêng.`}, updated_at = NOW()
        WHERE id IN ${db(entries.map((entry) => entry.batchItemId))};
      `.catch(() => null);
      return;
    }
    files.push({ name: `${safeFilePart(template.name)}-${entries.length}-sku${file.extension}`, workbook: file.workbook, extension: file.extension });
  });
  if (files.length === 0) throw new Error("Không dựng được file Excel nào cho batch.");
  // Nhiều phôi: một file ZIP, mỗi phôi một file Excel vì mỗi phôi là một mẫu Amazon khác nhau.
  const result = groups.length === 1 ? files[0] : { workbook: await zipFiles(files), extension: ".zip" };

  const safeBatchId = safeFilePart(batch.id);
  const shopPart = safeFilePart(batch.shop_name || "shop");
  const fileName = `batch-${safeBatchId}-${shopPart}-combined${result.extension}`;
  const isMacro = result.extension === ".xlsm";
  const contentType = result.extension === ".zip" ? "application/zip" : isMacro
    ? "application/vnd.ms-excel.sheet.macroEnabled.12"
    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  const bytes = new Uint8Array(result.workbook);
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || (process.env.NODE_ENV === "production" ? "https://ncehub.net" : "http://localhost:2411");
  let publicUrl = `${baseUrl}/api/trello/batch-jobs/${batchId}/excel`;
  let objectKey: string | null = null;

  try {
    // Máy dev dùng chung kho R2 với production: chạy thử thì trả file trực tiếp, không ghi lên đó.
    if (objectStorageDriver() === "r2" && process.env.NODE_ENV === "production") {
      const { createHash } = await import("node:crypto");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      objectKey = `${r2KeyPrefix()}/public/batch-excels/${safeBatchId}/${fileName}`;
      await putStoredObject({
        key: objectKey,
        bytes,
        contentType,
        sha256,
        contentDisposition: `attachment; filename="${fileName}"`,
        metadata: { purpose: "batch-excel-combined", batchId },
      });
      const customR2PublicUrl = process.env.R2_PUBLIC_URL?.trim() || process.env.R2_PUBLIC_DEV_URL?.trim();
      if (customR2PublicUrl) {
        // Tên file giữ nguyên khi tạo lại, thêm mốc giờ để không tải trúng bản cũ trong cache.
        publicUrl = `${customR2PublicUrl.replace(/\/+$/, "")}/${objectKey}?v=${Date.now()}`;
      }
    }
  } catch (storageErr) {
    console.error("[Batch Excel] Lỗi khi upload lên R2, fallback về API route:", storageErr);
  }

  const sql = await getDatabaseClient();
  await sql`
    UPDATE trello_listing_batches
    SET excel_combined_r2_key = ${objectKey},
        excel_combined_url = ${publicUrl},
        updated_at = NOW()
    WHERE id = ${batchId};
  `;

  return { fileName, bytes, contentType, publicUrl, resolvedItems: successful };
}

/** Listing có biến thể: đính cùng một file của cả bộ lên mọi thẻ trong bộ, mở thẻ nào cũng tải được đúng file để up. */
async function attachVariationSetFiles(resolvedItems: ResolvedBatchItem[]): Promise<void> {
  for (const group of groupByTemplate(resolvedItems)) await attachTemplateSetFiles(group);
}

async function attachTemplateSetFiles(resolvedItems: ResolvedBatchItem[]): Promise<void> {
  const template = resolvedItems[0]?.template;
  if (!template?.metadata.variation) return;
  const { apiKey, token } = getTrelloServerCredentials();
  const sql = await getDatabaseClient();
  const cards = resolvedItems.map((entry) => ({ ...entry.item, cardId: entry.cardId, batchItemId: entry.batchItemId, reviewNote: entry.reviewNote }));

  for (const set of splitVariationSets(cards)) {
    const inSet = new Set(set.items.map((item) => item.batchItemId));
    const file = await createAmazonTemplate(
      template.workbook,
      template.original_filename,
      resolvedItems.filter((entry) => inSet.has(entry.batchItemId)).map((entry) => entry.item),
      template.metadata.variation,
    );
    const fileName = `${safeFilePart(set.parentSku.toLowerCase())}-amazon-template${file.extension}`;
    const mimeType = file.extension === ".xlsm"
      ? "application/vnd.ms-excel.sheet.macroEnabled.12"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    await runWithConcurrency(set.items, 3, async (item) => {
      const attachment = await attachFileToTrelloCard(item.cardId, file.workbook, fileName, mimeType, apiKey, token)
        .catch((error) => {
          console.error(`[Batch Excel] Không đính được file của bộ ${set.parentSku} lên thẻ ${item.cardId}:`, error);
          return null;
        });
      await sql`
        UPDATE trello_listing_batch_items
        SET trello_attachment_id = ${attachment?.id ?? null},
            excel_filename = ${attachment ? fileName : null},
            stage_message = ${(item.reviewNote ? `${item.reviewNote} ` : "") + (attachment
              ? `Đã đính file chung của bộ (${set.items.length} biến thể).`
              : "Listing đã lưu nhưng chưa đính được file lên Trello. Tải file tổng hợp ở Lịch Sử Batch.")},
            updated_at = NOW()
        WHERE id = ${item.batchItemId};
      `;
    });
  }
  // Bảng Trello trên web đọc lại thẻ để thấy file vừa đính.
  await invalidateCachePattern("trello:listing:*").catch(() => null);
}

/**
 * Đóng gói hoàn tất Batch (tạo file ZIP tổng hợp nếu có các file Excel)
 */
async function finalizeBatchCompletion(batchId: string): Promise<void> {
  const sql = await getDatabaseClient();
  const [batch] = await sql<TrelloListingBatchRecord[]>`
    SELECT * FROM trello_listing_batches WHERE id = ${batchId} LIMIT 1;
  `;
  if (!batch || batch.status === "completed") return;

  const items = await sql<TrelloListingBatchItemRecord[]>`
    SELECT * FROM trello_listing_batch_items WHERE batch_id = ${batchId};
  `;

  const completedCount = items.filter((i) => i.status === "completed").length;
  const failedCount = items.filter((i) => i.status === "failed").length;

  const finalStatus =
    completedCount === 0 && failedCount > 0
      ? "failed"
      : "completed";

  await sql`
    UPDATE trello_listing_batches
    SET status = ${finalStatus},
        completed_cards = ${completedCount},
        failed_cards = ${failedCount},
        completed_at = NOW(),
        updated_at = NOW()
    WHERE id = ${batchId};
  `;

  console.log(`[Batch Worker ${batchId}] Đã hoàn tất: ${completedCount}/${items.length} thẻ thành công, ${failedCount} lỗi.`);

  const skuList = items
    .filter((i) => i.status === "completed" && i.sku)
    .map((i) => i.sku as string);
  const skuPreview = skuList.slice(0, 5).join(", ");
  const remaining = skuList.length > 5 ? ` (+${skuList.length - 5} SKU)` : "";
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || (process.env.NODE_ENV === "production" ? "https://ncehub.net" : "http://localhost:2411");
  let downloadUrl = `${baseUrl}/api/trello/batch-jobs/${batchId}/excel`;

  if (completedCount > 0) {
    batchFilesBuilding.add(batchId);
    try {
      const generated = await generateAndSaveBatchExcel(batchId);
      if (generated?.publicUrl) {
        downloadUrl = generated.publicUrl;
      }
      batchFilesBuilding.delete(batchId);
      await attachVariationSetFiles(generated.resolvedItems);
    } catch (excelErr) {
      console.error(`[Batch Worker ${batchId}] Không thể tự động tạo file Excel tổng hợp:`, excelErr);
    } finally {
      batchFilesBuilding.delete(batchId);
    }
  }

  const failureLines = batchFailureReasons(items).slice(0, 5).map((reason) => `• Lỗi ${reason}`);
  if (completedCount > 0 && failedCount === 0) {
    await notifyLarkEventBestEffort(
      { teamId: batch.team_id, actorId: batch.actor_id },
      "listing",
      [
        `🎉 **Batch Listing đã hoàn tất: ${completedCount}/${items.length} thẻ thành công**`,
        batch.shop_name || batch.template_name ? `• Shop: ${batch.shop_name || "Mặc định"} | Template: ${batch.template_name || "Mặc định"}` : "",
        skuList.length > 0 ? `• SKU: ${skuPreview}${remaining}` : "",
        `• 📥 **Link tải file:** ${downloadUrl}`,
      ].filter(Boolean),
    );
  } else if (completedCount > 0 && failedCount > 0) {
    await notifyLarkEventBestEffort(
      { teamId: batch.team_id, actorId: batch.actor_id },
      "listing",
      [
        `⚠️ **Batch Listing hoàn tất một phần: ${completedCount}/${items.length} thẻ thành công, ${failedCount} thẻ thất bại**`,
        batch.shop_name || batch.template_name ? `• Shop: ${batch.shop_name || "Mặc định"} | Template: ${batch.template_name || "Mặc định"}` : "",
        skuList.length > 0 ? `• SKU thành công: ${skuPreview}${remaining}` : "",
        ...failureLines,
        `• 📥 **Link tải file:** ${downloadUrl}`,
      ].filter(Boolean),
    );
  } else {
    await notifyLarkEventBestEffort(
      { teamId: batch.team_id, actorId: batch.actor_id },
      "listing",
      [
        `❌ **Batch Listing thất bại toàn bộ: 0/${items.length} thẻ thành công (${failedCount} thẻ lỗi)**`,
        batch.shop_name || batch.template_name ? `• Shop: ${batch.shop_name || "Mặc định"} | Template: ${batch.template_name || "Mặc định"}` : "",
        ...failureLines,
      ].filter(Boolean),
    );
  }
}
