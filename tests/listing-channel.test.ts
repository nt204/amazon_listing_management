import assert from "node:assert/strict";
import test from "node:test";
import { basePhoiKey, channelPhoiKey, defaultListingChannel, templatesForChannel } from "@/lib/listing-channel";
import type { ListingTemplateMetadata } from "@/lib/types";

test("listing channel follows the accounting team, until the account picks one itself", () => {
  assert.equal(defaultListingChannel(["FBM"], null), "FBM");
  assert.equal(defaultListingChannel(["FBA 1", "fba 2"], null), "FBA");
  assert.equal(defaultListingChannel(["FBM"], "FBA"), "FBA");
  assert.equal(defaultListingChannel(["FBA 2", "FBM"], "FBM"), "FBM");
  assert.equal(defaultListingChannel([], "FBM"), "FBM");
  assert.equal(defaultListingChannel([], null), "FBA");
});

test("FBA and FBM templates of one phoi keep separate keys", () => {
  assert.equal(channelPhoiKey("t-shirt", "FBA"), "t-shirt");
  assert.notEqual(channelPhoiKey("t-shirt", "FBM"), "t-shirt");
  assert.equal(basePhoiKey(channelPhoiKey("t-shirt", "FBM")), "t-shirt");
});

test("templates without a channel show on both sides until the channel has its own for that phoi", () => {
  const template = (id: string, phoi_key: string, sales_channel?: "FBA" | "FBM", shop_id = "s1") =>
    ({ id, shop_id, phoi_key, metadata: { sales_channel } as ListingTemplateMetadata });
  const ids = (list: { id: string }[]) => list.map((item) => item.id);
  const all = [
    template("old-shirt", "shirt"),
    template("fbm-shirt", channelPhoiKey("shirt", "FBM"), "FBM"),
    template("old-mug", "mug"),
    template("fba-hat", "hat", "FBA"),
    template("other-shop-shirt", "shirt", undefined, "s2"),
  ];
  assert.deepEqual(ids(templatesForChannel(all, "FBM")), ["fbm-shirt", "old-mug", "other-shop-shirt"]);
  assert.deepEqual(ids(templatesForChannel(all, "FBA")), ["old-shirt", "old-mug", "fba-hat", "other-shop-shirt"]);
});
