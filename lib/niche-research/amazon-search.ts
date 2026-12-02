// Crawl nhiều trang kết quả search Amazon US cho một từ khoá gốc.
//
// - Đặt địa chỉ giao hàng về zip Mỹ trước khi search: crawl từ IP Việt Nam mà không đặt thì Amazon hiện
//   "Deliver to Vietnam", kết quả lệch so với người mua Mỹ (ít trang hơn, trùng ASIN giữa các trang).
// - Amazon chỉ cho xem ~7 trang mỗi kiểu sắp xếp, nên chạy thêm các kiểu sort rồi gộp để phủ rộng hơn.
import { existsSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
import type { SearchHit } from "./types";

export const SEARCH_SORTS = {
  relevance: "",
  newest: "date-desc-rank",
  bestseller: "exact-aware-popularity-rank",
  review: "review-rank",
  price_low: "price-asc-rank",
  price_high: "price-desc-rank",
} as const;

export type SearchSort = keyof typeof SEARCH_SORTS;

export interface AmazonSearchOptions {
  maxPages?: number;
  /** Số trang riêng cho từng kiểu sắp xếp (vd liên quan 5 trang, mới nhất 1 trang); thiếu thì dùng maxPages. */
  pagesBySort?: Partial<Record<SearchSort, number>>;
  sorts?: SearchSort[];
  zipCode?: string;
  headless?: boolean;
  onProgress?: (message: string) => void;
  /**
   * Chụp ô kết quả của từng ASIN (lần đầu thấy) ngay trên trang search đang mở — không mở thêm trang nào.
   * Nhận JPEG; lỗi chụp một ô thì bỏ qua ô đó.
   */
  onCard?: (asin: string, jpeg: Buffer) => void;
}

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Chờ tải trang Amazon tối đa 60 giây (40 giây hay bị quá giờ khi Amazon / mạng chậm buổi sáng). */
export const PAGE_TIMEOUT_MS = 60_000;

export async function launchBrowser(headless: boolean): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  // Cùng thứ tự tìm Chrome với lib/helium10-playwright.ts (máy Mac dev và VPS Linux).
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_PATH,
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
  return chromium.launch({
    headless,
    executablePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
}

/** Đổi địa chỉ giao hàng qua đúng endpoint mà popup "Deliver to" của Amazon gọi. */
export async function setDeliveryZip(page: Page, zipCode: string): Promise<string> {
  await page.goto("https://www.amazon.com/s?k=ornament", { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
  const modalAttr = await page
    .$eval("#nav-global-location-data-modal-action", (el) => el.getAttribute("data-a-modal"))
    .catch(() => null);
  if (!modalAttr) throw new Error("Không thấy nút chọn địa chỉ giao hàng trên Amazon (có thể bị chặn/captcha).");
  const modalToken: string = JSON.parse(modalAttr).ajaxHeaders?.["anti-csrftoken-a2z"] ?? "";

  const status = await page.evaluate(
    async ({ modalToken, zipCode }) => {
      const html = await (
        await fetch(
          "/portal-migration/hz/glow/get-rendered-address-selections?deviceType=desktop&pageType=Search&storeContext=NoStoreName&actionSource=desktop-modal",
          { credentials: "include", headers: { "anti-csrftoken-a2z": modalToken } },
        )
      ).text();
      const token = html.match(/CSRF_TOKEN\s*:\s*"([^"]+)"/)?.[1];
      if (!token) return "no-csrf";
      const res = await fetch("/portal-migration/hz/glow/address-change?actionSource=glow", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", "anti-csrftoken-a2z": token },
        body: JSON.stringify({
          locationType: "LOCATION_INPUT",
          zipCode,
          deviceType: "web",
          storeContext: "generic",
          pageType: "Search",
          actionSource: "glow",
        }),
      });
      const body = await res.json().catch(() => ({}));
      return body?.isAddressUpdated ? "ok" : `fail-${res.status}`;
    },
    { modalToken, zipCode },
  );
  if (status !== "ok") throw new Error(`Không đặt được zip ${zipCode} trên Amazon (${status}).`);

  await page.reload({ waitUntil: "domcontentloaded" });
  return (await page.$eval("#glow-ingress-line2", (el) => el.textContent?.trim() ?? "").catch(() => "")) || zipCode;
}

async function extractHits(page: Page): Promise<Omit<SearchHit, "sort" | "page">[]> {
  return page.$$eval("div[data-component-type='s-search-result'][data-asin]", (elements) =>
    elements
      .map((el, index) => {
        const asin = (el.getAttribute("data-asin") || "").trim();
        if (asin.length !== 10) return null;
        const title = (el.querySelector("h2")?.textContent || "").replace(/\s+/g, " ").trim();
        const priceText = (el.querySelector(".a-price .a-offscreen")?.textContent || "").trim();
        const image = el.querySelector("img.s-image")?.getAttribute("src") || "";
        const boughtText =
          Array.from(el.querySelectorAll("span.a-size-base.a-color-secondary"))
            .map((span) => span.textContent?.trim() || "")
            .find((text) => /bought in past/i.test(text)) || "";
        const sponsored =
          el.classList.contains("AdHolder") ||
          Boolean(el.querySelector(".puis-sponsored-label-text")) ||
          /^\s*Sponsored\b/.test(el.textContent || "");
        return { asin, title, priceText, image, boughtText, sponsored, position: index + 1 };
      })
      .filter((hit): hit is NonNullable<typeof hit> => hit !== null),
  );
}

/** Chụp ô kết quả (ảnh, tên, sao, "bought in past month", giá) của các ASIN chưa chụp trên trang hiện tại. */
async function captureCards(page: Page, asins: string[], captured: Set<string>, onCard: (asin: string, jpeg: Buffer) => void) {
  for (const asin of asins) {
    if (captured.has(asin)) continue;
    captured.add(asin);
    try {
      const card = page.locator(`div[data-component-type='s-search-result'][data-asin='${asin}']`).first();
      await card.scrollIntoViewIfNeeded({ timeout: 5_000 });
      // Ảnh sản phẩm tải lười: chờ tối đa 3 giây cho ảnh hiện
      await card
        .locator("img.s-image")
        .first()
        .evaluate(
          (img: HTMLImageElement) =>
            img.complete
              ? null
              : new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  setTimeout(resolve, 3_000);
                }),
          undefined,
          { timeout: 5_000 },
        )
        .catch(() => {});
      onCard(asin, await card.screenshot({ type: "jpeg", quality: 80, timeout: 10_000 }));
    } catch {
      // ô bị che / biến mất — bỏ qua, không ảnh hưởng dữ liệu
    }
  }
}

