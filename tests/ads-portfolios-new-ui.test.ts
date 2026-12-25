import assert from "node:assert/strict";
import test from "node:test";

import {
  buildLegacyPortfolioCsv,
  dateRangeLabel,
  parsePageStatus,
  toLegacyPortfolioRows,
} from "../mac-crawler/ads_portfolios_new_ui";

const HEADER =
  "Portfolio name,Status,Budget (converted),Budget,Budget start,Budget end,Impressions,Clicks,CTR,Total cost (USD),CPC (USD),Sales (USD),Purchases,ACOS,ROAS,Purchases (new to brand),Percent of purchases new to brand,Sales (new to brand) (USD),Percent of sales new to brand,Actions";

test("đổi cột giao diện mới về đúng cột file Portfolios cũ", () => {
  const rows = toLegacyPortfolioRows(
    `\uFEFF${HEADER}\n"Loan Ornament, ""14th"" GOL011225EA14TH",Delivering,,,,,"1,691",4,0.0058,"$1,204.74",1.19,16.99,1,0.2790,3.58,0,0,0,0,\n`,
  );
  const lines = buildLegacyPortfolioCsv(rows).trim().split("\n"); // trim() bỏ luôn BOM ở đầu
  assert.equal(
    lines[0],
    "State,Portfolio,Status,Budget type,Budget(USD),Budget start,Budget end,Campaign count,Impressions,Clicks,CTR,Spend(USD),CPC(USD),Orders,Sales(USD),ACOS,ROAS,NTB orders,% of orders NTB,NTB sales(USD),% of sales NTB,Viewable impressions,VCPM(USD)",
  );
  assert.equal(
    lines[1],
    ',"Loan Ornament, ""14th"" GOL011225EA14TH",PORTFOLIO_STATUS_ENABLED,,,,,,1691,4,0.0058,1204.74,1.19,1,16.99,0.2790,3.58,0,0,0,0,,',
  );
});

test("thiếu cột chi phí thì báo lỗi, không ghi 0", () => {
  assert.throws(() => toLegacyPortfolioRows("Portfolio name,Status,Impressions,Clicks\nA,Delivering,1,1\n"), /Total cost \(USD\)/);
});

test("đọc số dòng của trang và nhãn ngày", () => {
  assert.deepEqual(parsePageStatus("301-600 of 2,541 results"), { from: 301, to: 600, total: 2541 });
  assert.equal(parsePageStatus("No results"), null);
  assert.equal(dateRangeLabel({ start: "2026-12-23", end: "2026-12-23" }), "Dec 23, 2026");
  assert.equal(dateRangeLabel({ start: "2026-11-01", end: "2026-11-30" }), "Nov 1 - Nov 30, 2026");
});
