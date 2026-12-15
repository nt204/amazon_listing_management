// Lấy danh sách Amazon "Hot New Releases" của một danh mục (top 100 = 2 trang × 50) — chạy trên máy quét.
//
// Mỗi trang có thuộc tính data-client-recs-list chứa ĐỦ 50 ASIN kèm thứ hạng (render.zg.rank), nhưng chỉ ~30 ô đầu
// được vẽ sẵn tên/ảnh/giá/rating; 20 ô sau Amazon tải thêm khi cuộn. Ở đây: đọc danh sách đủ 50 ASIN từ thuộc tính đó
// (thứ hạng chắc chắn), cuộn trang để Amazon vẽ thêm ô, đọc chi tiết các ô đã vẽ; ASIN còn thiếu tên/ảnh thì bước
// SellerSprite sau đó bù. (Tìm trên GitHub 11/12/2026: các scraper mã nguồn mở chỉ cuộn trang + đọc ô — hay sót 4–12 ASIN
// mỗi trang vì tải lười; không thấy dự án nào đọc data-client-recs-list.)
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import { blockHeavyResources, launchBrowser, navigate, passBotCheck, PAGE_TIMEOUT_MS, setDeliveryZip, USER_AGENT } from "./amazon-search";
import { NEW_RELEASES_SORT, newReleasesUrl } from "./new-releases";
import type { SearchHit } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CAPTCHA_FORM = "form[action*='validateCaptcha']";
const READY = "[data-client-recs-list], #gridItemRoot, #zg-right-col, #zg";

interface PageItem {
  asin: string;
  rank: number;
  title: string;
  image: string;
  priceText: string;
  rating: number | null;
  ratingCount: number | null;
}

/** Đọc trang đang mở: danh sách đủ ASIN + thứ hạng từ data-client-recs-list, chi tiết từ các ô đã vẽ. */
function readPage(page: Page): Promise<PageItem[]> {
  return page.evaluate(() => {
    const byAsin = new Map<string, PageItem>();
    for (const el of Array.from(document.querySelectorAll("[data-client-recs-list]"))) {
      try {
        const list = JSON.parse(el.getAttribute("data-client-recs-list") || "[]") as Array<{ id?: string; metadataMap?: Record<string, string> }>;
        for (const item of list) {
          const asin = String(item.id || "").trim();
          const rank = Number(item.metadataMap?.["render.zg.rank"]);
          if (/^[A-Z0-9]{10}$/.test(asin) && Number.isFinite(rank) && !byAsin.has(asin)) {
            byAsin.set(asin, { asin, rank, title: "", image: "", priceText: "", rating: null, ratingCount: null });
          }
        }
      } catch {
        // thuộc tính hỏng → dựa vào ô đã vẽ
      }
    }
    for (const card of Array.from(document.querySelectorAll("[data-asin]"))) {
      const asin = (card.getAttribute("data-asin") || "").trim();
      if (!/^[A-Z0-9]{10}$/.test(asin)) continue;
      const root = card.closest("#gridItemRoot") ?? card;
      const badge = root.querySelector(".zg-bdg-text")?.textContent || "";
      const rank = Number(badge.replace(/[^0-9]/g, "")) || byAsin.get(asin)?.rank || 0;
      if (!rank) continue;
      const img = root.querySelector("img");
      const titleEl = root.querySelector("[class*='line-clamp'], .p13n-sc-truncate-desktop-type2, .p13n-sc-truncated");
      const ratingLabel = root.querySelector("a[aria-label*='out of 5 stars']")?.getAttribute("aria-label") || "";
      const ratingMatch = ratingLabel.match(/([\d.]+) out of 5 stars(?:,\s*([\d,]+) ratings?)?/);
      byAsin.set(asin, {
        asin,
        rank,
        title: (titleEl?.textContent || img?.getAttribute("alt") || "").replace(/\s+/g, " ").trim(),
        image: img?.getAttribute("src") || "",
        priceText: (root.querySelector(".a-price .a-offscreen, [class*='p13n-sc-price']")?.textContent || "").trim(),
        rating: ratingMatch ? Number(ratingMatch[1]) : null,
        ratingCount: ratingMatch?.[2] ? Number(ratingMatch[2].replace(/,/g, "")) : null,
      });
    }
    return Array.from(byAsin.values()).sort((a, b) => a.rank - b.rank);
  });
}

/** Cuộn dần xuống cuối trang để Amazon vẽ nốt các ô tải lười (tối đa ~10 giây). */
async function scrollToLoadAll(page: Page) {
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 1600).catch(() => {});
    await sleep(700 + Math.random() * 500);
  }
  await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
}

export interface NewReleasesCrawlOptions {
  slug: string;
  nodeId: string;
  /** Số trang (50 ASIN/trang); mặc định 2 = top 100. */
  pages?: number;
  zipCode?: string;
  onProgress?: (message: string) => void;
  /** File cookie phiên Amazon dùng chung với quét ngách (NICHE_AMAZON_SESSION_FILE). */
  sessionFile?: string;
}

