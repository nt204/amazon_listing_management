import test from "node:test";
import assert from "node:assert/strict";
import { ZodError } from "zod";

import { cheapKeyEmpty, cheapKeyEmptyText } from "../lib/admin/cheapkey-alert";
import { aiFailureMessage, listingErrorMessage, retryTemporaryAiError } from "../lib/listing-error";

test("lỗi AI: báo lý do người dùng xử lý được, hết tiền được ưu tiên, không lộ chi tiết kỹ thuật", () => {
  const empty = new Error("403 insufficient user quota, remaining quota: $-0.000370 (request id: 2026)");
  assert.match(aiFailureMessage([new Error("API key not valid"), empty]), /hết tiền/);
  assert.doesNotMatch(aiFailureMessage([empty]), /403|quota|request/);
  assert.match(aiFailureMessage([new Error("429 rate limit")]), /quá tải/);
  assert.match(aiFailureMessage([new Error("Connection error.")]), /kết nối/);
  assert.match(aiFailureMessage([new Error("401 invalid token")]), /Khoá AI/);
  assert.match(aiFailureMessage([new SyntaxError("Unexpected token")]), /thiếu nội dung/);
  assert.match(aiFailureMessage([new ZodError([])]), /thiếu nội dung/);
  assert.match(aiFailureMessage([new Error("???")]), /nhắn admin/);
});

test("lỗi luồng Trello: giữ câu tiếng Việt, bỏ phần kỹ thuật phía sau", () => {
  assert.equal(
    listingErrorMessage(new Error("Không thể lấy thông tin thẻ Trello (401): invalid token")),
    "Không thể lấy thông tin thẻ Trello. Kết nối Trello hết hạn hoặc thiếu quyền, hãy kết nối lại Trello.",
  );
  assert.match(listingErrorMessage(new Error("Không thể tải đính kèm từ Trello HTTP 404")), /từ Trello\. Thẻ có thể/);
  assert.equal(listingErrorMessage(new Error("Brand A chưa có template")), "Brand A chưa có template");
  assert.match(listingErrorMessage(new Error("Cannot read properties of undefined")), /^Có lỗi khi tạo listing/);
});

test("CheapKey: hết tiền khi số dư gần 0 hoặc khoá hết giới hạn; không đọc được số dư thì không báo", () => {
  const key = { envNames: [], masked: "", keyName: null, used: null, unlimited: true, expiresAt: null, error: null };
  assert.equal(cheapKeyEmpty({ account: { remaining: -0.0004, used: 9 }, keys: [] }), true);
  assert.equal(cheapKeyEmpty({ account: { remaining: 0.9, used: 9 }, keys: [{ ...key, remaining: null }] }), false);
  assert.equal(cheapKeyEmpty({ account: { remaining: 5, used: 9 }, keys: [{ ...key, remaining: 0 }] }), true);
  assert.equal(cheapKeyEmpty({ account: null, keys: [] }), null);
  assert.match(cheapKeyEmptyText({ account: { remaining: 0, used: 9 } }), /hết tiền/);
});

test("tự gọi lại AI: lỗi tạm thời thì thử tối đa 3 lượt; hết tiền, sai khoá thì dừng ngay; huỷ thì không gọi nữa", async () => {
  const run = async (errors: Error[], signal?: AbortSignal, waitsMs = [1, 1]) => {
    let calls = 0;
    const result = await retryTemporaryAiError(async () => {
      const error = errors[calls++];
      if (error) throw error;
      return "ok";
    }, { signal, waitsMs }).catch((error: Error) => error.message);
    return { calls, result };
  };
  assert.deepEqual(await run([new Error("503 overloaded"), new SyntaxError("cut")]), { calls: 3, result: "ok" });
  assert.deepEqual(await run(Array(5).fill(new Error("Connection error."))), { calls: 3, result: "Connection error." });
  assert.equal((await run([new Error("403 insufficient user quota")])).calls, 1);
  assert.equal((await run([new Error("401 invalid token")])).calls, 1);
  const abort = new AbortController();
  setTimeout(() => abort.abort(new Error("huỷ")), 20);
  assert.deepEqual(await run([new Error("429 rate limit")], abort.signal, [60_000]), { calls: 1, result: "huỷ" });
});
