import test from "node:test";
import assert from "node:assert/strict";

import {
  containsExactSkuToken,
  detectSkuFromPortfolio,
  matchPortfolioAds,
} from "../lib/accounting/ads-portfolio-sku";

test("containsExactSkuToken avoids prefix and suffix false positives", () => {
  assert.equal(
    containsExactSkuToken("loan wooden surprise box grandparents wbpl19052026gpr1", "wbpl19052026gp"),
    false,
  );
  assert.equal(
    containsExactSkuToken("loan wooden surprise box grandparents wbpl19052026gpr1", "wbpl19052026gpr1"),
    true,
  );
  assert.equal(
    containsExactSkuToken("phuong wooden surprise box grandpa wbpl19052026gp", "wbpl19052026gp"),
    true,
  );
  assert.equal(
    containsExactSkuToken("loan glass ornament mahjong gopl210701mj01", "gopl210701mj"),
    false,
  );
  assert.equal(
    containsExactSkuToken("loan ceramic tray bridesmaid cjtl130426bm", "tl130426bm"),
    false,
  );
  assert.equal(
    containsExactSkuToken("off. loan ornament newhome ocnh06093-fbm", "ocnh06093"),
    false,
  );
});

test("containsExactSkuToken matches standalone tokens with trailing status or spaces inside SKU", () => {
  assert.equal(
    containsExactSkuToken("off.loan blanket mom fba fcm02081 inactive", "fcm02081"),
    true,
  );
  assert.equal(
    containsExactSkuToken("quynh mamabear oodie ohn3008231mb (mothers day) done", "ohn3008231mb"),
    true,
  );
  assert.equal(
    containsExactSkuToken("truong 20oz tumbler husky dog f-l-150622-hk-n -1", "f-l-150622-hk-n -1"),
    true,
  );
  assert.equal(
    containsExactSkuToken("off. fbm fail f-l-150622-hk-n -1 husky", "f-l-150622-hk-n -1"),
    true,
  );
  assert.equal(
    containsExactSkuToken("loan wooden wbpl19052026gpr1 wbpl19052026gp", "wbpl19052026gp"),
    true,
  );
});

test("detectSkuFromPortfolio picks exact token and prefers longest match", () => {
  const skuMap = new Map<string, { sku: string }>([
    ["WBPL19052026GP", { sku: "WBPL19052026GP" }],
    ["WBPL19052026GPR1", { sku: "WBPL19052026GPR1" }],
    ["OC190801ES", { sku: "OC190801ES" }],
  ]);

  assert.equal(
    detectSkuFromPortfolio("Loan Wooden Surprise Box Grandparents WBPL19052026GPR1", skuMap),
    "WBPL19052026GPR1",
  );
  assert.equal(
    detectSkuFromPortfolio("Phuong Wooden Surprise Box Grandpa WBPL19052026GP", skuMap),
    "WBPL19052026GP",
  );
  assert.equal(
    detectSkuFromPortfolio("MAX BID Duc Ornament Engaged FBM Test FBMOC190801ES", skuMap),
    "",
  );
});

test("matchPortfolioAds does not bleed WBPL19052026GPR1 spend into WBPL19052026GP", () => {
  const masterRows = [
    { sku: "WBPL19052026GP", asin: "B0H2XNQ7KY" },
    { sku: "WBPL19052026GPR1", asin: "B0H2Q83XXM" },
    { sku: "GOPL210701MJ", asin: "B0H8PNMF3K" },
    { sku: "GOPL210701MJ01", asin: "B0H8PNMF99" },
  ];
  const portfolioRows = [
    {
      portfolio_key: "loan wooden surprise box grandparents wbpl19052026gpr1",
      tail_key: "wbpl19052026gpr1",
      spend: 6.62,
      sales: 19.99,
    },
    {
      portfolio_key: "phuong wooden surprise box grandpa wbpl19052026gp",
      tail_key: "wbpl19052026gp",
      spend: 0,
      sales: 0,
    },
    {
      portfolio_key: "loan glass ornament mahjong gopl210701mj01",
      tail_key: "gopl210701mj01",
      spend: 5.48,
      sales: 0,
    },
    {
      portfolio_key: "mistyped portfolio b0h2xnq7ky",
      tail_key: "b0h2xnq7ky",
      spend: 1.25,
      sales: 0,
    },
  ];

  const matched = matchPortfolioAds(masterRows, portfolioRows);
  assert.deepEqual(matched.get("WBPL19052026GPR1"), { spend: 6.62, sales: 19.99 });
  assert.deepEqual(matched.get("WBPL19052026GP"), { spend: 1.25, sales: 0 });
  assert.deepEqual(matched.get("GOPL210701MJ01"), { spend: 5.48, sales: 0 });
  assert.equal(matched.get("GOPL210701MJ"), undefined);
});