/**
 * Crawl `maxPages` trang cho mỗi kiểu sắp xếp. Trả về mọi lần thấy ASIN (cùng ASIN có thể xuất hiện ở nhiều
 * sort/trang) — bên gọi gộp theo ASIN.
 */
export async function crawlAmazonSearch(query: string, options: AmazonSearchOptions = {}): Promise<SearchHit[]> {
  const maxPages = options.maxPages ?? 10;
  const sorts = options.sorts?.length ? options.sorts : (["relevance"] as SearchSort[]);
  const log = options.onProgress ?? (() => {});

  const browser = await launchBrowser(options.headless ?? true);
  try {
    const context = await browser.newContext({
      userAgent: USER_AGENT,
      locale: "en-US",
      viewport: { width: 1366, height: 900 },
      extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    });
    await context.addCookies([
      { name: "i18n-prefs", value: "USD", domain: ".amazon.com", path: "/" },
      { name: "lc-main", value: "en_US", domain: ".amazon.com", path: "/" },
    ]);
    const page = await context.newPage();
    const location = await setDeliveryZip(page, options.zipCode ?? "10001");
    log(`Địa chỉ giao hàng: ${location}`);

    const hits: SearchHit[] = [];
    const captured = new Set<string>();
    for (const sort of sorts) {
      const pagesForSort = options.pagesBySort?.[sort] ?? maxPages;
      for (let pageNo = 1; pageNo <= pagesForSort; pageNo++) {
        const url = new URL("https://www.amazon.com/s");
        url.searchParams.set("k", query);
        if (SEARCH_SORTS[sort]) url.searchParams.set("s", SEARCH_SORTS[sort]);
        if (pageNo > 1) url.searchParams.set("page", String(pageNo));

        await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
        if (await page.$("form[action*='validateCaptcha']")) {
          throw new Error(`Amazon hiện captcha ở ${sort} trang ${pageNo} — dừng để tránh bị chặn thêm.`);
        }
        const pageHits = await extractHits(page);
        log(`[${sort}] trang ${pageNo}: ${pageHits.length} sản phẩm`);
        if (pageHits.length === 0) break; // hết trang
        hits.push(...pageHits.map((hit) => ({ ...hit, sort, page: pageNo })));
        if (options.onCard) await captureCards(page, pageHits.map((h) => h.asin), captured, options.onCard);
        await sleep(2000 + Math.random() * 2000);
      }
    }
    await context.close();
    return hits;
  } finally {
    await browser.close().catch(() => {});
  }
}
