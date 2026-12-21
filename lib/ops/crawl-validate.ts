// Kiểm tra lệnh crawl do agent Vận hành đề xuất. Thuần hàm (không đụng DB) để test được.
// Agent chỉ điền 3 trường (loại crawl, store, ngày); mọi giá trị đều bị kiểm lại ở đây trước khi tạo phiếu.

export interface CrawlRequestInput {
  crawler: string;
  store?: string | null;
  date?: string | null;
  /** download_only = chỉ tải file về máy Mac; apply = tải và nạp vào hệ thống; trống = hỏi người bấm. */
  mode?: string | null;
}

export type CrawlMode = "download_only" | "apply" | "ask";

export interface CrawlRequest {
  crawler: string;
  /** null = tất cả store. */
  storeName: string | null;
  /** YYYY-MM-DD (hoặc YYYY-MM với kế toán tháng); null = để crawler tự chọn ngày mặc định. */
  targetDate: string | null;
  mode: CrawlMode;
}

export type CrawlValidation = { ok: true; value: CrawlRequest } | { ok: false; message: string };

const MONTHLY_CRAWLER = "accounting_monthly";

function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validateCrawlRequest(
  input: CrawlRequestInput,
  ctx: { crawlers: readonly string[]; stores: readonly string[]; today: string },
): CrawlValidation {
  const crawler = String(input.crawler || "").trim();
  if (!ctx.crawlers.includes(crawler)) {
    return { ok: false, message: `Loại crawl "${crawler}" không có. Chỉ có: ${ctx.crawlers.join(", ")}.` };
  }

  let storeName: string | null = null;
  const rawStore = String(input.store ?? "").trim();
  if (rawStore && !/^(all|tất cả|tat ca)$/i.test(rawStore)) {
    const found = ctx.stores.find((store) => store.toLowerCase() === rawStore.toLowerCase());
    if (!found) return { ok: false, message: `Không thấy store "${rawStore}" trên máy Mac. Store có: ${ctx.stores.join(", ") || "(chưa có)"}.` };
    storeName = found;
  }

  const rawDate = String(input.date ?? "").trim();
  let targetDate: string | null = null;
  if (rawDate) {
    if (crawler === MONTHLY_CRAWLER) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(rawDate)) return { ok: false, message: `Kế toán tháng cần tháng dạng YYYY-MM, nhận được "${rawDate}".` };
      if (rawDate > ctx.today.slice(0, 7)) return { ok: false, message: `Tháng ${rawDate} chưa tới.` };
    } else {
      if (!isRealDate(rawDate)) return { ok: false, message: `Ngày phải dạng YYYY-MM-DD hợp lệ, nhận được "${rawDate}".` };
      if (rawDate > ctx.today) return { ok: false, message: `Ngày ${rawDate} chưa tới.` };
    }
    targetDate = rawDate;
  }
  const rawMode = String(input.mode ?? "").trim();
  if (rawMode && rawMode !== "download_only" && rawMode !== "apply") {
    return { ok: false, message: `Chế độ "${rawMode}" không có. Chỉ có: download_only (chỉ tải về), apply (tải và nạp).` };
  }
  const mode: CrawlMode = rawMode === "download_only" || rawMode === "apply" ? rawMode : "ask";
  return { ok: true, value: { crawler, storeName, targetDate, mode } };
}

/** Cảnh báo hiện trên thẻ xác nhận, tuỳ loại lệnh. */
export function crawlWarnings(request: CrawlRequest): string[] {
  const warnings: string[] = [];
  if (request.mode === "download_only") {
    warnings.push("CHỈ TẢI FILE về máy Mac: không nạp vào hệ thống, không đổi số liệu nào.");
  } else if (request.crawler === MONTHLY_CRAWLER) {
    warnings.push("Tải xong sẽ TÍNH LẠI và GHI ĐÈ số kế toán của tháng này, đồng thời tính lại cả tháng trước (phí thanh toán muộn, tồn đầu kỳ ảnh hưởng chéo).");
  }
  if (!request.storeName) warnings.push("Chạy TẤT CẢ store, lâu hơn một store.");
  return warnings;
}
