import test from "node:test";
import assert from "node:assert/strict";
import { ZodError } from "zod";

import { cheapKeyAlertText, cheapKeyLevel } from "../lib/admin/cheapkey-alert";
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

test("CheapKey: còn ≤ 0,5 USD là sắp hết, gần 0 là hết, tính cả giới hạn riêng của khoá; không đọc được số dư thì không báo", () => {
  const key = { envNames: [], masked: "", keyName: null, used: null, unlimited: true, expiresAt: null, error: null };
  const at = (account: number, keyRemaining: number | null = null) =>
    ({ account: { remaining: account, used: 9 }, keys: [{ ...key, remaining: keyRemaining }] });
  assert.equal(cheapKeyLevel(at(-0.0004)), "empty");
  assert.equal(cheapKeyLevel(at(0.05)), "empty");
  assert.equal(cheapKeyLevel(at(0.5)), "low");
  assert.equal(cheapKeyLevel(at(0.51)), "ok");
  assert.equal(cheapKeyLevel(at(5, 0)), "empty");
  assert.equal(cheapKeyLevel(at(5, 0.3)), "low");
  assert.equal(cheapKeyLevel({ account: null, keys: [] }), null);
  assert.match(cheapKeyAlertText(at(0), "empty"), /đã hết tiền/);
  assert.match(cheapKeyAlertText(at(0.432), "low"), /sắp hết tiền: còn 0,43 USD[^]*nạp tiền/);
  assert.match(cheapKeyAlertText(at(5, 0.3), "low"), /Một khoá CheapKey sắp hết[^]*tăng giới hạn/);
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
