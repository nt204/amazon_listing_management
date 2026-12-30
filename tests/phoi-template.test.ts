import assert from "node:assert/strict";
import test from "node:test";
import { batchCardTemplates, cardsOfOtherProduct, groupCardsByTemplate, knownPhoiSymbol, phoiLabels, sharedPhoiOf, skuSymbol, takenPhoiLabel, templateForCard } from "@/lib/phoi-template";
import type { ListingTemplateMetadata } from "@/lib/types";

const template = (id: string, label?: string, sku_symbol?: string) => ({
  id, is_ready: true, metadata: { trello_labels: label ? [label] : undefined, sku_symbol } as ListingTemplateMetadata,
});
const templates = [
  template("shirt", "T-shirt", "TS"), template("brick", "Photo Brick", "PB"), template("glass", "Glass Ornament", "HO"),
  template("plate", "Plate", "P"), template("manual"),
];
const card = (name: string, ...labels: string[]) => ({ id: name, name, labels: labels.map((label) => ({ name: label })) });

test("the blank label on the card decides the template, whatever its case or the other labels", () => {
  assert.equal(templateForCard(card("TSTT1221VT06C/", "photo brick", "1 điểm", "Christmas"), templates)?.id, "brick");
});

test("a card without a blank label falls back to the SKU symbol", () => {
  assert.equal(templateForCard(card("PBTT1223VT01C"), templates)?.id, "brick");
  assert.equal(templateForCard(card("TSTT1221VT06C/", "Vet Tech"), templates)?.id, "shirt");
  assert.equal(templateForCard(card("PTT1223VT01C"), templates)?.id, "plate");
  assert.equal(templateForCard(card("TUMBLER14OZ"), templates), null);
});

test("two blank labels are not guessed", () => {
  assert.equal(templateForCard(card("TSTT1221VT06C", "T-shirt", "Photo Brick"), templates), null);
});

test("a mixed selection is split into one group per template", () => {
  const { groups, unmatched } = groupCardsByTemplate(
    [card("TSTT1221VT06C"), card("PBTT1223VT01C"), card("TSTT1221VT07C"), card("LẠ")], templates,
  );
  assert.deepEqual(groups.map((group) => [group.template.id, group.cards.length]), [["shirt", 2], ["brick", 1]]);
  assert.deepEqual(unmatched.map((item) => item.name), ["LẠ"]);
});

const typed = (id: string, product_type: string, label?: string, symbol?: string, channel = "FBM") => {
  const base = template(id, label, symbol);
  return { ...base, product_type, shop_id: "shop", metadata: { ...base.metadata, sales_channel: channel } as ListingTemplateMetadata };
};
const store = [
  typed("shirt", "SHIRT", "T-shirt", "TS"), typed("brick", "PICTURE_FRAME", "Photo Brick", "PB"),
  typed("old-shirt", "SHIRT"), typed("fba", "MUG", undefined, undefined, "FBA"),
];

test("an old batch holding two blanks sends each card to its own template", () => {
  const batch = { cardIds: ["1", "2", "3"], cardSkus: ["TSTT1221VT06C", "PBTT1223VT01C", "TSTT1221VT07C"] };
  assert.deepEqual(batchCardTemplates({ ...batch, templateId: "old-shirt" }, store), { 1: "old-shirt", 2: "brick", 3: "old-shirt" });
  assert.deepEqual(batchCardTemplates({ ...batch, templateId: "fba" }, store), { 1: "fba", 2: "fba", 3: "fba" });
  assert.deepEqual(batchCardTemplates({ cardIds: ["2"], cardSkus: ["PBTT1223VT01C"], templateId: "shirt" }, store), { 2: "shirt" });
});

test("a new batch downloads with the template saved on each card", () => {
  assert.deepEqual(batchCardTemplates(
    { cardIds: ["1", "2"], cardSkus: ["PBTT1223VT01C", "X"], cardTemplateIds: ["shirt", "brick"], templateId: "shirt" }, store,
  ), { 1: "shirt", 2: "brick" });
});

