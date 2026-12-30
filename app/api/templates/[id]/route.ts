import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { ApiError, authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getListingTemplate, listListingTemplates, saveListingTemplate } from "@/lib/db";
import { scanStandaloneTemplateFields } from "@/lib/excel-automation";
import { channelPhoiKey } from "@/lib/listing-channel";
import { clearedFieldsSchema, phoiNameSchema, prepareTemplateForSave, sharedPhoiSchema, templateFieldValuesSchema, variationSchema } from "@/lib/listing-template-save";
import { knownPhoiSymbol, phoiLabels, takenPhoiLabel } from "@/lib/phoi-template";
import type { SalesChannel } from "@/lib/types";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 120;

type TemplateRouteContext = { params: Promise<{ id: string }> };

const editTemplateSchema = z.object({
  field_values: templateFieldValuesSchema,
  cleared_fields: clearedFieldsSchema,
  variation: variationSchema.optional(),
  shared_phoi: sharedPhoiSchema.optional(),
}).strict();

const duplicateTemplateSchema = editTemplateSchema.extend({
  phoi_name: phoiNameSchema,
  sales_channel: z.enum(["FBA", "FBM"]).optional(),
});

function parseJson(value: string | null, fallback: unknown): unknown {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return null;
  }
}

async function loadTemplate(
  request: Request,
  { params }: TemplateRouteContext,
  permission: "read" | "manage_templates",
) {
  const scope = dataScope(await authorize(request, permission, "listing"));
  const id = z.uuid().safeParse((await params).id);
  const template = id.success ? await getListingTemplate(scope, id.data) : null;
  if (!template) throw new ApiError("Template không còn tồn tại.", 404);
  return { scope, template, filename: `template${template.file_extension}` };
}

