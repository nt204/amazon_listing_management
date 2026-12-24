import assert from "node:assert/strict";
import test from "node:test";
import { batchFailureReasons } from "@/lib/batch-failures";

test("failed cards are grouped by reason, biggest group first, finished cards left out", () => {
  const failed = (sku: string, error_message: string | null) => ({ status: "failed", card_name: `${sku}/`, error_message });
  assert.deepEqual(batchFailureReasons([
    failed("TS1", "Hết hạn mức"), failed("PB1", "Thiếu ảnh"), failed("PB2", "Thiếu ảnh"),
    { status: "completed", sku: "OK1", error_message: null }, failed("X", null),
  ]), ["2 thẻ: Thiếu ảnh (PB1, PB2)", "1 thẻ: Hết hạn mức (TS1)", "1 thẻ: Lỗi không rõ (X)"]);
  assert.deepEqual(batchFailureReasons([]), []);
});
