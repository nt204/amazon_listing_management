import "server-only";
import { z } from "zod";
import { ApiError } from "@/lib/api-guard";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const filterSchema = z.object({
  storeId: z.coerce.number().int().positive().optional(),
  startDate: day,
  endDate: day,
  search: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(20_000).default(50),
});

export function parseShopifyFilter(request: Request) {
  const params = new URL(request.url).searchParams;
  const pick = (name: string) => params.get(name) || undefined;
  const parsed = filterSchema.safeParse({
    storeId: pick("store_id"), startDate: pick("start_date"), endDate: pick("end_date"),
    search: pick("search"), page: pick("page"), limit: pick("limit"),
  });
  if (!parsed.success) throw new ApiError("Bộ lọc không hợp lệ.", 400);
  return { params, filter: parsed.data };
}