/** Đọc giá trị đang lưu trong template để sửa mà không cần nạp lại file. */
export async function GET(request: Request, context: TemplateRouteContext) {
  try {
    const { template, filename } = await loadTemplate(request, context, "read");
    // Khi người dùng đổi ô điều khiển (vd Size Class), quét lại với giá trị mới để lấy đúng danh sách.
    const query = new URL(request.url).searchParams;
    const edits = editTemplateSchema.safeParse({
      field_values: parseJson(query.get("field_values"), {}),
      cleared_fields: parseJson(query.get("cleared_fields"), []),
    });
    if (!edits.success) throw new ApiError("Giá trị template không hợp lệ.", 400);
    const scan = await scanStandaloneTemplateFields(template.workbook, filename, edits.data.field_values, {
      includeSetupFields: true,
      showExistingSetupFields: true,
      clearedFields: edits.data.cleared_fields,
      autoColor: template.metadata?.sales_channel === "FBM",
      savedTemplate: true,
    });
    return Response.json({
      required_fields: scan.required_fields,
      prefilled_fields: scan.prefilled_fields,
      dependent_options: scan.dependent_options,
      option_controllers: scan.option_controllers,
      variation_themes: scan.variation_themes,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể đọc template.", 500);
  }
}

/** Lưu giá trị đã sửa: ghi đè template gốc, hoặc tạo bản mới khi có copy. */
async function saveEditedTemplate(
  { scope, template, filename }: Awaited<ReturnType<typeof loadTemplate>>,
  payload: z.infer<typeof editTemplateSchema>,
  copy?: { phoiName: string; channel?: SalesChannel },
) {
  if (template.shop_is_unassigned) throw new ApiError("Template chưa gắn shop. Hãy nạp lại file từ Seller Central.", 409);
  const newPhoiName = copy?.phoiName;
  // Template cũ chưa ghi kênh: bản sao thuộc kênh người dùng đang mở.
  const channel = template.metadata?.sales_channel ?? copy?.channel;
  const requested = payload.variation === undefined ? template.metadata?.variation : payload.variation;
  // Template dùng chung (chưa ghi kênh) cũng lưu được; lúc chạy chỉ thẻ FBM mới thành parent/child.
  const variation = channel === "FBA" ? null : requested ?? null;
  // Giữ đúng shop + brand + phôi thì saveListingTemplate ghi đè bản ghi cũ và giữ nguyên ID.
  let identity = { phoiName: template.phoi_name, phoiKey: template.phoi_key, name: template.name };
  if (newPhoiName) {
    const phoiKey = channelPhoiKey(normalizePhoiKey(newPhoiName), channel ?? "FBA");
    const taken = (await listListingTemplates(scope)).some((other) =>
      other.shop_id === template.shop_id
      && other.brand_name.toLowerCase() === template.brand_name.toLowerCase()
      && other.phoi_key.toLowerCase() === phoiKey);
    if (taken) throw new ApiError(`Đã có template tên "${newPhoiName}". Hãy đặt tên khác.`, 409);
    identity = {
      phoiName: newPhoiName,
      phoiKey,
      name: `${template.shop_name} - ${newPhoiName}${channel === "FBM" ? " (FBM)" : ""}`,
    };
  }
  // Bản sao chỉ nhận thẻ theo tên phôi mới; giữ nhãn cũ thì hai template tranh nhau một phôi.
  const labels = channel === "FBM"
    ? phoiLabels(identity.phoiName, newPhoiName ? [] : payload.shared_phoi ?? template.metadata?.trello_labels)
    : undefined;
  let skuSymbol = newPhoiName ? undefined : template.metadata?.sku_symbol;
  if (labels) {
    const catalog = await listListingTemplates(scope);
    skuSymbol ||= knownPhoiSymbol(identity.phoiName, catalog, { id: newPhoiName ? undefined : template.id, brandName: template.brand_name });
    const kept = new Set((newPhoiName ? [] : template.metadata?.trello_labels ?? []).map(normalizePhoiKey));
    const taken = takenPhoiLabel(
      labels.filter((label) => !kept.has(normalizePhoiKey(label))),
      catalog,
      { id: newPhoiName ? undefined : template.id, shopId: template.shop_id },
    );
    if (taken) throw new ApiError(`Phôi "${taken.label}" đang dùng template "${taken.template.name}". Hãy bỏ phôi khỏi template đó trước.`, 409);
  }
  const prepared = await prepareTemplateForSave(template.workbook, filename, {
    brandName: template.brand_name,
    fieldValues: payload.field_values,
    clearedFields: payload.cleared_fields,
    variationTheme: variation?.theme,
    autoColor: channel === "FBM",
    savedTemplate: true,
  });
  if ("failure" in prepared) return prepared.failure;
  const { product_type: productType, ...metadata } = prepared.metadata;
  const saved = await saveListingTemplate(scope, {
    ...identity,
    shopId: template.shop_id,
    brandProfileId: template.brand_profile_id,
    brandName: template.brand_name,
    sourceTemplateId: newPhoiName ? null : template.source_template_id,
    isAutoMapped: newPhoiName ? false : template.is_auto_mapped,
    originalFilename: template.original_filename,
    fileExtension: template.file_extension,
    productType: productType || template.product_type,
    metadata: {
      ...template.metadata,
      ...metadata,
      ...(newPhoiName ? { sku_symbol: undefined, shared_symbols: undefined, phoi_source: undefined } : {}),
      ...(labels ? { trello_labels: labels, sku_symbol: skuSymbol } : {}),
      ...(channel ? { sales_channel: channel } : {}),
      variation,
      is_blank: false,
      is_ready: true,
      listing_mode: "standalone",
    },
    workbook: prepared.workbook,
  });
  return Response.json({ template: saved }, { status: newPhoiName ? 201 : 200 });
}

export async function PATCH(request: Request, context: TemplateRouteContext) {
  try {
    const loaded = await loadTemplate(request, context, "manage_templates");
    return await saveEditedTemplate(loaded, editTemplateSchema.parse(await request.json()));
  } catch (error) {
    return routeErrorResponse(error, "Không thể lưu template.");
  }
}

/** Nhân bản template thành một phôi mới, kèm các giá trị vừa sửa. */
export async function POST(request: Request, context: TemplateRouteContext) {
  try {
    const loaded = await loadTemplate(request, context, "manage_templates");
    const { phoi_name: phoiName, sales_channel: channel, ...edits } = duplicateTemplateSchema.parse(await request.json());
    return await saveEditedTemplate(loaded, edits, { phoiName, channel });
  } catch (error) {
    return routeErrorResponse(error, "Không thể nhân bản template.");
  }
}
