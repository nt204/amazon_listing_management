import assert from "node:assert/strict";
import test from "node:test";
import { chunkRanges, mergeAdRows, purchaseValue } from "@/lib/shopify/meta-map";

test("doanh thu ads: một đơn nằm ở nhiều action_type chỉ tính một lần", () => {
  assert.equal(purchaseValue([
    { action_type: "purchase", value: "30.5" }, { action_type: "omni_purchase", value: "30.5" }, { action_type: "view_content", value: "99" },
  ]), 30.5);
  assert.equal(purchaseValue([{ action_type: "view_content", value: "99" }]), 0);
  assert.equal(purchaseValue(undefined), 0);
});

test("gộp campaign trùng tên trong ngày, bỏ dòng không có tiền", () => {
  const row = (date_start: string, campaign_name: string, spend: string, value?: string) => ({
    date_start, campaign_name, spend, action_values: value ? [{ action_type: "omni_purchase", value }] : undefined,
  });
  assert.deepEqual(mergeAdRows([row("2026-12-01", "A", "0.1"), row("2026-12-01", "A ", "0.2", "10"), row("2026-12-02", "A", "0"), row("2026-12-02", "B", "0", "5")]), [
    { day: "2026-12-01", campaign: "A", spend: 0.3, revenue: 10 },
    { day: "2026-12-02", campaign: "B", spend: 0, revenue: 5 },
  ]);
});

test("chia khoảng ngày liền nhau, không hở không trùng", () => {
  assert.deepEqual(chunkRanges(new Date("2026-12-23T08:00:00Z"), 35), [
    { since: "2026-11-19", until: "2026-12-18" }, { since: "2026-12-19", until: "2026-12-23" },
  ]);
  assert.deepEqual(chunkRanges(new Date("2026-12-23T08:00:00Z"), 1), [{ since: "2026-12-23", until: "2026-12-23" }]);
});
