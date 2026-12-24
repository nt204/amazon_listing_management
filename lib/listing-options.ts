import { z } from "zod";

export const listingOptionsSchema = z.object({
  model: z.string().max(80),
  brandId: z.string().max(80),
  /** Template chọn tay của từng kênh; "auto" = tự động theo phôi. */
  templateIds: z.object({ FBA: z.string().max(80), FBM: z.string().max(80) }).partial(),
  parentMode: z.enum(["auto", "single", "merged"]),
  sort: z.enum(["default", "sku_asc", "sku_desc", "name_asc", "name_desc"]),
  layout: z.enum(["cards", "compact"]),
  reviewPageSize: z.number().int().min(1).max(200),
  listingPageSize: z.number().int().min(1).max(200),
}).partial();

/** Lựa chọn ở màn Listing, lưu theo tài khoản cho tới khi người dùng đổi. */
export type ListingOptions = z.infer<typeof listingOptionsSchema>;

export function parseListingOptions(value: unknown): ListingOptions {
  const parsed = listingOptionsSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

export function mergeListingOptions(saved: ListingOptions, patch: ListingOptions): ListingOptions {
  return { ...saved, ...patch, templateIds: { ...saved.templateIds, ...patch.templateIds } };
}
