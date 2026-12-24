import assert from "node:assert/strict";
import test from "node:test";
import { listingFileName, listingZipName } from "@/lib/listing-file-name";
import { checkTemplateFillsOnce } from "@/lib/trello-listing-processor";

test("the file is named after the blank and the lowest SKU in it", () => {
  assert.equal(listingFileName("Photo Brick", ["PBTT1223VT10C", "PBTT1223VT02C", "PBTT1223VT01C"], ".xlsm"), "Photo Brick_PBTT1223VT01C.xlsm");
  assert.equal(listingFileName("Cốc Sứ/Đen", ["A\"1"], ".xlsx"), "Coc Su-Den_A-1.xlsx");
  assert.equal(listingFileName("", [], ".xlsx"), "Listing_listing.xlsx");
});

test("a ZIP carries the blank's name, or the number of blanks when it holds several", () => {
  const shirt = { phoi: "T-shirt", skus: ["TSTT1221VT02C", "TSTT1221VT01C"] };
  assert.equal(listingZipName([shirt]), "T-shirt_TSTT1221VT01C.zip");
  assert.equal(listingZipName([shirt, { phoi: "Photo Brick", skus: ["PBTT1223VT01C"] }]), "2 phoi_PBTT1223VT01C.zip");
});

test("a template is test-filled once, and again only after a failure", async () => {
  let fills = 0;
  const failing = async () => { fills += 1; throw new Error("Merchant Shipping Group sai"); };
  await assert.rejects(checkTemplateFillsOnce("t:1", failing));
  const working = async () => { fills += 1; };
  await Promise.all([checkTemplateFillsOnce("t:1", working), checkTemplateFillsOnce("t:1", working)]);
  await checkTemplateFillsOnce("t:1", working);
  assert.equal(fills, 2);
});
