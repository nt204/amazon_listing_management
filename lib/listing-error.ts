// Lỗi kỹ thuật khi tạo listing → câu ngắn cho người dùng: chuyện gì xảy ra + cần làm gì.
// Chi tiết kỹ thuật vẫn ghi ở log server (generateListing).

const text = (error: unknown) => (error instanceof Error ? error.message : String(error ?? ""));

export const isAiOutOfMoney = (message: string) => /insufficient.{0,20}(quota|balance|credit)|\b402\b/i.test(message);

/** Lỗi gọi lại có thể qua: quá tải, mạng, bài trả về thiếu. Hết tiền hoặc sai khoá thì gọi lại vô ích. */
export function isTemporaryAiError(error: unknown): boolean {
  const message = text(error);
  if (isAiOutOfMoney(message) || /\b40[13]\b|api.?key|unauthorized|permission/i.test(message)) return false;
  return error instanceof SyntaxError || (error as Error)?.name === "ZodError"
    || /\b429\b|rate.?limit|too many requests|overloaded|\b50[0234]\b|timed? ?out|connection error|fetch failed|ECONN|ENOTFOUND|network|empty response/i.test(message);
}

/** Gọi AI, gặp lỗi tạm thời thì đợi rồi gọi lại (tối đa 3 lượt). Người dùng huỷ thì dừng ngay, kể cả lúc đang đợi. */
export async function retryTemporaryAiError<T>(
  operation: () => Promise<T>,
  { signal, onRetry, waitsMs = [3_000, 10_000] }: { signal?: AbortSignal; onRetry?: (error: unknown) => void; waitsMs?: number[] } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (signal?.aborted || attempt >= waitsMs.length || !isTemporaryAiError(error)) throw error;
      onRetry?.(error);
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
        const timer = setTimeout(done, waitsMs[attempt]);
        signal?.addEventListener("abort", done);
      });
      if (signal?.aborted) throw signal.reason || error;
    }
  }
}

/** Mọi model đều hỏng: chọn lý do người dùng xử lý được trước (hết tiền → khoá lỗi → quá tải → mạng → sai mẫu). */
export function aiFailureMessage(errors: unknown[]): string {
  const all = errors.map(text);
  const some = (pattern: RegExp) => all.some((message) => pattern.test(message));
  if (all.some(isAiOutOfMoney)) return "Tài khoản AI đã hết tiền. Nhắn admin nạp thêm, rồi bấm tạo lại.";
  if (some(/\b429\b|rate.?limit|too many requests|overloaded|\b503\b/i)) return "AI đang quá tải. Đợi 1–2 phút rồi bấm tạo lại.";
  if (some(/timed? ?out|connection error|fetch failed|ECONN|ENOTFOUND|network|\b50[024]\b/i)) return "Không kết nối được với AI. Đợi ít phút rồi bấm tạo lại.";
  if (some(/\b401\b|api.?key|unauthorized|permission/i)) return "Khoá AI không dùng được. Nhắn admin kiểm tra.";
  if (errors.some((error) => error instanceof SyntaxError || (error as Error)?.name === "ZodError") || some(/empty response/i)) {
    return "AI trả về bài viết thiếu nội dung. Bấm tạo lại.";
  }
  return "AI gặp lỗi khi viết listing. Bấm tạo lại, vẫn lỗi thì nhắn admin.";
}

/** Nhóm giao hàng trong template sai (scripts/excel-automation.py): phải dừng, không được xuất file Excel thường thay thế. */
export const isTemplateShippingError = (error: unknown) => text(error).startsWith("Merchant Shipping Group");

const FALLBACK = "Có lỗi khi tạo listing. Bấm tạo lại, vẫn lỗi thì nhắn admin.";
const VIETNAMESE = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

/** Lỗi bất kỳ trong luồng tạo listing từ thẻ Trello. Câu tiếng Việt có sẵn thì giữ, chỉ bỏ phần kỹ thuật phía sau. */
export function listingErrorMessage(error: unknown): string {
  const message = text(error).trim();
  const http = message.match(/^(.*?) (?:HTTP )?\(?(\d{3})\)?(?::|$)/);
  if (http && VIETNAMESE.test(http[1])) {
    const status = Number(http[2]);
    const next =
      status === 401 || status === 403 ? "Kết nối Trello hết hạn hoặc thiếu quyền, hãy kết nối lại Trello."
      : status === 404 ? "Thẻ có thể đã bị xoá hoặc chuyển đi."
      : status === 429 ? "Trello đang giới hạn lượt gọi, đợi 1–2 phút rồi thử lại."
      : "Đợi ít phút rồi thử lại.";
    return `${http[1]}. ${next}`;
  }
  if (VIETNAMESE.test(message)) return message;
  if (/timed? ?out|timeout|fetch failed|ECONN|ENOTFOUND/i.test(message)) return "Mạng chậm hoặc mất kết nối. Đợi ít phút rồi bấm tạo lại.";
  return FALLBACK;
}
