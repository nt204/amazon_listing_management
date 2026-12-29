import assert from "node:assert/strict";
import test from "node:test";
import { GROUP_NOTICES, groupReceives, personReceives } from "../lib/telegram-notices";

test("chưa chỉnh gì: giữ đúng cách gửi trước khi có màn Bot Telegram", () => {
  assert.equal(personReceives(undefined, "auto_decrease", "ai@x.vn"), true);
  assert.equal(personReceives(undefined, "h10_cookie", "ai@x.vn"), false);
  assert.equal(personReceives(undefined, "h10_cookie", "NDTrince@gmail.com"), true);
  assert.equal(personReceives(undefined, "ppc_ingest", "ndtrince@gmail.com"), false);
  assert.equal(groupReceives(undefined, "ppc_ingest"), true);
  assert.equal(groupReceives(undefined, "usage_report"), true);
});

test("lựa chọn của admin thắng mặc định, cả bật lẫn tắt", () => {
  assert.equal(personReceives({ h10_cookie: true }, "h10_cookie", "ai@x.vn"), true);
  assert.equal(personReceives({ auto_decrease: false }, "auto_decrease", "ai@x.vn"), false);
  assert.equal(groupReceives({ usage_report: false }, "usage_report"), false);
});

test("tin có nút bấm không bao giờ gửi vào nhóm", () => {
  assert.deepEqual(GROUP_NOTICES.map((notice) => notice.id), ["ppc_ingest", "usage_report"]);
  assert.equal(groupReceives({ h10_cookie: true }, "h10_cookie"), false);
});
