import { bySku } from "@/lib/sku-variation";

/** Tên file đi qua header Content-Disposition và link công khai nên chỉ giữ chữ không dấu. */
const safeNamePart = (value: string) => value
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .replace(/[^A-Za-z0-9._() -]+/g, "-").replace(/\s+/g, " ").replace(/^[-. ]+|[-. ]+$/g, "");

const firstSku = (skus: readonly string[]) => safeNamePart([...skus].sort(bySku)[0] ?? "") || "listing";

/** Tên phôi_SKU số 1 (SKU nhỏ nhất trong file), vd. "Photo Brick_PBTT1223VT01C.xlsm". */
export function listingFileName(phoi: string, skus: readonly string[], extension: string) {
  return `${safeNamePart(phoi) || "Listing"}_${firstSku(skus)}${extension}`;
}

/** ZIP một phôi mang tên phôi đó; nhiều phôi thì ghi số phôi. */
export function listingZipName(files: ReadonlyArray<{ phoi: string; skus: readonly string[] }>) {
  const phois = [...new Set(files.map((file) => file.phoi))];
  return listingFileName(phois.length === 1 ? phois[0] : `${phois.length} phoi`, files.flatMap((file) => file.skus), ".zip");
}
