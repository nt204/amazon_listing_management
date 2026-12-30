// Crawl nhiều trang kết quả search Amazon US cho một từ khoá gốc.
//
// - Đặt địa chỉ giao hàng về zip Mỹ trước khi search: crawl từ IP Việt Nam mà không đặt thì Amazon hiện
//   "Deliver to Vietnam", kết quả lệch so với người mua Mỹ (ít trang hơn, trùng ASIN giữa các trang).
// - Amazon chỉ cho xem ~7 trang mỗi kiểu sắp xếp, nên chạy thêm các kiểu sort rồi gộp để phủ rộng hơn.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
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
  /**
   * File lưu cookie phiên Amazon để ngách sau dùng tiếp (Amazon thấy 1 khách quen thay vì ~300 khách mới/ngày cùng IP,
   * và khỏi đặt lại zip mỗi ngách). Mặc định lấy NICHE_AMAZON_SESSION_FILE; trống = phiên mới mỗi lần như cũ.
   */
  sessionFile?: string;
}

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Chờ tải trang Amazon tối đa 60 giây (40 giây hay bị quá giờ khi Amazon / mạng chậm buổi sáng). */
export const PAGE_TIMEOUT_MS = 60_000;

/**
 * Bỏ tải những thứ không cần để đọc kết quả + chụp ô search (bớt dung lượng, nhất là luồng đi qua proxy Mỹ).
 * NICHE_AMAZON_BLOCK=fonts,media,ads[,scripts] — trống = tải đủ như cũ. Đo 04/12/2026 một trang search ~7 MB:
 * script 3,1 MB, ảnh 1,9 MB (ảnh sản phẩm — giữ để chụp ô), font 1,2 MB (40 request), quảng cáo/đo lường ~0.
 * Chặn qua CDP Network.setBlockedURLs (không dùng page.route: route tắt cache HTTP của Chrome).
 */
const BLOCK_PATTERNS: Record<string, string[]> = {
  fonts: ["*.woff2*", "*.woff*", "*.ttf*", "*.otf*"],
  media: ["*.mp4*", "*.webm*", "*.m3u8*"],
  ads: ["*amazon-adsystem.com*", "*googlesyndication.com*", "*advertising.amazon.dev*", "*unagi*.amazon.com*", "*fls-na.amazon.com*", "*sponsored-ads.amazon.com*"],
  scripts: ["*.js", "*.js?*"],
};

export async function blockHeavyResources(page: Page, log: (m: string) => void = () => { }) {
  const kinds = (process.env.NICHE_AMAZON_BLOCK ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((k) => k in BLOCK_PATTERNS);
  if (!kinds.length) return;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: kinds.flatMap((k) => BLOCK_PATTERNS[k]) });
    log(`Bỏ tải: ${kinds.join(", ")}`);
  } catch (error) {
    log(`Không bật được chặn tải (${error instanceof Error ? error.message.slice(0, 80) : error}) — tải đủ như cũ`);
  }
}

/** Card mạng của máy đổi (vd cổng LAN chập) → Chrome huỷ trang đang tải; lỗi mạng chớp nhoáng (mất kết nối, reset). */
const FLAKY_NAV_RE = /ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_NETWORK_IO_SUSPENDED|ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_EMPTY_RESPONSE/;

/**
 * Mở / tải lại trang, lỗi mạng thì thử lại ĐÚNG trang đó thay vì làm hỏng cả ngách (trước 04/12/2026: 1 trang lỗi →
 * quét lại cả 6 trang sau ~10 phút; máy quét nceminipc có cổng LAN chập ~7 lần/phút → 1/3 số ngách hỏng).
 * Lỗi kiểu "mạng đổi" thử lại tới 3 lần (hỏng nhanh, thử rẻ); quá giờ 60 giây chỉ thử lại 1 lần.
 */
export async function navigate(page: Page, action: () => Promise<unknown>, what: string, log: (m: string) => void) {
  let timeouts = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      await action();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const flaky = FLAKY_NAV_RE.test(message);
      const timeout = !flaky && /Timeout \d+ms exceeded/.test(message);
      if (timeout) timeouts++;
      if ((!flaky && !timeout) || attempt >= 4 || timeouts > 1) throw error;
      log(`${what}: ${flaky ? message.match(FLAKY_NAV_RE)?.[0] : "quá giờ"} — thử lại trang này (lần ${attempt})`);
      await sleep(flaky ? 3_000 : 5_000);
    }
  }
}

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
    proxy: amazonProxy(),
  });
}

