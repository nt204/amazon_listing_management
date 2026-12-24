import assert from "node:assert/strict";
import test from "node:test";
import { groupCardsByTemplate, templateForCard } from "@/lib/phoi-template";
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
