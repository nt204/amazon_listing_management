// Chụp phần đầu trang sản phẩm Amazon (ảnh, tên, sao/review, "X+ bought in past month", giá, biến thể, ô mua)
// làm minh chứng bán tốt cho R&D. Dùng chung trình duyệt + zip Mỹ với bước search (máy quét ngách).
import type { Page } from "playwright-core";
import { launchBrowser, PAGE_TIMEOUT_MS, setDeliveryZip, USER_AGENT } from "./amazon-search";

/** Trình duyệt 1500 px rộng (như màn laptop), đủ cao để cả khung cắt nằm trong màn hình. */
const VIEWPORT = { width: 1500, height: 1250 };
/** Khung cắt: từ breadcrumb xuống ~860 px — ảnh, tên, sao/review, "bought", giá, biến thể, ô mua, đầu mô tả. */
const SHOT_HEIGHT = 860;

export class AmazonCaptchaError extends Error {}

export type PageShotResult =
  | { asin: string; ok: true; jpeg: Buffer }
  | { asin: string; ok: false; skip: boolean; reason: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function isCaptcha(page: Page) {
  return Boolean(await page.$("form[action*='validateCaptcha']"));
}

async function shootOne(page: Page, asin: string, zipLabel: string): Promise<PageShotResult> {
  await page.goto(`https://www.amazon.com/dp/${asin}?th=1&psc=1`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
  if (await isCaptcha(page)) throw new AmazonCaptchaError(`Amazon hiện captcha ở trang ${asin}`);
  // Trang chặn nhẹ "Click the button below to continue shopping" → bấm tiếp
  const cont = page.locator("button:has-text('Continue shopping'), a:has-text('Continue shopping')").first();
  if (await cont.isVisible().catch(() => false)) {
    await cont.click().catch(() => {});
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    if (await isCaptcha(page)) throw new AmazonCaptchaError(`Amazon hiện captcha ở trang ${asin}`);
  }
  const title = await page.waitForSelector("#productTitle", { timeout: 15_000 }).catch(() => null);
  if (!title) {
    const notFound = /page not found|looking for something/i.test(await page.title().catch(() => ""));
    return { asin, ok: false, skip: notFound, reason: notFound ? "Trang không tồn tại" : "Không thấy tên sản phẩm" };
  }
  await page.waitForLoadState("load", { timeout: 15_000 }).catch(() => {});
  await page
    .waitForFunction(
      () => {
        const img = document.querySelector<HTMLImageElement>("#landingImage, #imgBlkFront, #main-image-container img");
        return !img || img.complete;
      },
      undefined,
      { timeout: 8_000 },
    )
    .catch(() => {});
  // Đóng dấu ngày chụp + ASIN ở góc ảnh (ảnh chuyển sang Lark vẫn biết chụp lúc nào)
  const stamp = `Chụp ${new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} · ${asin} · giao tới ${zipLabel}`;
  // Cắt từ breadcrumb (bỏ thanh menu + banner quảng cáo phía trên) xuống SHOT_HEIGHT px
  const top = await page.evaluate(
    ({ text, height }) => {
      // Ẩn popup "Sign in" có thể che ô mua hàng
      const hide = document.createElement("style");
      hide.textContent = "#nav-signin-tooltip,.nav-signin-tt,#nav-flyout-ya-signin,.nav-flyout{display:none!important}";
      document.head.appendChild(hide);
      window.scrollTo(0, 0);
      const crumbs = document.querySelector("#wayfinding-breadcrumbs_feature_div, #wayfinding-breadcrumbs_container");
      const title = document.querySelector("#productTitle");
      const y = crumbs
        ? crumbs.getBoundingClientRect().top - 6
        : title
          ? title.getBoundingClientRect().top - 60
          : 0;
      const start = Math.max(0, Math.round(y));
      // Dấu ngày chụp ở góc dưới phải của khung cắt (ảnh chuyển sang Lark vẫn biết chụp lúc nào)
      const el = document.createElement("div");
      el.textContent = text;
      el.setAttribute(
        "style",
        `position:absolute;right:12px;top:${start + height - 36}px;z-index:2147483647;background:rgba(15,23,42,.82);` +
          "color:#fff;font:600 13px/1.4 Arial,sans-serif;padding:5px 10px;border-radius:6px;pointer-events:none",
      );
      document.body.appendChild(el);
      return start;
    },
    { text: stamp, height: SHOT_HEIGHT },
  );
  const height = Math.min(SHOT_HEIGHT, VIEWPORT.height - top);
  return {
    asin,
    ok: true,
    jpeg: await page.screenshot({
      type: "jpeg",
      quality: 82,
      timeout: 20_000,
      clip: { x: 0, y: top, width: VIEWPORT.width, height },
    }),
  };
}

/**
 * Chụp lần lượt các ASIN trong 1 trình duyệt. Gặp captcha thì dừng ngay (ném AmazonCaptchaError) — kết quả đã chụp
 * trước đó vẫn được giao qua onResult.
 */
export async function captureProductPages(
  asins: string[],
  options: { zipCode?: string; onResult: (result: PageShotResult) => void; onProgress?: (message: string) => void },
) {
  const log = options.onProgress ?? (() => {});
  const browser = await launchBrowser(true);
  try {
    const context = await browser.newContext({
      userAgent: USER_AGENT,
      locale: "en-US",
      viewport: VIEWPORT,
      extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
    });
    await context.addCookies([
      { name: "i18n-prefs", value: "USD", domain: ".amazon.com", path: "/" },
      { name: "lc-main", value: "en_US", domain: ".amazon.com", path: "/" },
    ]);
    const page = await context.newPage();
    const zip = options.zipCode ?? "10001";
    await setDeliveryZip(page, zip);
    for (const asin of asins) {
      try {
        const result = await shootOne(page, asin, zip);
        log(result.ok ? `chụp ${asin}` : `bỏ ${asin}: ${result.reason}`);
        options.onResult(result);
      } catch (error) {
        if (error instanceof AmazonCaptchaError) throw error;
        const reason = error instanceof Error ? error.message.split("\n")[0].slice(0, 160) : String(error);
        log(`lỗi ${asin}: ${reason}`);
        options.onResult({ asin, ok: false, skip: false, reason });
      }
      await sleep(2_000 + Math.random() * 2_000);
    }
    await context.close();
  } finally {
    await browser.close().catch(() => {});
  }
}
