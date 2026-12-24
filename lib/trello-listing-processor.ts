import { z } from "zod";
import { generateListing, type ListingGenerationProgress } from "@/lib/ai";
import {
  detectRasterImageMimeType,
  prepareListingImagesForAi,
} from "@/lib/image-processing";
import { ApiError } from "@/lib/api-guard";
import { getBrandProfile, getUserTrelloSettings, saveGeneratedListing, type DataScope } from "@/lib/db";
import { resolveListingTemplateForBrand } from "@/lib/listing-template-resolver";
import { publishTrelloListingImages } from "@/lib/amazon-listing-image-publisher";
import { isTemplateReady } from "@/lib/amazon-template-catalog";
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  isCheapKeyTextModel,
} from "@/lib/models";
import { isTemplateShippingError, listingErrorMessage } from "@/lib/listing-error";
import { fixOrdinals } from "@/lib/listing-sanitizer";
import { getPolicy } from "@/lib/policies";
import { trelloListingInputSchema } from "@/lib/schemas";
import type { SalesChannel, StoredListing } from "@/lib/types";
import { invalidateCachePattern } from "@/lib/redis";
import {
  TRELLO_LISTING_STAGE_UI,
  type TrelloListingStage,
  type TrelloListingStreamEvent,
} from "@/lib/trello-listing-progress";
import {
  dedupeKeywordPhrases,
  fitKeywordPhrases,
  impliedPersonalization,
  mainKeywordFromPhrases,
  attachFileToTrelloCard,
  buildTrelloAiProductInformation,
  downloadTrelloAttachment,
  fetchTrelloCardDetail,
  moveTrelloCard,
  parseTrelloListingDescription,
  parseTrelloCardTitle,
  selectTrelloAiImageAttachments,
  selectTrelloListingImageAttachments,
  trelloOperatorDescription,
  trelloProductLabels,
  type TrelloAttachment,
} from "@/lib/trello";
import { getTrelloServerCredentials } from "@/lib/trello-server-config";
import { notifyLarkEventBestEffort } from "@/lib/lark-notifications";

function throwIfListingCancelled(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw signal.reason || new Error("Người dùng đã ngắt quá trình tạo Listing.");
  }
}

export type ProgressEmitter = (event: TrelloListingStreamEvent) => void;

export interface SingleTrelloListingOptions {
  cardId: string;
  brandProfileId: string;
  marketplace?: "US" | "UK" | "DE";
  productType?: string;
  model?: string;
  shopId: string;
  templateId: string;
  scope: DataScope;
  actorRuleProfile?: string;
  /** Nút FBA/FBM trên màn Listing; không có thì theo kênh của template. */
  salesChannel?: SalesChannel;
  /** Thẻ thuộc một bộ parent/child; không có = listing lẻ như FBA. */
  inVariationSet?: boolean;
  /** Gắn biến thể vào parent có sẵn trên Amazon thay vì tạo parent mới. */
  parentSku?: string;
  /** Tên parent mới của bộ khi không gắn vào parent có sẵn. */
  newParentSku?: string;
  publicOrigin?: string;
  emit?: ProgressEmitter;
  signal?: AbortSignal;
  skipNotification?: boolean;
  /** Batch có biến thể tự đính file chung của cả bộ khi chạy xong, nên không đính file lẻ của từng thẻ. */
  attachesSetFileLater?: boolean;
}

export interface SingleTrelloListingResult {
  success: true;
  sku: string;
  itemName: string;
  listing: StoredListing;
  trelloAttachment: TrelloAttachment | null;
  updatedCard: Awaited<ReturnType<typeof fetchTrelloCardDetail>>;
  excelWorkbook?: Buffer | null;
  excelFileName?: string;
  timings_ms: Record<string, number>;
}