/**
 * Proxy cho Chrome đi Amazon (luồng quét thứ 2+ của máy quét, mỗi luồng 1 IP): NICHE_AMAZON_PROXY=http://user:pass@host:port.
 * Trống = đi thẳng bằng mạng của máy.
 */
export function amazonProxy(raw = process.env.NICHE_AMAZON_PROXY?.trim()) {
  if (!raw) return undefined;
  const url = new URL(raw);
  return {
    server: `${url.protocol}//${url.host}`,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

export const CAPTCHA_FORM = "form[action*='validateCaptcha']";
const BOT_CHECK_WAIT_MS = 20_000;

/**
 * Amazon hay trả trang kiểm tra bot bằng JavaScript (đoạn "bm-verify", hoặc nút "Continue shopping") thay vì trang thật:
 * Chrome chạy xong thì Amazon tự tải lại trang. Trước 03/12/2026 máy quét kết luận "bị chặn" chỉ 1–2 giây sau khi mở
 * trang rồi nghỉ 3 giờ. Giờ: có nút thì bấm, rồi chờ tới 20 giây cho phần tử của trang thật hiện ra.
 * Trả false nếu là captcha chữ thật hoặc chờ vẫn không qua.
 */
export async function passBotCheck(page: Page, readySelector: string, log: (m: string) => void = () => { }): Promise<boolean> {
  if (await page.$(readySelector)) return true;
  if (await page.$(CAPTCHA_FORM)) return false;
  const button = await page
    .$("button:has-text('Continue shopping'), input[type='submit'][value*='Continue'], a:has-text('Continue shopping')")
    .catch(() => null);
  if (button) {
    log("Amazon hỏi xác nhận (Continue shopping) — bấm tiếp");
    await button.click().catch(() => { });
  } else {
    log("Amazon đang kiểm tra trình duyệt — chờ tối đa 20 giây");
  }
  const ok = await page.waitForSelector(readySelector, { timeout: BOT_CHECK_WAIT_MS }).then(() => true).catch(() => false);
  if (ok) log("→ qua bước kiểm tra của Amazon");
  return ok;
}

/**
 * Đặt zip; lỗi thì thử lại 1 lần sau 5 giây. Phiên mới (nhất là qua proxy) hay trả "no-csrf" / "fail-200" ở lần đầu
 * rồi lần sau qua (04/12/2026: luồng proxy us1 hỏng ngách đầu tiên vì lỗi này).
 */
export async function setDeliveryZip(page: Page, zipCode: string, log: (m: string) => void = () => { }): Promise<string> {
  try {
    return await setDeliveryZipOnce(page, zipCode, log);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("Không đặt được zip")) throw error;
    log(`${error.message} — thử lại sau 5 giây`);
    await sleep(5_000);
    return setDeliveryZipOnce(page, zipCode, log);
  }
}

/** Đổi địa chỉ giao hàng qua đúng endpoint mà popup "Deliver to" của Amazon gọi. */
async function setDeliveryZipOnce(page: Page, zipCode: string, log: (m: string) => void): Promise<string> {
  await navigate(
    page,
    () => page.goto("https://www.amazon.com/s?k=ornament", { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
    "Mở Amazon",
    log,
  );
  await passBotCheck(page, "#nav-global-location-data-modal-action", log);
  // Phiên dùng lại đã đặt zip từ ngách trước → khỏi gọi lại (bớt 2–3 request mỗi ngách)
  const current = (await page.$eval("#glow-ingress-line2", (el) => el.textContent?.trim() ?? "").catch(() => "")) || "";
  if (current.includes(zipCode)) return current;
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

  // Cùng giới hạn 60 giây như mở trang (mặc định 30 giây hay quá giờ qua proxy)
  await navigate(page, () => page.reload({ waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), "Tải lại sau khi đặt zip", log);
  return (await page.$eval("#glow-ingress-line2", (el) => el.textContent?.trim() ?? "").catch(() => "")) || zipCode;
}

/**
 * Tên sản phẩm của một ô search. Mug Merch on Demand có khi tiêu đề ô chỉ còn "Ceramic Mug, White, 11oz", phần design
 * ("Darts I Just Don't Wanna Go To Work …") chỉ có ở mô tả ảnh → AI tưởng cốc trơn, bỏ sót hàng POD (đo 30/12/2026).
 * Tiêu đề từ 7 chữ trở lên thì giữ nguyên: mô tả ảnh thường chỉ thêm tên hãng.
 */
export function searchCardTitle(heading: string, imageAlt: string): string {
  const title = heading.replace(/\s+/g, " ").trim();
  const alt = imageAlt.replace(/\s+/g, " ").trim().replace(/^Sponsored Ad\s*[-–]\s*/i, "").replace(/\s*(?:\.{3}|…)$/, "");
  return title.split(" ").length <= 6 && alt.length > title.length ? alt : title;
}

const withFullTitle = <T extends { title: string; alt: string }>({ alt, ...hit }: T) => ({ ...hit, title: searchCardTitle(hit.title, alt) });

async function extractHits(page: Page): Promise<Omit<SearchHit, "sort" | "page">[]> {
  const cards = await page.$$eval("div[data-component-type='s-search-result'][data-asin]", (elements) =>
    elements
      .map((el, index) => {
        const asin = (el.getAttribute("data-asin") || "").trim();
        if (asin.length !== 10) return null;
        // Có ô ghi tên hãng trong một h2 riêng phía trên, tiêu đề thật là h2 cuối (đo 25/12/2026)
        const title = (Array.from(el.querySelectorAll("h2")).at(-1)?.textContent || "").replace(/\s+/g, " ").trim();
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
        // aria-label của ô: "4.0 out of 5 stars, rating details" và "1,234 ratings" (đo 08/12/2026)
        let rating: number | null = null;
        let ratingCount: number | null = null;
        for (const labelled of Array.from(el.querySelectorAll("[aria-label]"))) {
          const label = labelled.getAttribute("aria-label") || "";
          const stars = label.match(/^([\d.]+) out of 5 stars/);
          if (stars && rating == null) rating = Number(stars[1]);
          const count = label.match(/^([\d.,]+)\s*([kK])?\s+ratings?$/);
          if (count && ratingCount == null) ratingCount = Math.round(Number(count[1].replace(/,/g, "")) * (count[2] ? 1000 : 1));
        }
        const alt = el.querySelector("img.s-image")?.getAttribute("alt") || "";
        return { asin, title, alt, priceText, image, boughtText, sponsored, position: index + 1, rating, ratingCount };
      })
      .filter((hit): hit is NonNullable<typeof hit> => hit !== null),
  );
  return cards.map(withFullTitle);
}

/** Chờ ô kết quả search hiện ra (tối đa 10 giây) rồi đọc; trang thật sự hết kết quả thì trả mảng rỗng. */
export async function waitForHits(page: Page) {
  await page.waitForSelector("div[data-component-type='s-search-result'][data-asin]", { timeout: 10_000 }).catch(() => null);
  return extractHits(page);
}

/** Chụp ô kết quả (ảnh, tên, sao, "bought in past month", giá) của các ASIN chưa chụp trên trang hiện tại. */
export async function captureCards(page: Page, asins: string[], captured: Set<string>, onCard: (asin: string, jpeg: Buffer) => void) {
  const todo = asins.filter((asin) => !captured.has(asin));
  todo.forEach((asin) => captured.add(asin));
  if (todo.length === 0) return;
  // Không cuộn qua từng ô (Amazon coi cuộn + chụp dồn dập là bot → chuyển trang sau sang /checkpoint): lấy toạ độ
  // các ô trên cả trang rồi chụp + cắt, không phát sinh thao tác cuộn.
  const boxes = await page.$$eval(
    "div[data-component-type='s-search-result'][data-asin]",
    (els, wanted) =>
      els
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            asin: el.getAttribute("data-asin") || "",
            x: Math.max(0, r.left + window.scrollX),
            y: Math.max(0, r.top + window.scrollY),
            width: r.width,
            height: r.height,
          };
        })
        .filter((b) => wanted.includes(b.asin) && b.width > 20 && b.height > 20),
    todo,
  );
  if (boxes.length === 0) return;
  // Chụp cả trang 1 lần rồi cắt từng ô bằng canvas trong một tab trống (không gửi gì tới Amazon) — nhanh hơn chụp
  // từng vùng (~1 giây/ô) và máy quét không cần thư viện xử lý ảnh.
  let full: Buffer;
  try {
    full = await page.screenshot({ type: "jpeg", quality: 85, fullPage: true, timeout: 30_000 });
  } catch {
    return; // chụp lỗi — bỏ qua ảnh trang này, không ảnh hưởng dữ liệu
  }
  const tool = await page.context().newPage();
  try {
    const crops = await tool.evaluate(
      async ({ b64, cards }) => {
        const img = new Image();
        img.src = `data:image/jpeg;base64,${b64}`;
        await img.decode();
        const out: Array<[string, string]> = [];
        const done = new Set<string>();
        for (const c of cards) {
          if (done.has(c.asin)) continue;
          done.add(c.asin);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(c.width);
          canvas.height = Math.round(c.height);
          canvas.getContext("2d")?.drawImage(img, c.x, c.y, c.width, c.height, 0, 0, canvas.width, canvas.height);
          out.push([c.asin, canvas.toDataURL("image/jpeg", 0.8).split(",")[1]]);
        }
        return out;
      },
      { b64: full.toString("base64"), cards: boxes },
    );
    for (const [asin, data] of crops) onCard(asin, Buffer.from(data, "base64"));
  } catch {
    // cắt lỗi — bỏ qua ảnh trang này
  } finally {
    await tool.close().catch(() => { });
  }
}

/**
 * Crawl `maxPages` trang cho mỗi kiểu sắp xếp. Trả về mọi lần thấy ASIN (cùng ASIN có thể xuất hiện ở nhiều
 * sort/trang) — bên gọi gộp theo ASIN.
 */
/**
 * Search keyword chính rồi từng keyword trùng nghĩa đã gộp vào nó, MỖI keyword đủ số trang như keyword chính (gộp để
 * hiện một dòng, không được quét thiếu so với khi còn tách riêng), gộp chung một danh sách. Hit của keyword phụ ghi query.
 */
export async function crawlAmazonSearchWithVariants(
  query: string,
  variants: string[] | undefined,
  options: AmazonSearchOptions = {},
): Promise<SearchHit[]> {
  const hits = await crawlAmazonSearch(query, options);
  // Nghỉ giữa các lần search (Amazon chặn IP search liên tục; giữa 2 ngách máy quét vẫn nghỉ ~4,5 phút)
  const gapMs = Number(process.env.NICHE_VARIANT_GAP_MS) || 90_000;
  for (const variant of variants ?? []) {
    if (!variant.trim() || variant.trim().toLowerCase() === query.trim().toLowerCase()) continue;
    options.onProgress?.(`Nghỉ ${Math.round(gapMs / 1000)} giây rồi search thêm keyword trùng nghĩa: "${variant}"`);
    await new Promise((resolve) => setTimeout(resolve, gapMs));
    const more = await crawlAmazonSearch(variant, options);
    hits.push(...more.map((h) => ({ ...h, query: variant })));
  }
  return hits;
}

export async function crawlAmazonSearch(query: string, options: AmazonSearchOptions = {}): Promise<SearchHit[]> {
  const maxPages = options.maxPages ?? 10;
  const sorts = options.sorts?.length ? options.sorts : (["relevance"] as SearchSort[]);
  const log = options.onProgress ?? (() => { });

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
    const location = await setDeliveryZip(page, options.zipCode ?? "10001", log);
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

        await navigate(
          page,
          () => page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
          `[${sort}] trang ${pageNo}`,
          log,
        );
        await passBotCheck(page, "div[data-component-type='s-search-result'][data-asin], .s-no-results-filler, #search", log);
        if (await page.$(CAPTCHA_FORM)) {
          throw new Error(`Amazon hiện captcha ở ${sort} trang ${pageNo} — dừng để tránh bị chặn thêm.`);
        }
        // Sau khi cuộn chụp ô ở trang trước, Amazon tải trước trang sau bằng JS → lúc DOM vừa sẵn sàng kết quả có thể
        // chưa hiện (đọc ra 0 rồi tưởng hết trang). Chờ kết quả hiện; vẫn trống thì tải lại trang 1 lần.
        let pageHits = await waitForHits(page);
        if (pageHits.length === 0) {
          await navigate(page, () => page.reload({ waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), `[${sort}] trang ${pageNo} (tải lại)`, log);
          pageHits = await waitForHits(page);
        }
        log(`[${sort}] trang ${pageNo}: ${pageHits.length} sản phẩm`);
        if (pageHits.length === 0) break; // hết trang
        hits.push(...pageHits.map((hit) => ({ ...hit, sort, page: pageNo })));
        if (options.onCard) await captureCards(page, pageHits.map((h) => h.asin), captured, options.onCard);
        await sleep(2000 + Math.random() * 2000);
      }
    }
    if (sessionFile) {
      mkdirSync(path.dirname(sessionFile), { recursive: true });
      await context.storageState({ path: sessionFile }).catch(() => { });
    }
    await context.close();
    return hits;
  } catch (error) {
    // Bị chặn / captcha thì bỏ phiên này, lần sau bắt đầu phiên mới
    if (sessionFile && /captcha|chặn|địa chỉ giao hàng/i.test(error instanceof Error ? error.message : String(error))) {
      rmSync(sessionFile, { force: true });
    }
    throw error;
  } finally {
    await browser.close().catch(() => { });
  }
}

