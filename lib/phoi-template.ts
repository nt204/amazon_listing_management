import { isTemplateReady, normalizePhoiKey } from "@/lib/amazon-template-catalog";
import type { ListingTemplateSummary } from "@/lib/types";

type PhoiTemplate = Pick<ListingTemplateSummary, "id" | "metadata" | "is_ready">;
type PhoiCard = { id: string; name: string; labels?: Array<{ name?: string | null }>; parsed?: { sku: string } };

/** Template khai nhãn phôi trên thẻ (nạp từ sheet "link phôi"). */
export function hasPhoiLabels(template: Pick<ListingTemplateSummary, "metadata">) {
  return Boolean(template.metadata?.trello_labels?.length);
}

/** Nhãn thẻ mà template nhận: tên phôi của nó, rồi tới các phôi dùng chung. */
export function phoiLabels(phoiName: string, shared: readonly string[] = []): string[] {
  const byKey = new Map<string, string>();
  for (const label of [phoiName, ...shared]) {
    const key = normalizePhoiKey(label);
    if (key && !byKey.has(key)) byKey.set(key, label.trim());
  }
  return [...byKey.values()];
}

/** Phôi dùng chung = nhãn của template trừ chính tên phôi. */
export function sharedPhoiOf(template: Pick<ListingTemplateSummary, "metadata" | "phoi_name">): string[] {
  return phoiLabels(template.phoi_name, template.metadata?.trello_labels).slice(1);
}

/** Nhãn đã thuộc template khác cùng shop: hai template cùng nhận một nhãn thì thẻ không tự chọn được cái nào. */
export function takenPhoiLabel<T extends Pick<ListingTemplateSummary, "id" | "shop_id" | "metadata" | "name">>(
  labels: readonly string[], templates: readonly T[], own: { id?: string; shopId: string },
): { label: string; template: T } | null {
  for (const label of labels) {
    const key = normalizePhoiKey(label);
    const template = templates.find((other) => other.id !== own.id && other.shop_id === own.shopId
      && other.metadata?.sales_channel === "FBM"
      && other.metadata.trello_labels?.some((taken) => normalizePhoiKey(taken) === key));
    if (template) return { label, template };
  }
  return null;
}

/** Ký hiệu đầu SKU mà template nhận, gồm cả ký hiệu của các phôi dùng chung. */
function templateSymbols(template: Pick<ListingTemplateSummary, "metadata">): string[] {
  const { sku_symbol: own, shared_symbols: shared = {}, trello_labels: labels = [] } = template.metadata;
  return [own, ...labels.map((label) => shared[normalizePhoiKey(label)])].filter((symbol): symbol is string => Boolean(symbol));
}

/**
 * SKU của team: ký hiệu phôi + (NL) + 2 chữ + mmdd, vd PB|TT|1223|VT01C và PB|NL|TT|1229|CP06C → "PB".
 * Xét dạng có NL trước: ký hiệu có thể chỉ 1 chữ (P|NL|EP|1015 → "P").
 */
export function skuSymbol(sku: string) {
  const value = sku.trim().toUpperCase();
  return (value.match(/^([A-Z0-9]{1,3}?)NL[A-Z]{2}\d{4}/) ?? value.match(/^([A-Z0-9]{1,2})[A-Z]{2}\d{4}/))?.[1] ?? "";
}

/**
 * Ký hiệu SKU cho template nạp trên app (form không hỏi ký hiệu): lấy theo template cùng phôi đã khai ở brand khác.
 * Trả undefined khi các brand khai khác nhau, hoặc brand này đã dùng ký hiệu đó cho phôi khác: thà không nhận còn hơn nhận sai.
 */
export function knownPhoiSymbol(
  phoiName: string,
  templates: readonly Pick<ListingTemplateSummary, "id" | "brand_name" | "phoi_name" | "metadata">[],
  own: { id?: string; brandName: string },
): string | undefined {
  const key = normalizePhoiKey(phoiName);
  const others = templates.filter((template) => template.id !== own.id && template.metadata?.sales_channel === "FBM");
  const symbols = new Set(others
    .filter((template) => normalizePhoiKey(template.phoi_name) === key)
    .map((template) => template.metadata.sku_symbol)
    .filter((symbol): symbol is string => Boolean(symbol)));
  if (symbols.size !== 1) return undefined;
  const [symbol] = symbols;
  const brand = own.brandName.trim().toLowerCase();
  const taken = others.some((template) => template.brand_name.trim().toLowerCase() === brand && templateSymbols(template).includes(symbol));
  return taken ? undefined : symbol;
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
  const bySku = symbol ? usable.filter((template) => templateSymbols(template as Pick<ListingTemplateSummary, "metadata">).includes(symbol)) : [];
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
 * Template của từng thẻ khi tải lại batch. Batch mới đã ghi sẵn; batch chạy trước khi có tách phôi thì đoán theo SKU:
 * lẫn nhiều loại sản phẩm mới tách, còn cả batch một loại là người dùng đã cố ý chọn template đó.
 */
export function batchCardTemplates<T extends PhoiTemplate & Pick<ListingTemplateSummary, "product_type" | "shop_id">>(
  batch: { cardIds: string[]; cardSkus?: string[]; cardTemplateIds?: Array<string | null>; templateId: string }, templates: readonly T[],
): Record<string, string> {
  const own = templates.find((template) => template.id === batch.templateId);
  const sameShop = own?.metadata.sales_channel === "FBM" ? templates.filter((template) => template.shop_id === own.shop_id) : [];
  const result = Object.fromEntries(batch.cardIds.map((id, index) => {
    const saved = batch.cardTemplateIds?.[index];
    if (saved) return [id, saved];
    const sku = batch.cardSkus?.[index] ?? "";
    const phoi = templateForCard({ id, name: sku, parsed: { sku } }, sameShop);
    return [id, phoi && phoi.product_type !== own!.product_type ? phoi.id : batch.templateId];
  }));
  const mixed = new Set(Object.values(result)).size > 1 || batch.cardTemplateIds?.some(Boolean);
  return mixed ? result : Object.fromEntries(batch.cardIds.map((id) => [id, batch.templateId]));
}
