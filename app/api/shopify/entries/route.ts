import { z } from "zod";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { deleteShopifyEntry, importShopifyPaste } from "@/lib/shopify/shopify-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const kind = z.enum(["ads", "basecost", "skumap"]);
const pasteSchema = z.object({ kind, storeId: z.number().int().positive(), text: z.string().trim().min(1).max(2_000_000) });
const deleteSchema = z.object({ kind, id: z.string().regex(/^\d{1,18}$/) });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError("Dữ liệu gửi lên không hợp lệ.", 400);
  return parsed.data;
}

export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write", "shopify");
    const input = parse(pasteSchema, await readJsonBody(request, 4_000_000));
    return Response.json({ counts: await importShopifyPaste(input.kind, input.text, input.storeId, actor.email || actor.userId) });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được dữ liệu dán vào.", 500);
  }
}

export async function DELETE(request: Request) {
  try {
    await authorize(request, "write", "shopify");
    const input = parse(deleteSchema, await readJsonBody(request, 4_000));
    await deleteShopifyEntry(input.kind, input.id);
    return Response.json({ success: true });
  } catch (error) {
    return routeErrorResponse(error, "Không xóa được dòng này.", 500);
  }
}