/**
 * Bản nhanh cho FL Asin: đặt zip 1 lần rồi fetch HTML trang search của mọi keyword song song ngay trong phiên trình duyệt
 * (cookie zip đi kèm), đọc ô kết quả bằng DOMParser — không vẽ trang, không chụp ảnh.
 */
export async function fetchAmazonSearchFast(
  queries: string[],
  options: { pages?: number; zipCode?: string; concurrency?: number; onProgress?: (m: string) => void; onPage?: (query: string, hits: SearchHit[]) => void } = {},
): Promise<void> {
  const log = options.onProgress ?? (() => { });
  const browser = await launchBrowser(true);
  try {
    const context = await browser.newContext({ userAgent: USER_AGENT, locale: "en-US", extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });
    await context.addCookies([
      { name: "i18n-prefs", value: "USD", domain: ".amazon.com", path: "/" },
      { name: "lc-main", value: "en_US", domain: ".amazon.com", path: "/" },
    ]);
    await context.route(/\.(jpe?g|png|gif|webp|svg|woff2?|ttf|mp4|webm)(\?|$)/i, (route) => route.abort());
    const page = await context.newPage();
    log(`Địa chỉ giao hàng: ${await setDeliveryZip(page, options.zipCode ?? "10001", log)}`);

    const tasks = queries.flatMap((query) => Array.from({ length: options.pages ?? 1 }, (_, i) => ({ query, pageNo: i + 1 })));
    let next = 0;
    let blocked = "";
    const worker = async () => {
      while (next < tasks.length && !blocked) {
        const { query, pageNo } = tasks[next++];
        const url = `/s?k=${encodeURIComponent(query)}${pageNo > 1 ? `&page=${pageNo}` : ""}`;
        let result: { captcha: boolean; hits: Array<Omit<SearchHit, "sort" | "page"> & { alt: string }> } | null = null;
        for (let attempt = 0; attempt < 2 && !result?.hits.length; attempt++) {
          result = await page.evaluate(async (u) => {
            const html = await (await fetch(u, { credentials: "include" })).text();
            const doc = new DOMParser().parseFromString(html, "text/html");
            const captcha = Boolean(doc.querySelector("form[action*='validateCaptcha']"));
            const hits = Array.from(doc.querySelectorAll("div[data-component-type='s-search-result'][data-asin]"))
              .map((el, index) => {
                const asin = (el.getAttribute("data-asin") || "").trim();
                if (asin.length !== 10) return null;
                return {
                  asin,
                  title: (Array.from(el.querySelectorAll("h2")).at(-1)?.textContent || "").replace(/\s+/g, " ").trim(),
                  alt: el.querySelector("img.s-image")?.getAttribute("alt") || "",
                  priceText: (el.querySelector(".a-price .a-offscreen")?.textContent || "").trim(),
                  image: el.querySelector("img.s-image")?.getAttribute("src") || "",
                  boughtText: Array.from(el.querySelectorAll("span")).map((s) => (s.textContent || "").replace(/\s+/g, " ").trim()).find((t) => /^[\d.,]+\s*[kK]?\+? bought in past/i.test(t)) || "",
                  sponsored: el.classList.contains("AdHolder") || Boolean(el.querySelector(".puis-sponsored-label-text")) || /^\s*Sponsored\b/.test(el.textContent || ""),
                  position: index + 1,
                };
              })
              .filter((h): h is NonNullable<typeof h> => h !== null);
            return { captcha, hits };
          }, url).catch(() => null);
          if (result?.captcha) { blocked = `Amazon hiện captcha ở "${query}"`; return; }
        }
        const hits = (result?.hits ?? []).map((h) => ({ ...withFullTitle(h), sort: "relevance", page: pageNo }));
        options.onPage?.(query, hits);
      }
    };
    await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 4, tasks.length) }, worker));
    if (blocked) throw new Error(blocked);
  } finally {
    await browser.close().catch(() => { });
  }
}
