// Đọc mục "Customers say" trên trang sản phẩm Amazon: khách khen gì, chê gì, bao nhiêu người nói. Đây là phần ai cũng xem được;
// đọc từng review đầy đủ thì Amazon bắt đăng nhập nên không làm. Dùng chung trình duyệt + zip Mỹ với bước search.
import { launchBrowser, PAGE_TIMEOUT_MS, setDeliveryZip, USER_AGENT } from "./amazon-search";

export interface CustomerAspect { name: string; total: number; positive: number; negative: number; quotes: string[] }
export interface CustomersSay { asin: string; title: string; price: string; rating: string; reviews: string; summary: string; aspects: CustomerAspect[] }

/** Tách chữ của khối "Customers say" thành từng ý khách nhắc tới. */
export function parseCustomersSay(text: string): Pick<CustomersSay, "summary" | "aspects"> {
  const flat = text.replace(/\s+/g, " ").trim();
  const summary = flat.match(/Customers say (.*?)\s*AI Generated from/)?.[1].trim() ?? "";
  const head = /(\d[\d,]*) customers? mentions? "([^"]+)" (\d[\d,]*) positive (\d[\d,]*) negative/g;
  const found = Array.from(flat.matchAll(head));
  const count = (s: string) => Number(s.replace(/,/g, ""));
  const aspects = found.map((m, i) => {
    const body = flat.slice(m.index + m[0].length, found[i + 1]?.index ?? flat.length);
    const quotes = Array.from(body.matchAll(/" ?((?:(?!" Read more).)+?) ?" Read more/g), (q) => q[1].trim());
    return { name: m[2], total: count(m[1]), positive: count(m[3]), negative: count(m[4]), quotes };
  });
  return { summary, aspects };
}

/** Đọc lần lượt từng trang, gặp captcha thì dừng hẳn. */
export async function readCustomersSay(asins: string[], onItem: (item: CustomersSay) => void): Promise<void> {
  const browser = await launchBrowser(true);
  try {
    const context = await browser.newContext({ userAgent: USER_AGENT, locale: "en-US", viewport: { width: 1400, height: 1200 } });
    await context.route(/\.(jpe?g|png|gif|webp|svg|woff2?|ttf|mp4|webm)(\?|$)/i, (route) => route.abort());
    const page = await context.newPage();
    await setDeliveryZip(page, "10001");
    for (const asin of asins) {
      await page.goto(`https://www.amazon.com/dp/${asin}?th=1&psc=1`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS });
      if (await page.$("form[action*='validateCaptcha']")) throw new Error(`Amazon hiện captcha ở trang ${asin}`);
      const next = page.locator("button:has-text('Continue shopping')").first();
      if (await next.isVisible().catch(() => false)) {
        await next.click();
        await page.waitForLoadState("domcontentloaded");
      }
      await page.waitForSelector("#productTitle", { timeout: 15_000 }).catch(() => null);
      // Không đặt tên hàm trong evaluate: tsx chèn thêm __name, trình duyệt không có
      const [title, price, rating, reviews] = await page.evaluate((selectors) => selectors.map((q) => (document.querySelector(q)?.textContent ?? "").replace(/\s+/g, " ").trim()), [
        "#productTitle", "#corePrice_feature_div .a-offscreen, .a-price .a-offscreen", "#acrPopover .a-size-base, #acrPopover .a-icon-alt", "#acrCustomerReviewText",
      ]);
      const text = await page.evaluate((slot) => {
        const box = document.querySelector(slot);
        if (!box) return "";
        const parts: string[] = [];
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest("script,style")) parts.push(walk.currentNode.textContent ?? "");
        return parts.join(" ");
      }, "[data-csa-c-slot-id='cr-product-insights-detail-page']");
      onItem({ asin, title, price, rating, reviews, ...parseCustomersSay(text) });
      await page.waitForTimeout(800);
    }
  } finally {
    await browser.close().catch(() => { });
  }
}