export async function executeSingleTrelloListing(
  options: SingleTrelloListingOptions
): Promise<SingleTrelloListingResult> {
  const {
    cardId,
    brandProfileId,
    marketplace = "US",
    productType,
    model,
    shopId,
    templateId,
    scope,
    actorRuleProfile = "",
    salesChannel,
    inVariationSet,
    parentSku,
    newParentSku,
    publicOrigin,
    emit = () => undefined,
    signal,
  } = options;

  const timings: Record<string, number> = {};
  const activeCardId = cardId;

  const emitProgress = (
    stage: TrelloListingStage,
    status: "started" | "completed",
    durationMs?: number,
  ) => {
    if (durationMs !== undefined) timings[stage] = durationMs;
    const copy = TRELLO_LISTING_STAGE_UI[stage];
    emit({
      type: "progress",
      card_id: activeCardId,
      stage,
      status,
      message: copy[status],
      progress: status === "started" ? copy.started_progress : copy.progress,
      duration_ms: durationMs,
      timings_ms: { ...timings },
    });
  };

  const runStage = async <T>(stage: TrelloListingStage, operation: () => Promise<T> | T) => {
    emitProgress(stage, "started");
    const startedAt = Date.now();
    try {
      return await operation();
    } finally {
      emitProgress(stage, "completed", Date.now() - startedAt);
    }
  };

  let cardDetail: any = null;
  try {
    throwIfListingCancelled(signal);

    const { apiKey, token } = getTrelloServerCredentials();
    const trelloSettings = await getUserTrelloSettings(scope);
    if (!trelloSettings.boardId || !trelloSettings.listingTargetListId) {
      throw new ApiError("Vui lòng cấu hình cột đích cho chức năng Listing.", 400);
    }

    // 1. Fetch card details & attachments from Trello
    const card = await runStage("card", () => fetchTrelloCardDetail(cardId, apiKey, token, signal));
    cardDetail = card;
    const parsedTitle = parseTrelloCardTitle(card.name);
    const { sku } = parsedTitle;
    const itemName = fixOrdinals(parsedTitle.itemName);

    // 2. Load the product images the AI should look at
    const imageAttachments = selectTrelloAiImageAttachments(card, salesChannel);
  const downloadedImages: Array<{ name: string; type: string; data_url: string }> = [];

  emitProgress("image_download", "started");
  const imageDownloadStartedAt = Date.now();
  // Ảnh thứ hai chỉ để AI hiểu thêm: lỗi hoặc quá nặng thì bỏ qua, vẫn viết theo ảnh còn lại.
  await Promise.all(imageAttachments.map(async (att, index) => {
    try {
      const buffer = await downloadTrelloAttachment(att.url, apiKey, token, index === 0 ? 50_000_000 : 15_000_000, signal);
      const mimeType = detectRasterImageMimeType(buffer);
      downloadedImages[index] = {
        name: att.name || `${sku}-design.png`,
        type: mimeType,
        data_url: `data:${mimeType};base64,${buffer.toString("base64")}`,
      };
    } catch (err) {
      throwIfListingCancelled(signal);
      console.warn(`Lỗi khi tải ảnh thiết kế gốc Trello ${att.name}:`, err);
    }
  }));
  const loadedImages = downloadedImages.filter(Boolean);

  // Không có ảnh thì AI không thấy sản phẩm và sẽ viết đoán → dừng trước khi gọi AI.
  if (loadedImages.length === 0) {
    throw new ApiError(
      imageAttachments.length > 0
        ? "Không tải được ảnh sản phẩm từ Trello. Bấm tạo lại, vẫn lỗi thì tải lại ảnh lên thẻ."
        : salesChannel === "FBM"
          ? "Thẻ chưa có ảnh tên mk0, mk1, mk2... Đổi tên ảnh cho đúng rồi tạo lại."
          : "Thẻ chưa có ảnh sản phẩm. Thêm ảnh vào thẻ rồi tạo lại.",
      400,
    );
  }
  emitProgress("image_download", "completed", Date.now() - imageDownloadStartedAt);

  // 3. Extract generic keywords from card description
  const rawDesc = trelloOperatorDescription(card.desc);
  const descriptionFacts = parseTrelloListingDescription(rawDesc);
  const descKeywords = descriptionFacts.genericKeywords;

  // 4. Resolve Brand
  const profile = await getBrandProfile(scope, brandProfileId);
  if (!profile) throw new ApiError("Brand không còn tồn tại.", 404);
  const brandName = profile.name;
  const brandGuidelines = profile.guidelines;

  emitProgress("template", "started");
  const templateStartedAt = Date.now();
  const dbTemplate = await resolveListingTemplateForBrand(scope, templateId, {
    id: brandProfileId || undefined,
    name: brandName,
  });
  if (!dbTemplate) {
    throw new ApiError(`Brand ${brandName} chưa có blank cho loại phôi đã chọn. Hãy tải blank từ Seller Central ${brandName}.`, 400);
  }
  if (!isTemplateReady(dbTemplate)) {
    throw new ApiError(`Template "${dbTemplate.name}" chưa được cấu hình đủ các trường bắt buộc. Hãy nạp lại blank template để hoàn tất.`, 400);
  }
  if (dbTemplate.shop_id !== shopId || dbTemplate.shop_is_unassigned) {
    throw new ApiError("Template không thuộc shop Amazon đã chọn.", 400);
  }
  const resolvedTemplate = { workbook: dbTemplate.workbook, original_filename: dbTemplate.original_filename };
  emitProgress("template", "completed", Date.now() - templateStartedAt);

  // 5. Construct Listing Input
  // Thẻ chỉ ghi SKU thì parseTrelloCardTitle trả itemName = sku; mã này không được thành từ khóa hay loại sản phẩm.
  const productName = parsedTitle.itemName === sku ? "" : itemName;
  const mainKeyword = productName || mainKeywordFromPhrases(descKeywords);
  const computedProductType = productType || productName || dbTemplate.phoi_name || dbTemplate.product_type;
  const selectedModel = model || DEFAULT_OPENAI_MODEL;
  const usesOpenAIAdapter = selectedModel.startsWith("gpt") || isCheapKeyTextModel(selectedModel);

  // "custom: không" = hàng không cá nhân hoá, dù từ khóa có chữ "custom".
  const statedNotPersonalized = /^(?:không(?:\s*có)?|khong|ko|no|none)[.\s]*$/iu.test(descriptionFacts.personalization);
  if (statedNotPersonalized) descriptionFacts.personalization = "";
  const isPersonalized = !statedNotPersonalized && Boolean(
    descriptionFacts.personalization ||
    /\b(custom|personalized|personalise|personalization|customized|customizable|tùy biến|cá nhân hóa|your photo|your name|photo here)\b/i.test(itemName + " " + rawDesc)
  );
  if (isPersonalized && !descriptionFacts.personalization) {
    descriptionFacts.personalization = impliedPersonalization(`${itemName}\n${rawDesc}`);
  }

  const productLabels = trelloProductLabels(card);
  const productNotes = productLabels.length
    ? `Trello labels (product type, occasion or theme hints; the images and the notes below win when they disagree): ${productLabels.join(", ")}\n\n${rawDesc}`
    : rawDesc;

  const channel = salesChannel || dbTemplate.metadata?.sales_channel || "FBA";
  const isFbm = channel === "FBM";

  const rawInputPayload = {
    marketplace,
    product_type: computedProductType,
    internal_name: sku,
    brand: brandName,
    brand_profile_id: brandProfileId || "",
    brand_guidelines: brandGuidelines,
    product_information: buildTrelloAiProductInformation(descriptionFacts),
    main_keyword: mainKeyword,
    related_keywords: descKeywords.slice(0, 5),
    backend_keywords: descKeywords,
    research: {
      target_customer: descriptionFacts.recipient || "",
      gift_giver: "",
      occasion: descriptionFacts.occasions || [],
      customer_insight: rawDesc,
      usp: productName,
      competitor_asins: [],
      competitor_notes: "",
      notes: productNotes,
    },
    images: loadedImages,
    configuration: {
      rule_profile: actorRuleProfile,
      sales_channel: channel,
      variation_set: (isFbm && inVariationSet && Boolean(dbTemplate.metadata.variation)) || undefined,
      variation_parent_sku: parentSku || undefined,
      variation_new_parent_sku: (isFbm && inVariationSet && !parentSku && newParentSku) || undefined,
      ai_provider: usesOpenAIAdapter ? "openai" : "gemini",
      gemini_model: selectedModel && !usesOpenAIAdapter ? selectedModel : DEFAULT_GEMINI_MODEL,
      openai_model: usesOpenAIAdapter ? selectedModel : DEFAULT_OPENAI_MODEL,
      language: "English",
      tone: "Persuasive, benefit-led, natural, and evidence-grounded",
      bullet_count: 5,
      title_length: 200,
      bullet_length: 300,
      generate_description: true,
      generate_search_terms: true,
    },
  };

  const input = await runStage("image_prepare", () => prepareListingImagesForAi(
    trelloListingInputSchema.parse(rawInputPayload),
  ));
  throwIfListingCancelled(signal);

  // 6. Generate AI Listing
  const onAiProgress = (progress: ListingGenerationProgress) => {
    emitProgress(progress.stage, progress.status, progress.duration_ms);
  };
  const result = await generateListing(input, { signal, onProgress: onAiProgress });
  throwIfListingCancelled(signal);
  result.metadata.stage_timings_ms = {
    ...timings,
    ...result.metadata.stage_timings_ms,
  };
  // Generic keywords lấy từ KW trên thẻ, từ đầu đến sát giới hạn của Amazon. FBM bỏ thêm các từ đã lặp.
  const exactCardKeywords = fitKeywordPhrases(
    input.configuration.sales_channel === "FBM"
      ? dedupeKeywordPhrases(descriptionFacts.formattedGenericKeywords)
      : descriptionFacts.formattedGenericKeywords,
    getPolicy(input).searchTermsMaxBytes,
  );
  if (exactCardKeywords) {
    result.listing.backend_search_terms = exactCardKeywords;
  }
  const stored = await runStage("database", () => saveGeneratedListing(scope, input, result, {
    sourceTrelloCardId: cardId,
  }));

  if (!stored) {
    throw new Error("Không thể lưu kết quả Listing vào cơ sở dữ liệu.");
  }
  stored.result.metadata.stage_timings_ms = { ...timings };

  emit({
    type: "listing_ready",
    card_id: cardId,
    sku,
    item_name: itemName,
    listing: stored,
    message: "Listing đã sẵn sàng. Excel và Trello đang tiếp tục xử lý nền.",
    progress: TRELLO_LISTING_STAGE_UI.listing_ready.progress,
    timings_ms: { ...timings },
  });
  throwIfListingCancelled(signal);

  // 7. Resolve corresponding Amazon Excel Template (.xlsx) & Fill AI generated content
  let excelWorkbook: Buffer | null = null;
  let excelFileName = `${sku.toLowerCase()}-amazon-listing.xlsx`;
  let mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  try {
    await runStage("excel", async () => {
      const { createAmazonTemplate, createStandardListingExcel } = await import("@/lib/excel-automation");
      const publicImageUrls = await publishTrelloListingImages({
        scope,
        cardId,
        attachments: selectTrelloListingImageAttachments(card, stored.input.configuration?.sales_channel),
        apiKey,
        token,
        publicOrigin: publicOrigin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:2411",
        signal,
      });
      const templateItem = {
        sku,
        in_variation_set: stored.input.configuration?.variation_set,
        parent_sku: stored.input.configuration?.variation_parent_sku,
        new_parent_sku: stored.input.configuration?.variation_new_parent_sku,
        image_urls: publicImageUrls,
        brand: stored.input.brand,
        listing: stored.current_listing,
        product_information: stored.input.product_information,
      };

      if (resolvedTemplate) {
        try {
          const res = await createAmazonTemplate(
            resolvedTemplate.workbook,
            resolvedTemplate.original_filename,
            [templateItem],
            dbTemplate.metadata.variation,
          );
          excelWorkbook = res.workbook;
          excelFileName = `${sku.toLowerCase()}-amazon-template${res.extension}`;
          if (res.extension === ".xlsm") {
            mimeType = "application/vnd.ms-excel.sheet.macroEnabled.12";
          }
        } catch (fillErr) {
          if (isTemplateShippingError(fillErr)) throw fillErr;
          console.error("Lỗi khi điền nội dung AI vào Amazon Template, dùng fallback:", fillErr);
          const res = await createStandardListingExcel([templateItem]);
          excelWorkbook = res.workbook;
        }
      } else {
        const res = await createStandardListingExcel([templateItem]);
        excelWorkbook = res.workbook;
      }
    });
  } catch (excelError) {
    throwIfListingCancelled(signal);
    if (isTemplateShippingError(excelError)) throw excelError;
    console.error("Lỗi khi tạo file Listing Excel:", excelError);
    emit({
      type: "warning",
      card_id: cardId,
      stage: "excel",
      message: "Listing đã lưu nhưng chưa thể tạo file Excel.",
      timings_ms: { ...timings },
    });
  }

  // 8. Attach Excel (.xlsx) file back to Trello Card
  throwIfListingCancelled(signal);
  let attachment: TrelloAttachment | null = null;
  await runStage("trello_upload", async () => {
    if (!excelWorkbook) return;
    if (options.attachesSetFileLater && stored.input.configuration.variation_set) return;
    try {
      attachment = await attachFileToTrelloCard(
        card.id,
        excelWorkbook,
        excelFileName,
        mimeType,
        apiKey,
        token,
        signal,
      );
    } catch (attachErr) {
      throwIfListingCancelled(signal);
      console.error("Lỗi khi đính kèm file Listing Excel vào Trello card:", attachErr);
      emit({
        type: "warning",
        card_id: cardId,
        stage: "trello_upload",
        message: "Listing đã lưu nhưng chưa thể đính kèm file Excel lên Trello.",
        timings_ms: { ...timings },
      });
    }
  });

  // 9. Move the Trello card to the user's configured Listing target list.
  throwIfListingCancelled(signal);
  let updatedCard = card;
  const finalTargetListId = trelloSettings.listingTargetListId;

  await runStage("trello_move", async () => {
    try {
      updatedCard = await moveTrelloCard(card.id, finalTargetListId, apiKey, token, "top", signal);
    } catch (moveErr) {
      throwIfListingCancelled(signal);
      console.error("Lỗi khi chuyển thẻ Trello sang cột đích Listing:", moveErr);
      emit({
        type: "warning",
        card_id: cardId,
        stage: "trello_move",
        message: "Listing đã lưu nhưng chưa thể chuyển thẻ sang cột đích đã chọn.",
        timings_ms: { ...timings },
      });
    }
  });

  // Invalidate Redis card cache so board view updates immediately on client reload/sync
  await invalidateCachePattern("trello:listing:*").catch(() => null);

  emitProgress("complete", "completed", 0);
  console.info("[listing timing]", JSON.stringify({ card_id: cardId, sku, timings_ms: timings }));

  if (!options.skipNotification) {
    const baseUrl = publicOrigin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:2411";
    const uploadedAttachment = attachment as TrelloAttachment | null;
    const downloadUrl = uploadedAttachment?.url || `${baseUrl}/api/trello/download-card-excel?cardId=${encodeURIComponent(card.id)}&shopId=${encodeURIComponent(shopId)}&templateId=${encodeURIComponent(templateId)}`;

    await notifyLarkEventBestEffort(scope, "listing", [
      `🎉 **Listing đã hoàn tất: ${sku}**`,
      `• Sản phẩm: ${itemName}`,
      `• Thẻ Trello: ${updatedCard.name || card.name} (${updatedCard.url || card.url || `https://trello.com/c/${card.id}`})`,
      `• 📥 **Link tải Excel:** ${downloadUrl}`,
    ]);
  }

  return {
    success: true,
    sku,
    itemName,
    listing: stored,
    trelloAttachment: attachment,
    updatedCard,
    excelWorkbook,
    excelFileName,
    timings_ms: timings,
  };
  } catch (error) {
    if (!options.skipNotification) {
      await notifyLarkEventBestEffort(scope, "listing", [
        `❌ **Listing thất bại: ${cardDetail?.name || cardId}**`,
        `• ${listingErrorMessage(error)}`,
      ]).catch(() => {});
    }
    throw error;
  }
}