test("a hand-picked template flags cards of another product only", () => {
  const cards = [card("TSTT1221VT06C"), card("PBTT1223VT01C"), card("LẠ")];
  assert.deepEqual(cardsOfOtherProduct(cards, store[2], store).map((item) => item.name), ["PBTT1223VT01C"]);
});

test("one template can serve several blanks, and a blank belongs to one template only", () => {
  const labels = phoiLabels("Hanging Ornament", ["Suncatcher", "hanging ornament", " Mug "]);
  assert.deepEqual(labels, ["Hanging Ornament", "Suncatcher", "Mug"]);
  const shared = { ...typed("ornament", "HANGING_ORNAMENT"), name: "Shop - Hanging Ornament (FBM)", phoi_name: "Hanging Ornament" };
  shared.metadata = { ...shared.metadata, trello_labels: labels };
  assert.deepEqual(sharedPhoiOf(shared), ["Suncatcher", "Mug"]);
  assert.equal(templateForCard(card("X", "suncatcher"), [shared])?.id, "ornament");
  assert.equal(takenPhoiLabel(["MUG"], [shared], { shopId: "shop" })?.template.id, "ornament");
  assert.equal(takenPhoiLabel(["MUG"], [shared], { id: "ornament", shopId: "shop" }), null);
  assert.equal(takenPhoiLabel(["MUG"], [shared], { shopId: "other" }), null);
});

test("a shared blank keeps its own SKU symbol while it stays on the template", () => {
  const shared = typed("ornament", "HANGING_ORNAMENT", "Glass Ornament", "HO");
  const metadata = { ...shared.metadata, trello_labels: ["Glass Ornament", "Acrylic Ornament"], shared_symbols: { "acrylic-ornament": "AO" } };
  assert.equal(templateForCard(card("AOTT1221VT01C"), [{ ...shared, metadata }])?.id, "ornament");
  assert.equal(templateForCard(card("HOTT1221VT01C"), [{ ...shared, metadata }])?.id, "ornament");
  assert.equal(templateForCard(card("AOTT1221VT01C"), [{ ...shared, metadata: { ...metadata, trello_labels: ["Glass Ornament"] } }]), null);
});

test("the NL marker between the blank symbol and the idea letters is skipped", () => {
  const symbols = { PBNLTT1229CP06C: "PB", "PNLEP1015CM04C/": "P", STNLNL0904CM13C: "ST", SBKNLEP1111MJ01C: "SBK", "3ONLEP1101CM01C": "3O", TSNL1223VT01C: "TS", PBTT1223VT01C: "PB", PTT1223VT01C: "P", TUMBLER14OZ: "" };
  for (const [sku, symbol] of Object.entries(symbols)) assert.equal(skuSymbol(sku), symbol, sku);
  assert.equal(templateForCard(card("PBNLTT1229CP06C/", "Couple"), templates)?.id, "brick");
  assert.equal(templateForCard(card("PNLEP1015CM10C"), templates)?.id, "plate");
});

test("a template uploaded in the app takes the SKU symbol other brands use for the same blank", () => {
  const entry = (id: string, brand_name: string, phoi_name: string, symbol?: string) => ({
    ...typed(id, "X", phoi_name, symbol), brand_name, phoi_name,
  });
  const catalog = [entry("1", "Fast", "Photo Brick", "PB"), entry("2", "Tuly", "Photo Brick"),
    entry("3", "Fast", "Woven Blanket", "WB"), entry("4", "Tuly", "Wood Block", "WB"),
    entry("5", "Fast", "Car Visor Clip", "VC"), entry("6", "Boz", "Car Visor Clip", "CV")];
  assert.equal(knownPhoiSymbol("photo brick", catalog, { id: "2", brandName: "TULY" }), "PB");
  assert.equal(knownPhoiSymbol("Woven Blanket", catalog, { brandName: "Tuly" }), undefined);
  assert.equal(knownPhoiSymbol("Car Visor Clip", catalog, { brandName: "Tuly" }), undefined);
  assert.equal(knownPhoiSymbol("Mug", catalog, { brandName: "Tuly" }), undefined);
});
