/** "Bộ" biến thể của team FBM: các thẻ cùng phần đầu SKU, chỉ khác 2 số thứ tự cuối (TSTT1221VT06C, TSTT1221VT07C...). */
export function skuVariationPrefix(sku: string): string {
  const match = sku.trim().match(/^(.*\D.*?)\d{2}[A-Za-z]{0,3}$/);
  return (match ? match[1] : sku.trim()).toUpperCase();
}

export const bySku = (left: string, right: string) => left.localeCompare(right, "en", { numeric: true });

/** Tên parent của các listing tạo trước 23/12/2026: phần đầu SKU + _MAIN. Giữ để tải lại file cũ vẫn ra đúng parent đã up. */
export function legacyVariationParentSku(sku: string): string {
  return `${skuVariationPrefix(sku)}_MAIN`;
}

/**
 * Parent mới của bộ chứa SKU này: SKU nhỏ nhất trong bộ + _MAIN (TSTT1221VT01C_MAIN). SKU con đặt không trùng nên parent
 * cũng không trùng, kể cả khi sau này làm thêm 11-15 cùng phần đầu SKU. Chốt lúc chạy batch, theo toàn bộ thẻ của batch.
 */
export function newVariationParentSku(sku: string, batchSkus: readonly string[]): string {
  const prefix = skuVariationPrefix(sku);
  const [first] = [sku, ...batchSkus].filter((other) => skuVariationPrefix(other) === prefix).sort(bySku);
  return `${first.trim()}_MAIN`;
}

/** "Gộp chung": mọi thẻ của batch vào một parent mới dù khác bộ, đặt tên theo SKU nhỏ nhất. Một thẻ thì không có gì để gộp. */
export function mergedVariationParentSku(batchSkus: readonly string[]): string | undefined {
  if (batchSkus.length < 2) return undefined;
  return `${[...batchSkus].sort(bySku)[0].trim()}_MAIN`;
}

/** Các SKU thuộc bộ có từ 2 thẻ trở lên trong danh sách: những thẻ này thành parent/child, thẻ còn lại là listing lẻ. */
export function skusInVariationSets(skus: readonly string[]): Set<string> {
  const byPrefix = new Map<string, string[]>();
  for (const sku of skus) {
    const prefix = skuVariationPrefix(sku);
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), sku]);
  }
  return new Set([...byPrefix.values()].filter((set) => set.length > 1).flat());
}

interface VariationSource { sku: string; parent_sku?: string; new_parent_sku?: string; in_variation_set?: boolean }
/** parent_sku rỗng = listing lẻ, không ghi parent/child. */
export type VariationItem<T> = T & { parent_sku: string; creates_parent: boolean };

/**
 * Xếp các SKU cùng parent nằm liền nhau, theo thứ tự SKU. Dòng parent lấy nội dung và ảnh của SKU đầu tiên trong bộ;
 * SKU gắn vào parent có sẵn trên Amazon thì không tạo dòng parent.
 */
export function arrangeVariationItems<T extends VariationSource>(items: readonly T[]): VariationItem<T>[] {
  const groups = new Map<string, VariationItem<T>[]>();
  const singles: VariationItem<T>[] = [];
  for (const item of items) {
    if (!item.in_variation_set) {
      singles.push({ ...item, parent_sku: "", creates_parent: false });
      continue;
    }
    const existingParent = item.parent_sku?.trim();
    const parentSku = existingParent || item.new_parent_sku?.trim() || legacyVariationParentSku(item.sku);
    const group = groups.get(parentSku) ?? [];
    group.push({ ...item, parent_sku: parentSku, creates_parent: !existingParent });
    groups.set(parentSku, group);
  }
  const sets = [...groups.values()].flatMap((group) => {
    // Thẻ tạo lại (gắn parent cũ) tải chung với cả bộ: vẫn giữ dòng parent của bộ, đứng đầu nhóm.
    const createsParent = group.some((item) => item.creates_parent);
    return group
      .map((item) => ({ ...item, creates_parent: createsParent }))
      .sort((left, right) => bySku(left.sku, right.sku));
  });
  return [...sets, ...singles];
}

/** Chia theo parent: mỗi bộ là một file Excel để tải lên Amazon. Bỏ qua các listing lẻ. */
export function splitVariationSets<T extends VariationSource>(items: readonly T[]) {
  const sets = new Map<string, VariationItem<T>[]>();
  for (const item of arrangeVariationItems(items)) {
    if (item.parent_sku) sets.set(item.parent_sku, [...(sets.get(item.parent_sku) ?? []), item]);
  }
  return [...sets].map(([parentSku, members]) => ({ parentSku, items: members }));
}