/** Top New Releases của một danh mục → SearchHit (position = thứ hạng, page = trang, sort = "new_releases"). */
export async function crawlNewReleases(options: NewReleasesCrawlOptions): Promise<SearchHit[]> {
  const log = options.onProgress ?? (() => {});
  const pages = options.pages ?? 2;
  const browser = await launchBrowser(true);
  const sessionFile = options.sessionFile ?? process.env.NICHE_AMAZON_SESSION_FILE?.trim() ?? "";
  try {
    const context = await browser.newContext({
      ...(sessionFile && existsSync(sessionFile) ? { storageState: sessionFile } : {}),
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
    await blockHeavyResources(page, log);
    log(`Địa chỉ giao hàng: ${await setDeliveryZip(page, options.zipCode ?? "10001", log)}`);

    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    for (let pageNo = 1; pageNo <= pages; pageNo++) {
      const url = newReleasesUrl(options.slug, options.nodeId, pageNo);
      // Amazon hay chen trang "Continue shopping": bấm tiếp xong lại về trang chủ → mở lại link (tối đa 3 lần).
      // Trang 2 trở đi lỗi mạng thì giữ kết quả các trang trước, không bỏ cả lượt.
      let ready = false;
      try {
        for (let attempt = 1; attempt <= 3 && !ready; attempt++) {
          if (attempt > 1) {
            log(`Trang ${pageNo}: chưa thấy danh sách — mở lại link (lần ${attempt})`);
            await sleep(3_000 + Math.random() * 2_000);
          }
          await navigate(page, () => page.goto(url, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), `New Releases trang ${pageNo}`, log);
          await passBotCheck(page, READY, log);
          if (await page.$(CAPTCHA_FORM)) throw new Error(`Amazon hiện captcha ở New Releases trang ${pageNo} — dừng để tránh bị chặn thêm.`);
          ready = !!(await page.$(READY));
        }
      } catch (error) {
        if (pageNo === 1 || /captcha/i.test(String(error))) throw error;
        log(`Trang ${pageNo}: lỗi (${String(error).split("\n")[0].slice(0, 120)}) — giữ kết quả các trang trước`);
        break;
      }
      if (!ready) {
        // Danh mục không có trang 2 (ít hơn 50 sản phẩm mới) hoặc Amazon đổi giao diện
        log(`Trang ${pageNo}: không thấy danh sách New Releases`);
        if (pageNo === 1) throw new Error(`Không đọc được trang New Releases ${url} (Amazon đổi giao diện hoặc danh mục không còn).`);
        break;
      }
      await scrollToLoadAll(page);
      const items = (await readPage(page)).filter((item) => !seen.has(item.asin));
      const detailed = items.filter((item) => item.title).length;
      log(`Trang ${pageNo}: ${items.length} ASIN (${detailed} có sẵn tên/ảnh trên trang)`);
      if (!items.length) break;
      for (const item of items) {
        seen.add(item.asin);
        hits.push({
          asin: item.asin,
          title: item.title,
          image: item.image,
          priceText: item.priceText,
          boughtText: "",
          sponsored: false,
          sort: NEW_RELEASES_SORT,
          page: pageNo,
          position: item.rank,
          rating: item.rating,
          ratingCount: item.ratingCount,
        });
      }
      if (pageNo < pages) await sleep(2_000 + Math.random() * 2_000);
    }
    if (sessionFile) {
      mkdirSync(path.dirname(sessionFile), { recursive: true });
      await context.storageState({ path: sessionFile }).catch(() => {});
    }
    await context.close();
    return hits;
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Mở /dp/<ASIN> có kiểm soát cho các ASIN New Releases còn thiếu cả Xray lẫn nhãn bought
 * để lấy "X+ bought in past month" (giới hạn số lượng/lượt và dừng ngay nếu gặp captcha).
 */
export async function crawlBoughtTextFromDp(
  asins: string[],
  options: { maxAsins?: number; zipCode?: string; headless?: boolean; sessionFile?: string; onProgress?: (message: string) => void } = {},
): Promise<Map<string, string>> {
  const maxAsins = options.maxAsins ?? 100;
  const targets = asins.slice(0, maxAsins);
  const found = new Map<string, string>();
  if (!targets.length) return found;

  const log = options.onProgress ?? (() => {});
  const browser = await launchBrowser(options.headless ?? true);
  const sessionFile = options.sessionFile ?? process.env.NICHE_AMAZON_SESSION_FILE?.trim() ?? "";

  try {
    const context = await browser.newContext({
      ...(sessionFile && existsSync(sessionFile) ? { storageState: sessionFile } : {}),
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
    await blockHeavyResources(page, log);
    await setDeliveryZip(page, options.zipCode ?? "10001", log);

    for (let i = 0; i < targets.length; i++) {
      const asin = targets[i];
      try {
        await navigate(
          page,
          () => page.goto(`https://www.amazon.com/dp/${asin}`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
          `Lấy nhãn bought ${asin} (${i + 1}/${targets.length})`,
          log,
        );
        await passBotCheck(page, "#productTitle", log);
        if (await page.$(CAPTCHA_FORM)) {
          log(`Lấy nhãn bought New Releases: gặp captcha ở ${asin} — dừng lấy thêm`);
          break;
        }
        const boughtText = await page.evaluate(() => {
          return (
            document.querySelector("#social-proofing-faceout-title-tk_bought")?.textContent?.replace(/\s+/g, " ").trim() ||
            Array.from(document.querySelectorAll("#centerCol span, #social-proofing-faceout-title-tk_bought span"))
              .map((el) => el.textContent?.replace(/\s+/g, " ").trim() || "")
              .find((t) => /^[\d.,]+\s*[kK]?\+?\s*bought in past/i.test(t)) ||
            ""
          );
        });
        if (boughtText) found.set(asin, boughtText);
      } catch (error) {
        log(`Lấy nhãn bought ${asin} lỗi nhẹ, bỏ qua: ${error instanceof Error ? error.message.slice(0, 80) : error}`);
      }
      if (i + 1 < targets.length) await sleep(700 + Math.random() * 600);
    }

    if (sessionFile) {
      mkdirSync(path.dirname(sessionFile), { recursive: true });
      await context.storageState({ path: sessionFile }).catch(() => {});
    }
    await context.close();
    return found;
  } finally {
    await browser.close().catch(() => {});
  }
}
