import assert from "node:assert/strict";
import test from "node:test";
import { buildFullKwExport } from "../lib/ppc/kw-export";

const base = { campaignName: "", clicks: 5, spend: 5.05, sales: 63.96, orders: 4, impressions: 47 };
const bid = (cpc: number) => cpc;

test("export KW full: dòng tổng ra đủ chỉ số, không có cột campaign", () => {
  const { columns, rows } = buildFullKwExport(
    [{ ...base, customerSearchTerm: "gifts for cancer survivors", campaignName: "camp đại diện", sku: "GOL020825CS", searchVolume: 103, estImpressionShare: 22.8, grouped: true }],
    "ALL",
    bid,
  );
  assert.deepEqual(columns.map((c) => c.header), [
    "SKU", "Keyword", "Bid", "SV", "IS ước tính (%)", "Org Rank", "Spon Rank", "Impression", "Clicks", "CTR", "Spend", "Sales", "Orders", "CVR", "CPC", "ACOS",
  ]);
  const r = rows[0];
  assert.equal(r.sku, "GOL020825CS");
  assert.equal(r.sv, 103);
  assert.equal(r.bid, 1.01);
  assert.equal(((r.ctr as number) * 100).toFixed(2), "10.64");
  assert.equal(r.cvr, 0.8);
  assert.equal(((r.acos as number) * 100).toFixed(1), "7.9");
});

test("export KW full: dòng chi tiết giữ từng campaign; SV -1 và ACOS không có sales để trống", () => {
  const detail = { ...base, customerSearchTerm: "cancer free ornament", adType: "SP", matchType: "Exact", searchVolume: -1, sales: 0 };
  const { columns, rows } = buildFullKwExport([{ ...detail, campaignName: "A" }, { ...detail, campaignName: "B" }], "SKU1", bid);
  assert.deepEqual(rows.map((r) => r.campaign), ["A", "B"]);
  assert.ok(columns.some((c) => c.key === "matchType"));
  assert.equal(rows[0].sv, null);
  assert.equal(rows[0].acos, null);
});

test("export KW full: tick cả dòng tổng lẫn chi tiết cùng keyword thì chỉ lấy dòng tổng", () => {
  const { rows } = buildFullKwExport(
    [{ ...base, customerSearchTerm: "Beat Cancer", grouped: true }, { ...base, customerSearchTerm: "beat cancer", campaignName: "A" }],
    "SKU1",
    bid,
  );
  assert.equal(rows.length, 1);
});
