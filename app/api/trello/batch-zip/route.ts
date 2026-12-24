import { z } from "zod";
import JSZip from "jszip";
import { ApiError, authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { isTemplateForShop } from "@/lib/amazon-template-shop";
import { isTemplateReady } from "@/lib/amazon-template-catalog";
import { createAmazonTemplate, createStandardListingExcel } from "@/lib/excel-automation";
import { getLatestListingForTrelloCard, getListing, getListingTemplate } from "@/lib/db";
import type { AmazonTemplateItem } from "@/lib/excel-batch";
import { runWithConcurrency } from "@/lib/run-with-concurrency";
import { splitVariationSets } from "@/lib/sku-variation";
import { listingFileName, listingZipName } from "@/lib/listing-file-name";
import { resolveListingTemplateForBrand } from "@/lib/listing-template-resolver";
import { publicRequestOrigin, publishTrelloListingImages } from "@/lib/amazon-listing-image-publisher";
import {
  fetchTrelloCardDetail,
  parseTrelloCardTitle,
  selectTrelloListingImageAttachments,
} from "@/lib/trello";
import { getTrelloServerCredentials } from "@/lib/trello-server-config";

export const runtime = "nodejs";
export const maxDuration = 300;

const batchZipSchema = z.object({
  cardIds: z.array(z.string().min(1)).min(1, "Cần chọn ít nhất 1 thẻ"),
  shopId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
  /** Thẻ khác phôi trong cùng lần tải: mã thẻ → template. Thiếu thì dùng templateId. */
  cardTemplates: z.record(z.string(), z.string().uuid()).optional(),
  batchId: z.string().optional(),
}).strict();

interface SingleCardExcelResult {
  phoi: string;
  skus: string[];
  fileName: string;
  buffer: Buffer;
}

export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "read");
    const scope = dataScope(actor);
    const body = await request.json();
    const { cardIds, shopId, templateId, cardTemplates } = batchZipSchema.parse(body);

    const { apiKey, token } = getTrelloServerCredentials();

    let selectedTemplate: Awaited<ReturnType<typeof getListingTemplate>> | null = null;
    if (templateId) {
      selectedTemplate = await getListingTemplate(scope, templateId);
      if (selectedTemplate && shopId && !isTemplateForShop(selectedTemplate, shopId)) {
        throw new ApiError("Template không thuộc shop Amazon đã chọn.", 400);
      }
    }

    const zip = new JSZip();
    const excelResults: SingleCardExcelResult[] = [];
    const errors: Array<{ cardId: string; error: string }> = [];
    // FBM: gom mọi thẻ cùng template (phôi) vào một file. Kênh khác: thẻ có biến thể gom mỗi bộ một file.
    const variationItems: Array<{ cardId: string; templateId: string; item: AmazonTemplateItem }> = [];
    const variationTemplates = new Map<string, NonNullable<Awaited<ReturnType<typeof resolveListingTemplateForBrand>>>>();

    const fbmTemplateIds = new Set<string>();

    const templateCache = new Map<string, ReturnType<typeof resolveListingTemplateForBrand>>();
    const templateForCard = (selectedId: string, brand: { id: string; name: string }) => {
      const key = `${selectedId}:${brand.id}`;
      const cached = templateCache.get(key) ?? resolveListingTemplateForBrand(scope, selectedId, brand);
      templateCache.set(key, cached);
      return cached;
    };

    // Process each card to obtain its Excel workbook
    await runWithConcurrency(cardIds, 6, async (cardId) => {
      try {
        let cardDetail: Awaited<ReturnType<typeof fetchTrelloCardDetail>> | null = null;
        if (/^[a-fA-F0-9]{24}$/.test(cardId)) {
          cardDetail = await fetchTrelloCardDetail(cardId, apiKey, token, request.signal);
        }

        const skuFromCard = cardDetail ? parseTrelloCardTitle(cardDetail.name).sku : "";

        // Always regenerate so old batches also receive durable public image URLs.
        const stored = await getLatestListingForTrelloCard(scope, cardId, skuFromCard)
          || (cardDetail ? null : await getListing(scope, cardId));

        if (!stored) {
          errors.push({ cardId, error: `${skuFromCard || cardId}: tài khoản của bạn chưa có listing đã lưu cho thẻ này. Tạo lại listing, hoặc tải file Excel đính sẵn trên thẻ Trello.` });
          return;
        }

        const rawName = stored.input.internal_name || skuFromCard || "listing";
        const sku = parseTrelloCardTitle(rawName).sku;
        const listingContent = stored.current_listing || stored.result.listing;

        let imageUrls: string[] = [];
        if (cardDetail) {
          const imageAttachments = selectTrelloListingImageAttachments(cardDetail, stored.input.configuration?.sales_channel);
          imageUrls = await publishTrelloListingImages({
            scope,
            cardId,
            attachments: imageAttachments,
            apiKey,
            token,
            publicOrigin: publicRequestOrigin(request),
            signal: request.signal,
          });
        }
        if (imageUrls.length === 0) {
          imageUrls = (stored.input.images || []).slice(0, 7).map((img) => {
            return typeof img === "string" ? img : img.download_url || img.data_url || "";
          });
        }

        const templateItem = {
          sku,
          in_variation_set: stored.input.configuration?.variation_set,
          parent_sku: stored.input.configuration?.variation_parent_sku,
          new_parent_sku: stored.input.configuration?.variation_new_parent_sku,
          image_urls: imageUrls,
          brand: stored.input.brand || "",
          brand_profile_id: stored.input.brand_profile_id || undefined,
          listing: {
            title: listingContent.title,
            bullet_points: listingContent.bullet_points,
            description: listingContent.description,
            backend_search_terms: listingContent.backend_search_terms,
          },
          product_information: stored.input.product_information,
        };

        let excelBuffer: Buffer;
        let phoi = "Listing";
        let extension = ".xlsx";

        const cardTemplateId = cardTemplates?.[cardId] ?? selectedTemplate?.id;
        if (cardTemplateId && templateItem.brand && templateItem.brand_profile_id) {
          const resolvedTemplate = await templateForCard(cardTemplateId, {
            id: templateItem.brand_profile_id,
            name: templateItem.brand,
          });

          const isFbm = stored.input.configuration?.sales_channel === "FBM";
          const inVariationSet = Boolean(resolvedTemplate?.metadata.variation && templateItem.in_variation_set);
          if (resolvedTemplate && (isFbm || inVariationSet) && isTemplateReady(resolvedTemplate)) {
            if (isFbm) fbmTemplateIds.add(resolvedTemplate.id);
            variationTemplates.set(resolvedTemplate.id, resolvedTemplate);
            variationItems.push({ cardId, templateId: resolvedTemplate.id, item: templateItem });
            return;
          }
          if (resolvedTemplate && isTemplateReady(resolvedTemplate)) {
            const res = await createAmazonTemplate(
              resolvedTemplate.workbook,
              resolvedTemplate.original_filename,
              [templateItem],
              resolvedTemplate.metadata.variation,
            );
            excelBuffer = res.workbook;
            phoi = resolvedTemplate.phoi_name;
            extension = res.extension;
          } else {
            const res = await createStandardListingExcel([templateItem]);
            excelBuffer = res.workbook;
          }
        } else {
          const res = await createStandardListingExcel([templateItem]);
          excelBuffer = res.workbook;
        }

        excelResults.push({
          phoi,
          skus: [sku],
          fileName: listingFileName(phoi, [sku], extension),
          buffer: excelBuffer,
        });
      } catch (cardErr) {
        console.error(`Error generating excel for card ${cardId} in batch zip:`, cardErr);
        errors.push({
          cardId,
          error: cardErr instanceof Error ? cardErr.message : "Không thể tạo file Excel",
        });
      }
    });

    await runWithConcurrency([...variationTemplates], 3, async ([variationTemplateId, template]) => {
      const items = variationItems
        .filter((entry) => entry.templateId === variationTemplateId)
        // Thẻ nào đọc xong trước cũng vào file theo đúng thứ tự đã chọn.
        .sort((left, right) => cardIds.indexOf(left.cardId) - cardIds.indexOf(right.cardId))
        .map((entry) => entry.item);
      if (fbmTemplateIds.has(variationTemplateId)) {
        const res = await createAmazonTemplate(template.workbook, template.original_filename, items, template.metadata.variation);
        const skus = items.map((item) => item.sku);
        excelResults.push({
          phoi: template.phoi_name,
          skus,
          fileName: listingFileName(template.phoi_name, skus, res.extension),
          buffer: res.workbook,
        });
        return;
      }
      for (const set of splitVariationSets(items)) {
        const inSet = new Set(set.items.map((item) => item.sku));
        const res = await createAmazonTemplate(
          template.workbook,
          template.original_filename,
          items.filter((item) => inSet.has(item.sku)),
          template.metadata.variation,
        );
        excelResults.push({
          phoi: template.phoi_name,
          skus: [...inSet],
          fileName: listingFileName(template.phoi_name, [...inSet], res.extension),
          buffer: res.workbook,
        });
      }
    });

    if (excelResults.length === 0) {
      const details = errors.map((e) => e.error).join("; ");
      throw new ApiError(`Không tìm thấy file Excel nào để đóng gói ZIP. Chi tiết: ${details || "Các thẻ chưa có listing."}`, 404);
    }

    // Chỉ có một file thì trả thẳng file đó, khỏi phải giải nén.
    if (excelResults.length === 1) {
      const [file] = excelResults;
      return new Response(new Uint8Array(file.buffer), {
        headers: {
          "Content-Type": file.fileName.endsWith(".xlsm")
            ? "application/vnd.ms-excel.sheet.macroEnabled.12"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${file.fileName}"`,
          "Content-Length": String(file.buffer.byteLength),
          "Cache-Control": "private, no-store",
          "X-Files-Count": "1",
          "X-Errors-Count": String(errors.length),
        },
      });
    }

    // Add files to zip with deduplicated filenames
    const seenNames = new Map<string, number>();
    for (const item of excelResults) {
      let finalName = item.fileName;
      const count = seenNames.get(finalName) || 0;
      if (count > 0) {
        const dotIndex = finalName.lastIndexOf(".");
        if (dotIndex !== -1) {
          finalName = `${finalName.slice(0, dotIndex)}_${count}${finalName.slice(dotIndex)}`;
        } else {
          finalName = `${finalName}_${count}`;
        }
      }
      seenNames.set(item.fileName, count + 1);
      zip.file(finalName, item.buffer);
    }

    const zipBuffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    const zipName = listingZipName(excelResults);

    return new Response(new Uint8Array(zipBuffer), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${zipName}"`,
        "Content-Length": String(zipBuffer.byteLength),
        "Cache-Control": "private, no-store",
        "X-Files-Count": String(excelResults.length),
        "X-Errors-Count": String(errors.length),
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể tạo file ZIP cho batch.");
  }
}
