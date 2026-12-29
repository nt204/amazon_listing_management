import { z } from "zod";
import { normalizePhoiKey } from "@/lib/amazon-template-catalog";
import { prepareStandaloneListingTemplate, scanStandaloneTemplateFields } from "@/lib/excel-automation";
import type { ListingTemplateRequiredField } from "@/lib/types";

export const phoiNameSchema = z.string().trim().min(2).max(120).refine(
  (value) => Boolean(normalizePhoiKey(value)),
  "Tên phôi phải có ít nhất một chữ cái hoặc chữ số.",
);

export const templateFieldValuesSchema = z.record(
  z.string().min(1).max(500),
  z.string().trim().max(5000),
).refine(
  (values) => Object.keys(values).length <= 200,
  "File template có quá nhiều trường cần lưu.",
);

export const clearedFieldsSchema = z.array(z.string().min(1).max(500)).max(1000);

/** Các phôi khác dùng chung template. */
export const sharedPhoiSchema = z.array(phoiNameSchema).max(30);

/** null = xuất từng dòng lẻ. */
export const variationSchema = z.object({
  theme: z.string().trim().min(1).max(200),
}).nullable();

/** Ghi giá trị vào template; thiếu ô bắt buộc thì trả sẵn phản hồi 400 kèm danh sách ô cần điền. */
export async function prepareTemplateForSave(
  workbook: Buffer,
  filename: string,
  input: { brandName: string; fieldValues: Record<string, string>; clearedFields: string[]; variationTheme?: string; autoColor?: boolean; savedTemplate?: boolean },
) {
  try {
    return await prepareStandaloneListingTemplate(workbook, filename, input);
  } catch (error) {
    const [message, fieldsJson] = (error instanceof Error ? error.message : "Lỗi lưu template.")
      .split("__REQUIRED_FIELDS_JSON__");
    let requiredFields: ListingTemplateRequiredField[] = [];
    try {
      requiredFields = JSON.parse(fieldsJson || "[]") as ListingTemplateRequiredField[];
    } catch {
      // Không đọc được danh sách kèm lỗi thì quét lại bên dưới.
    }
    if (!requiredFields.length) {
      const rescan = await scanStandaloneTemplateFields(workbook, filename, input.fieldValues, {
        includeSetupFields: true,
        clearedFields: input.clearedFields,
        autoColor: input.autoColor,
        savedTemplate: input.savedTemplate,
      });
      requiredFields = rescan.required_fields || [];
    }
    return { failure: Response.json({ error: message, required_fields: requiredFields }, { status: 400 }) };
  }
}
