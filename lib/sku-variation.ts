/** "Bộ" biến thể của team FBM: các thẻ cùng phần đầu SKU, chỉ khác 2 số thứ tự cuối (TSTT1221VT06C, TSTT1221VT07C...). */
export function skuVariationPrefix(sku: string): string {
  const match = sku.trim().match(/^(.*\D.*?)\d{2}[A-Za-z]{0,3}$/);
  return (match ? match[1] : sku.trim()).toUpperCase();
}

export function newVariationParentSku(sku: string): string {
  return `${skuVariationPrefix(sku)}_MAIN`;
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

interface VariationSource { sku: string; parent_sku?: string; in_variation_set?: boolean }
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
    const parentSku = existingParent || newVariationParentSku(item.sku);
    const group = groups.get(parentSku) ?? [];
    group.push({ ...item, parent_sku: parentSku, creates_parent: !existingParent });
    groups.set(parentSku, group);
  }
  const sets = [...groups.values()].flatMap((group) => {
    // Thẻ tạo lại (gắn parent cũ) tải chung với cả bộ: vẫn giữ dòng parent của bộ, đứng đầu nhóm.
    const createsParent = group.some((item) => item.creates_parent);
    return group
      .map((item) => ({ ...item, creates_parent: createsParent }))
      .sort((left, right) => left.sku.localeCompare(right.sku, "en", { numeric: true }));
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
