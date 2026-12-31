import assert from "node:assert/strict";
import test from "node:test";
import { orderProductTabs } from "@/lib/niche-research/product-tab-order";

test("Ornament, Gifts luôn đầu, rồi phôi vừa quét, cùng ngày thì nhiều ngách hơn đứng trước, keyword tự do cuối", () => {
  const order = orderProductTabs(
    [
      { key: "ornament", count: 1691, lastRunAt: "2026-12-24T16:22:22Z" },
      { key: "journal", count: 1, lastRunAt: "2026-12-25T10:27:49Z" },
      { key: "gifts", count: 1429, lastRunAt: "2026-12-25T10:31:51Z" },
      { key: "mug", count: 90, lastRunAt: "2026-12-30T04:04:33Z" },
      // shirt quét sau ceramic mug vài phút vẫn đứng sau
      { key: "shirt", count: 11, lastRunAt: "2026-12-31T02:40:00Z" },
      { key: "ceramic mug", count: 480, lastRunAt: "2026-12-31T02:38:07Z" },
      { key: "__free", count: 5000, lastRunAt: "2026-12-31T02:41:00Z" },
      { key: "moi", count: 3, lastRunAt: null },
    ],
    "__free",
  ).map(([k]) => k);
  assert.deepEqual(order, ["ornament", "gifts", "ceramic mug", "shirt", "mug", "moi", "journal", "__free"]);
});

test("chưa có lượt quét nào → theo số ngách", () => {
  assert.deepEqual(orderProductTabs([{ key: "a", count: 1, lastRunAt: null }, { key: "b", count: 2, lastRunAt: null }], "x"), [["b", 2], ["a", 1]]);
});
