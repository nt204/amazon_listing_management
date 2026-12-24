import { isTemplateReady, normalizePhoiKey } from "@/lib/amazon-template-catalog";
import type { ListingTemplateSummary } from "@/lib/types";

type PhoiTemplate = Pick<ListingTemplateSummary, "id" | "metadata" | "is_ready">;
type PhoiCard = { id: string; name: string; labels?: Array<{ name?: string | null }>; parsed?: { sku: string } };

/** Template khai nhãn phôi trên thẻ (nạp từ sheet "link phôi"). */
export function hasPhoiLabels(template: Pick<ListingTemplateSummary, "metadata">) {
  return Boolean(template.metadata?.trello_labels?.length);
}

/** SKU của team: ký hiệu phôi + idea + design + mmdd, vd PB|T|T|1223|VT01C → "PB". */
function skuSymbol(sku: string) {
  return sku.trim().toUpperCase().match(/^([A-Z0-9]{1,2})[A-Z]{2}\d{4}/)?.[1] ?? "";
}

/**
 * Template của phôi trên thẻ: theo nhãn trước, thẻ không có nhãn phôi nào thì theo ký hiệu đầu SKU.
 * Nhãn chỉ ra hai phôi khác nhau thì trả null: đoán sai phôi là listing sai loại sản phẩm.
 */
export function templateForCard<T extends PhoiTemplate>(card: PhoiCard, templates: readonly T[]): T | null {
  const usable = templates.filter((template) => hasPhoiLabels(template) && isTemplateReady(template as unknown as ListingTemplateSummary));
  const labels = new Set((card.labels ?? []).map((label) => normalizePhoiKey(label.name ?? "")).filter(Boolean));
  const byLabel = usable.filter((template) => template.metadata.trello_labels!.some((label) => labels.has(normalizePhoiKey(label))));
  if (byLabel.length) return byLabel.length === 1 ? byLabel[0] : null;
  const symbol = skuSymbol(card.parsed?.sku || card.name);
  const bySku = symbol ? usable.filter((template) => template.metadata.sku_symbol === symbol) : [];
  return bySku.length === 1 ? bySku[0] : null;
}

/** Chia thẻ theo template, giữ thứ tự đang chọn; thẻ không rõ phôi trả riêng. */
export function groupCardsByTemplate<C extends PhoiCard, T extends PhoiTemplate>(cards: readonly C[], templates: readonly T[]) {
  const groups = new Map<string, { template: T; cards: C[] }>();
  const unmatched: C[] = [];
  for (const card of cards) {
    const template = templateForCard(card, templates);
    if (!template) {
      unmatched.push(card);
      continue;
    }
    const group = groups.get(template.id) ?? { template, cards: [] };
    group.cards.push(card);
    groups.set(template.id, group);
  }
  return { groups: [...groups.values()], unmatched };
}

/** Chọn tay một template: các thẻ mà phôi của nó là loại sản phẩm khác (cốc mà đang chọn template áo). */
export function cardsOfOtherProduct<C extends PhoiCard, T extends PhoiTemplate & Pick<ListingTemplateSummary, "product_type">>(
  cards: readonly C[], picked: T, templates: readonly T[],
): C[] {
  return cards.filter((card) => {
    const own = templateForCard(card, templates);
    return own && own.id !== picked.id && own.product_type !== picked.product_type;
  });
}

/**
 * Tải lại batch cũ: batch chạy trước khi có tách phôi có thể chứa nhiều phôi, mỗi phôi phải ra file riêng.
 * Thẻ cùng loại sản phẩm với template của batch thì giữ template đó.
 */
export function batchDownloads<T extends PhoiTemplate & Pick<ListingTemplateSummary, "product_type" | "shop_id">>(
  batch: { cardIds: string[]; cardSkus?: string[]; shopId: string; templateId: string }, templates: readonly T[],
): Array<{ shopId: string; templateId: string; cardIds: string[] }> {
  const own = templates.find((template) => template.id === batch.templateId);
  const sameShop = own?.metadata.sales_channel === "FBM" ? templates.filter((template) => template.shop_id === own.shop_id) : [];
  const byTemplate = new Map<string, string[]>();
  batch.cardIds.forEach((id, index) => {
    const sku = batch.cardSkus?.[index] ?? "";
    const phoi = templateForCard({ id, name: sku, parsed: { sku } }, sameShop);
    const templateId = phoi && phoi.product_type !== own!.product_type ? phoi.id : batch.templateId;
    byTemplate.set(templateId, [...(byTemplate.get(templateId) ?? []), id]);
  });
  // Cả batch một loại thì người dùng đã cố ý chọn template đó, không đổi.
  if (byTemplate.size < 2) return batch.cardIds.length ? [{ shopId: batch.shopId, templateId: batch.templateId, cardIds: batch.cardIds }] : [];
  return [...byTemplate].map(([templateId, cardIds]) => ({ shopId: batch.shopId, templateId, cardIds }));
}
