import { extname } from "node:path";
import { ApiError, authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { channelPhoiKey } from "@/lib/listing-channel";
import { scanStandaloneTemplateFields } from "@/lib/excel-automation";
import { clearedFieldsSchema, phoiNameSchema, prepareTemplateForSave, sharedPhoiSchema, templateFieldValuesSchema, variationSchema } from "@/lib/listing-template-save";
import {
  deleteListingTemplate,
  getBrandProfile,
  listAmazonShops,
  listBrandProfiles,
  listListingTemplates,
  moveListingTemplateToShop,
  resolveAmazonShopFromTemplate,
  saveBrandProfile,
  saveListingTemplate,
} from "@/lib/db";
import { knownPhoiSymbol, phoiLabels, takenPhoiLabel } from "@/lib/phoi-template";
import type { BrandProfile, ListingTemplateMetadata } from "@/lib/types";
import { z } from "zod";

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "manage_templates", "listing"));
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return Response.json({ error: "Thiếu ID template" }, { status: 400 });
    const success = await deleteListingTemplate(scope, id);
    return Response.json({ success });
  } catch (error) {
    return routeErrorResponse(error, "Không thể xóa template.");
  }
}
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "read", "listing"));
    return Response.json({ templates: await listListingTemplates(scope) });
  } catch (error) {
    return routeErrorResponse(error, "Không thể tải danh sách template.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "manage_templates", "listing"));
    const formData = await request.formData();
    const template = formData.get("template");
    if (!(template instanceof File)) throw new ApiError("Hãy chọn file template Amazon.", 400);
    const extension = extname(template.name).toLowerCase();
    if (![".xlsx", ".xlsm"].includes(extension)) throw new ApiError("Chỉ hỗ trợ .xlsx hoặc .xlsm.", 400);
    const blankWorkbook = Buffer.from(await template.arrayBuffer());
    let currentFieldValues: Record<string, string> | undefined = undefined;
    const rawFieldsString = formData.get("field_values");
    if (rawFieldsString) {
      try {
        const parsed = JSON.parse(String(rawFieldsString));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          currentFieldValues = parsed as Record<string, string>;
        }
      } catch {
        // ignore parsing error in scan mode
      }
    }
    let clearedFields: string[] = [];
    if (formData.get("cleared_fields")) {
      try {
        clearedFields = clearedFieldsSchema.parse(JSON.parse(String(formData.get("cleared_fields"))));
      } catch {
        throw new ApiError("Danh sách ô cần xóa không hợp lệ.", 400);
      }
    }
    const mode = String(formData.get("mode") || "save");
    const salesChannel = formData.get("sales_channel") === "FBM" ? "FBM" : "FBA";
    const includeSetupFields = mode === "save" || String(formData.get("include_setup_fields") || "") === "true";
    const showExistingSetupFields = mode === "scan"
      && String(formData.get("show_existing_setup_fields") || "") === "true";
    // Lỗi đọc file phải tới được người tải lên; routeErrorResponse thay lỗi thường bằng câu chung trên production.
    const scan = await scanStandaloneTemplateFields(blankWorkbook, template.name, currentFieldValues, {
      includeSetupFields,
      showExistingSetupFields,
      clearProductFields: showExistingSetupFields,
      clearedFields,
      autoColor: salesChannel === "FBM",
    }).catch((error: unknown) => {
      console.error("[templates] Không đọc được template:", error);
      throw new ApiError(error instanceof Error ? error.message : "Không đọc được file template Amazon.", 400);
    });
    if (mode === "scan") {
      const {
        required_fields, managed_fields_count, prefilled_fields, dependent_options, option_controllers,
        variation_themes, ...templateScan
      } = scan;
      const detectedStoreName = scan.store_name?.trim() || "";
      const allBrands = await listBrandProfiles(scope);
      let matchedBrand = detectedStoreName
        ? allBrands.find((b) => b.name.localeCompare(detectedStoreName, undefined, { sensitivity: "accent" }) === 0) || null
        : null;

      let matchedShop: import("@/lib/types").AmazonShopSummary | null = null;
      if (scan.contributor_id) {
        const allShops = await listAmazonShops(scope);
        matchedShop = allShops.find((s) => s.contributor_id === scan.contributor_id) || null;
        if (!matchedBrand && matchedShop) {
          const shopToMatch = matchedShop;
          matchedBrand = allBrands.find(
            (b) => b.name.localeCompare(shopToMatch.name, undefined, { sensitivity: "accent" }) === 0,
          ) || null;
        }
      }

      return Response.json({
        scan: templateScan,
        required_fields,
        managed_fields_count,
        prefilled_fields,
        dependent_options,
        option_controllers,
        variation_themes,
        detected_brand: matchedBrand,
        detected_shop: matchedShop,
        detected_store_name: detectedStoreName || matchedShop?.name || matchedBrand?.name || "",
        detected_product_type: scan.product_type || "",
      });
    }
    if (mode !== "save") throw new ApiError("Chế độ xử lý template không hợp lệ.", 400);
    const requestedPhoiName = String(formData.get("phoi_name") || "").trim();
    const parsedPhoiName = phoiNameSchema.safeParse(requestedPhoiName);
    if (!parsedPhoiName.success) {
      throw new ApiError(parsedPhoiName.error.issues[0]?.message || "Tên phôi không hợp lệ.", 400);
    }
    if (!scan.contributor_id) {
      throw new ApiError("Không tìm thấy mã shop trong file. Hãy tải đúng template trực tiếp từ Seller Central.", 400);
    }
    if (!scan.product_type) {
      throw new ApiError("Không nhận diện được loại phôi trong file template Amazon.", 400);
    }

    const detectedStoreName = scan.store_name?.trim() || "";
    const brandProfileId = String(formData.get("brand_profile_id") || "").trim();
    let resolvedBrand: BrandProfile | null = null;

    if (detectedStoreName) {
      const allBrands = await listBrandProfiles(scope);
      const existing = allBrands.find(
        (b) => b.name.localeCompare(detectedStoreName, undefined, { sensitivity: "accent" }) === 0,
      );
      if (existing) {
        resolvedBrand = existing;
      } else {
        resolvedBrand = await saveBrandProfile(scope, detectedStoreName, "");
      }
    } else if (z.uuid().safeParse(brandProfileId).success) {
      resolvedBrand = await getBrandProfile(scope, brandProfileId);
    }

    if (!resolvedBrand) {
      throw new ApiError("Hãy chọn hoặc nạp file có thông tin Store / Thương hiệu hợp lệ.", 400);
    }

    const brandName = resolvedBrand.name;
    const finalBrandProfileId = resolvedBrand.id;

    let shop;
    try {
      shop = await resolveAmazonShopFromTemplate(scope, {
        contributorId: scan.contributor_id,
        shopKey: scan.shop_key,
        brandName,
        brandProfileId: finalBrandProfileId,
      });
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : "Không thể xác minh tài khoản của Brand.", 409);
    }
    const phoiName = parsedPhoiName.data;
    const phoiKey = channelPhoiKey(normalizePhoiKey(phoiName), salesChannel);
    const catalog = await listListingTemplates(scope);
    // Nạp lại file cho phôi đã có: giữ các phôi dùng chung và ký hiệu SKU đang khai.
    const replaced = catalog.find((other) => other.shop_id === shop.id
      && other.brand_name.toLowerCase() === brandName.toLowerCase()
      && other.phoi_key.toLowerCase() === phoiKey);
    let phoiMetadata: Partial<ListingTemplateMetadata> = {};
    if (salesChannel === "FBM") {
      let shared = replaced?.metadata.trello_labels ?? [];
      if (formData.has("shared_phoi")) {
        let raw: unknown = null;
        try {
          raw = JSON.parse(String(formData.get("shared_phoi")));
        } catch {
          // Sai định dạng thì schema bên dưới báo lỗi.
        }
        const parsed = sharedPhoiSchema.safeParse(raw);
        if (!parsed.success) throw new ApiError("Danh sách phôi dùng chung không hợp lệ.", 400);
        shared = parsed.data;
      }
      const labels = phoiLabels(phoiName, shared);
      const kept = new Set((replaced?.metadata.trello_labels ?? []).map(normalizePhoiKey));
      const taken = takenPhoiLabel(
        labels.filter((label) => !kept.has(normalizePhoiKey(label))), catalog, { id: replaced?.id, shopId: shop.id },
      );
      if (taken) throw new ApiError(`Phôi "${taken.label}" đang dùng template "${taken.template.name}". Hãy bỏ phôi khỏi template đó trước.`, 409);
      const skuSymbol = replaced?.metadata.sku_symbol || knownPhoiSymbol(phoiName, catalog, { id: replaced?.id, brandName });
      phoiMetadata = {
        trello_labels: labels,
        ...(skuSymbol ? { sku_symbol: skuSymbol } : {}),
        ...(replaced?.metadata.shared_symbols ? { shared_symbols: replaced.metadata.shared_symbols } : {}),
        ...(replaced?.metadata.phoi_source ? { phoi_source: replaced.metadata.phoi_source } : {}),
      };
    }

    let rawFieldValues: unknown = {};
    try {
      rawFieldValues = JSON.parse(String(formData.get("field_values") || "{}"));
    } catch {
      throw new ApiError("Dữ liệu các trường template không hợp lệ.", 400);
    }
    const parsedFieldValues = templateFieldValuesSchema.safeParse(rawFieldValues);
    if (!parsedFieldValues.success) {
      throw new ApiError(parsedFieldValues.error.issues[0]?.message || "Dữ liệu các trường template không hợp lệ.", 400);
    }
    let variation: z.infer<typeof variationSchema> = null;
    if (salesChannel === "FBM" && formData.get("variation")) {
      try {
        variation = variationSchema.parse(JSON.parse(String(formData.get("variation"))));
      } catch {
        throw new ApiError("Cấu hình biến thể không hợp lệ.", 400);
      }
    }
    const prepared = await prepareTemplateForSave(blankWorkbook, template.name, {
      brandName,
      fieldValues: parsedFieldValues.data,
      clearedFields,
      variationTheme: variation?.theme,
      autoColor: salesChannel === "FBM",
    });
    if ("failure" in prepared) return prepared.failure;
    const workbook = prepared.workbook;
    const { product_type: preparedProductType, ...preparedMetadata } = prepared.metadata;
    const productType = preparedProductType || scan.product_type;
    const metadata: ListingTemplateMetadata = {
      ...preparedMetadata,
      is_blank: false,
      is_ready: true,
      listing_mode: "standalone",
      sales_channel: salesChannel,
      variation,
      ...phoiMetadata,
    };

    const name = `${shop.name} - ${phoiName}${salesChannel === "FBM" ? " (FBM)" : ""}`;
    const saved = await saveListingTemplate(scope, {
      shopId: shop.id,
      brandProfileId: finalBrandProfileId || null,
      brandName,
      phoiName,
      phoiKey,
      sourceTemplateId: null,
      isAutoMapped: false,
      name,
      originalFilename: template.name,
      fileExtension: extension,
      productType,
      metadata,
      workbook,
    });

    return Response.json({
      template: saved,
      shop,
      scan,
      brand: resolvedBrand,
      is_blank: false,
      is_ready: true,
      warning: null,
    }, { status: 201 });
  } catch (error) {
    return routeErrorResponse(error, "Không thể lưu template Amazon.");
  }
}

const moveTemplateSchema = z.object({
  id: z.uuid(),
  shop_id: z.uuid(),
}).strict();

export async function PATCH(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "manage_templates", "listing"));
    const payload = moveTemplateSchema.parse(await request.json());
    const success = await moveListingTemplateToShop(scope, payload.id, payload.shop_id);
    if (!success) throw new ApiError("Template hoặc shop không còn tồn tại.", 404);
    return Response.json({ success });
  } catch (error) {
    return routeErrorResponse(error, "Không thể đổi shop cho template.");
  }
}
