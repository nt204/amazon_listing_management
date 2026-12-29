import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error file .mjs không có khai báo kiểu
import { limitWait } from "../scripts/rnd-auto/cho-han-muc.mjs";

const NOW = 1_798_540_000;
const event = (status: string, resetsAt: number, week: object = { status: "allowed", resetsAt: NOW + 5e5 }) =>
  JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status, resetsAt, rateLimitType: "five_hour", unifiedWindows: { seven_day: week } } });
const result = (is_error: boolean, text = "") => JSON.stringify({ type: "result", is_error, result: text });

test("hết hạn mức 5 giờ: chờ tới lúc mở lại rồi chạy tiếp", () => {
  assert.deepEqual(limitWait([event("allowed", NOW + 3000), event("rejected", NOW + 3000), result(true)].join("\n"), NOW), { wait: 3060, cost: 0 });
  // CLI bị ngắt trước khi ghi kết quả, dòng cuối dở dang
  assert.deepEqual(limitWait([event("rejected", NOW - 500), '{"type":"assi'].join("\n"), NOW), { wait: 60, cost: 0 });
  assert.deepEqual(limitWait([event("allowed_warning", NOW + 600), result(true, "You've hit your session limit · resets 4:50pm")].join("\n"), NOW), { wait: 660, cost: 0 });
});
test("không chờ: chạy xong, lỗi khác, chạm mức tiền, hoặc hết hạn mức tuần", () => {
  assert.equal(limitWait([event("allowed_warning", NOW + 600), result(false)].join("\n"), NOW), null);
  assert.equal(limitWait([event("allowed_warning", NOW + 600), result(true, "Reached maximum budget ($6)")].join("\n"), NOW), null);
  assert.equal(limitWait("", NOW), null);
  assert.ok("reason" in limitWait([event("rejected", NOW + 600, { status: "rejected", resetsAt: NOW + 2e5 }), result(true)].join("\n"), NOW));
});
