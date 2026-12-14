// Crawl sản phẩm của một Storefront trên Amazon US:
// - Seller Storefront: /s?me=<SELLER_ID>, /sp?seller=<SELLER_ID>, hoặc mã Seller ID (A...)
// - Brand Store: /stores/.../page/<UUID> (chuẩn hoá URL chính, đọc tên store + giải mã sellerId từ ASIN trong store,
//   rồi crawl /s?me=<SELLER_ID>; nếu không có 1 seller duy nhất thì crawl trực tiếp các tab trong Brand Store).
//
// Hỗ trợ 2 chế độ:
// - quick: lấy top bán chạy (bestseller) + mới nhất (newest), tối đa ~7 trang mỗi sort (~300–600 ASIN).
// - full: nếu store <= 336 ASIN thì lật hết 1 sort; nếu lớn hơn thì chia nhánh theo Category (rh=n:...)
//   và khoảng giá (p_36:...) để vượt giới hạn 7 trang của Amazon (giới hạn an toàn maxAsins).
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  blockHeavyResources,
  CAPTCHA_FORM,
  captureCards,
  launchBrowser,
  navigate,
  PAGE_TIMEOUT_MS,
  passBotCheck,
  SEARCH_SORTS,
  setDeliveryZip,
  USER_AGENT,
  waitForHits,
  type SearchSort,
} from "./amazon-search";
import type { SearchHit } from "./types";

export type StoreScanMode = "quick" | "full";

export interface ParsedStoreInput {
  /** Mã định danh trong DB: Seller ID (`A...`) hoặc `STORE:<UUID>` cho Brand Store. */
  sellerId: string;
  /** URL trang chính đã chuẩn hoá (bỏ visitId, ref_, ingress...). */
  storeUrl: string;
  kind: "seller" | "brand_store";
  hintAsin?: string;
}

const SELLER_ID_RE = /^A[A-Z0-9]{9,19}$/;
const STORE_UUID_RE = /\/stores\/(?:[^/?#]+\/)?page\/([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})/i;
const ASIN_RE = /^[A-Z0-9]{10}$/;

/**
 * Chuẩn hoá đầu vào của user thành định danh + URL trang chính:
 * - Mã Seller ID trực tiếp (vd: A1B2C3D4E5F6G7) → https://www.amazon.com/s?me=...
 * - Link /s?me=<SELLER_ID> hoặc /sp?seller=<SELLER_ID> → https://www.amazon.com/s?me=...
 * - Link Brand Store /stores/.../page/<UUID>?visitId=... → https://www.amazon.com/stores/page/<UUID>
 */
export function parseStoreInput(raw: string): ParsedStoreInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (SELLER_ID_RE.test(upper)) {
    return { sellerId: upper, storeUrl: `https://www.amazon.com/s?me=${upper}`, kind: "seller" };
  }
  const storeCode = upper.match(/^STORE:([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})$/);
  if (storeCode) {
    return { sellerId: upper, storeUrl: `https://www.amazon.com/stores/page/${storeCode[1]}`, kind: "brand_store" };
  }
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProto);
    if (!/amazon\./i.test(url.hostname)) return null;

    const storeMatch = url.pathname.match(STORE_UUID_RE);
    if (storeMatch) {
      const uuid = storeMatch[1].toUpperCase();
      const lpAsin = (url.searchParams.get("lp_context_asin") || "").trim().toUpperCase();
      return {
        sellerId: `STORE:${uuid}`,
        storeUrl: `https://www.amazon.com/stores/page/${uuid}`,
        kind: "brand_store",
        ...(ASIN_RE.test(lpAsin) ? { hintAsin: lpAsin } : {}),
      };
    }

    const candidate = (url.searchParams.get("me") || url.searchParams.get("seller") || "").trim().toUpperCase();
    if (SELLER_ID_RE.test(candidate)) {
      return { sellerId: candidate, storeUrl: `https://www.amazon.com/s?me=${candidate}`, kind: "seller" };
    }
  } catch {
    const m = trimmed.match(/(?:[?&]|^)(?:me|seller)=([A-Za-z0-9]{10,20})/i);
    if (m && SELLER_ID_RE.test(m[1].toUpperCase())) {
      const sellerId = m[1].toUpperCase();
      return { sellerId, storeUrl: `https://www.amazon.com/s?me=${sellerId}`, kind: "seller" };
    }
  }
  return null;
}

export interface CrawlAmazonStoreOptions {
  mode?: StoreScanMode;
  maxPages?: number;
  maxAsins?: number;
  hintAsin?: string;
  zipCode?: string;
  headless?: boolean;
  sessionFile?: string;
  onProgress?: (message: string) => void;
  onCard?: (asin: string, jpeg: Buffer) => void;
}

export interface CrawlAmazonStoreResult {
  sellerId: string;
  resolvedSellerId?: string;
  storeName: string | null;
  totalResults: number | null;
  hits: SearchHit[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const PRICE_BUCKETS = ["p_36:0-1500", "p_36:1500-2500", "p_36:2500-4000", "p_36:4000-"];

async function readStoreMeta(page: Page): Promise<{ totalResults: number | null; storeName: string | null }> {
  return page.evaluate(() => {
    const barText = (document.querySelector("span[data-component-type='s-result-info-bar'], .sg-col-inner h1")?.textContent || "").replace(/\s+/g, " ");
    let totalResults: number | null = null;
    const ofMatch = barText.match(/of\s+(?:over\s+)?([\d,]+)\s+results?/i);
    if (ofMatch) {
      totalResults = Number(ofMatch[1].replace(/,/g, "")) || null;
    } else {
      const singleMatch = barText.match(/^([\d,]+)\s+results?\b/i);
      if (singleMatch) totalResults = Number(singleMatch[1].replace(/,/g, "")) || null;
    }
    const header =
      document.querySelector("#s-refinements .a-text-bold, .s-breadcrumb-header-text")?.textContent?.replace(/\s+/g, " ").trim() || "";
    const title = document.title.replace(/^Amazon\.com\s*:\s*/i, "").trim();
    const storeName = (header && header.length < 80 ? header : "") || (title && !/^Amazon\.com$/i.test(title) ? title : "") || null;
    return { totalResults, storeName };
  });
}

async function readDepartmentNodes(page: Page): Promise<Array<{ nodeId: string; label: string }>> {
  return page.evaluate(() => {
    const seen = new Set<string>();
    const out: Array<{ nodeId: string; label: string }> = [];
    const links = document.querySelectorAll("#departments a[href*='rh='], #s-refinements a[href*='n%3A'], #s-refinements a[href*='n:']");
    for (const a of links) {
      const href = a.getAttribute("href") || "";
      const m = href.match(/n(?:%3A|:)(\d+)/i);
      if (!m) continue;
      const nodeId = m[1];
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);
      const label = (a.textContent || "").replace(/\s+/g, " ").trim();
      if (label) out.push({ nodeId, label });
    }
    return out;
  });
}

async function resolveSellerFromAsin(page: Page, asin: string, log: (m: string) => void): Promise<string | null> {
  await navigate(
    page,
    () => page.goto(`https://www.amazon.com/dp/${asin}`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
    `Mở sản phẩm ${asin} để lấy Seller ID`,
    log,
  );
  await passBotCheck(page, "#productTitle", log);
  return page.evaluate(() => {
    const a = document.querySelector("#sellerProfileTriggerId, a[href*='seller=']");
    const href = a?.getAttribute("href") || "";
    const m = href.match(/seller=([A-Z0-9]+)/i);
    return m ? m[1].toUpperCase() : null;
  });
}

async function extractBrandStoreHits(page: Page, sortLabel: string): Promise<SearchHit[]> {
  const raw = await page.evaluate(() => {
    const seen = new Set<string>();
    const cards: Array<{ asin: string; title: string; priceText: string; boughtText: string; image: string; position: number }> = [];
    document.querySelectorAll("a[href*='/dp/']").forEach((a) => {
      const m = (a.getAttribute("href") || "").match(/\/dp\/([A-Z0-9]{10})/);
      if (!m || seen.has(m[1])) return;
      seen.add(m[1]);
      const box = a.closest("[data-testid], li, div[class*='ProductGrid'], div[class*='product']") || a.parentElement;
      const image = box?.querySelector("img")?.getAttribute("src") || "";
      const title = (box?.querySelector("[data-testid*='title'], [class*='title'], h2, h3")?.textContent || a.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      const priceText = (box?.querySelector(".a-price .a-offscreen, [class*='price']")?.textContent || "").trim();
      const boughtText =
        Array.from(box?.querySelectorAll("span, div") ?? [])
          .map((el) => el.textContent?.replace(/\s+/g, " ").trim() || "")
          .find((t) => /^[\d.,]+\s*[kK]?\+?\s*bought in past/i.test(t)) || "";
      cards.push({ asin: m[1], title, priceText, boughtText, image, position: cards.length + 1 });
    });
    return cards;
  });
  return raw.map((c) => ({ ...c, sponsored: false, sort: sortLabel, page: 1 }));
}

export async function crawlAmazonStore(storeKey: string, options: CrawlAmazonStoreOptions = {}): Promise<CrawlAmazonStoreResult> {
  const mode = options.mode ?? "quick";
  const maxPages = Math.min(options.maxPages ?? 7, 7);
  const maxAsins = options.maxAsins ?? 2000;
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
    const location = await setDeliveryZip(page, options.zipCode ?? "10001", log);
    log(`Địa chỉ giao hàng: ${location}`);

    const hits: SearchHit[] = [];
    const uniqueAsins = new Set<string>();
    const captured = new Set<string>();
    let storeName: string | null = null;
    let totalResults: number | null = null;
    let targetSellerId = storeKey;
    let brandStoreUuid: string | null = null;

    if (storeKey.startsWith("STORE:")) {
      brandStoreUuid = storeKey.slice("STORE:".length);
      const mainUrl = `https://www.amazon.com/stores/page/${brandStoreUuid}`;
      log(`Chuẩn hoá trang chính Brand Store: ${mainUrl}`);
      await navigate(page, () => page.goto(mainUrl, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), "Mở Brand Store", log);
      await passBotCheck(page, "a[href*='/dp/'], [data-asin]", log);
      await page.waitForTimeout(1500);

      const brandInfo = await page.evaluate(() => {
        const title = document.title.replace(/^Amazon\.com\s*:\s*/i, "").trim();
        const navUrls: Array<{ label: string; url: string }> = [];
        const seenPath = new Set<string>();
        document.querySelectorAll("nav a[href*='/stores/'], [data-testid*='nav'] a[href*='/stores/']").forEach((a) => {
          const href = a.getAttribute("href") || "";
          const m = href.match(/\/stores\/(?:[^/?#]+\/)?page\/([0-9A-F-]{36})/i);
          if (!m) return;
          const uuid = m[1].toUpperCase();
          if (seenPath.has(uuid)) return;
          seenPath.add(uuid);
          const label = (a.textContent || "").replace(/\s+/g, " ").trim() || uuid;
          navUrls.push({ label, url: `https://www.amazon.com/stores/page/${uuid}` });
        });
        let firstAsin: string | null = null;
        for (const a of document.querySelectorAll("a[href*='/dp/']")) {
          const m = (a.getAttribute("href") || "").match(/\/dp\/([A-Z0-9]{10})/);
          if (m) {
            firstAsin = m[1];
            break;
          }
        }
        return { title: title && !/^Amazon\.com$/i.test(title) ? title : null, navUrls, firstAsin };
      });
      storeName = brandInfo.title;
      // Luôn thu thập sản phẩm trên trang chủ Brand Store & các tab (Brand Store hay trưng riêng từng variation
      // mà trang search /s?me=... gộp mất), sau đó nếu giải mã được Seller ID thì quét thêm /s?me=... rồi gộp trùng.
      const homeHits = await extractBrandStoreHits(page, "store_home");
      for (const h of homeHits) uniqueAsins.add(h.asin);
      hits.push(...homeHits);
      if (options.onCard && homeHits.length) {
        await captureCards(page, homeHits.map((h) => h.asin), captured, options.onCard);
      }

      const tabLimit = mode === "quick" ? 4 : brandInfo.navUrls.length;
      for (const tab of brandInfo.navUrls.slice(0, tabLimit)) {
        if (uniqueAsins.size >= maxAsins) break;
        await navigate(page, () => page.goto(tab.url, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), `Tab ${tab.label}`, log);
        await passBotCheck(page, "a[href*='/dp/'], [data-asin]", log);
        await page.waitForTimeout(1200);
        const tabHits = await extractBrandStoreHits(page, tab.label);
        for (const h of tabHits) uniqueAsins.add(h.asin);
        hits.push(...tabHits);
        if (options.onCard && tabHits.length) {
          await captureCards(page, tabHits.map((h) => h.asin), captured, options.onCard);
        }
        log(`[${tab.label}]: ${tabHits.length} sản phẩm (tổng ${uniqueAsins.size} ASIN)`);
        await sleep(1200 + Math.random() * 1200);
      }

      const sampleAsin = options.hintAsin || brandInfo.firstAsin || homeHits[0]?.asin;
      let resolvedSeller: string | null = null;
      if (sampleAsin) {
        resolvedSeller = await resolveSellerFromAsin(page, sampleAsin, log).catch(() => null);
      }
      if (resolvedSeller) {
        log(`Giải mã từ Brand Store "${storeName ?? brandStoreUuid}" → Seller ID ${resolvedSeller}`);
        targetSellerId = resolvedSeller;
      } else {
        if (sessionFile) {
          mkdirSync(path.dirname(sessionFile), { recursive: true });
          await context.storageState({ path: sessionFile }).catch(() => {});
        }
        await context.close();
        return { sellerId: storeKey, storeName, totalResults: uniqueAsins.size, hits };
      }
    }

    const loadSlice = async (
      sort: SearchSort,
      rh: string | null,
      sliceLabel: string,
      pagesLimit: number,
    ): Promise<{ firstPageTotal: number | null; firstPageDepts: Array<{ nodeId: string; label: string }> }> => {
      let firstPageTotal: number | null = null;
      let firstPageDepts: Array<{ nodeId: string; label: string }> = [];

      for (let pageNo = 1; pageNo <= pagesLimit; pageNo++) {
        if (uniqueAsins.size >= maxAsins) break;
        const url = new URL("https://www.amazon.com/s");
        url.searchParams.set("me", targetSellerId);
        if (SEARCH_SORTS[sort]) url.searchParams.set("s", SEARCH_SORTS[sort]);
        if (rh) url.searchParams.set("rh", rh);
        if (pageNo > 1) url.searchParams.set("page", String(pageNo));

        await navigate(
          page,
          () => page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
          `[${sliceLabel}] trang ${pageNo}`,
          log,
        );
        await passBotCheck(page, "div[data-component-type='s-search-result'][data-asin], .s-no-results-filler, #search", log);
        if (await page.$(CAPTCHA_FORM)) {
          throw new Error(`Amazon hiện captcha ở store ${targetSellerId} (${sliceLabel} trang ${pageNo}) — dừng để tránh bị chặn thêm.`);
        }

        let pageHits = await waitForHits(page);
        if (pageHits.length === 0) {
          await navigate(page, () => page.reload({ waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }), `[${sliceLabel}] trang ${pageNo} (tải lại)`, log);
          pageHits = await waitForHits(page);
        }

        if (pageNo === 1) {
          const meta = await readStoreMeta(page);
          firstPageTotal = meta.totalResults;
          if (!storeName && meta.storeName) storeName = meta.storeName;
          if (totalResults == null && meta.totalResults != null) totalResults = meta.totalResults;
          if (mode === "full" && !rh) firstPageDepts = await readDepartmentNodes(page);
        }

        log(`[${sliceLabel}] trang ${pageNo}: ${pageHits.length} sản phẩm`);
        if (pageHits.length === 0) break;

        for (const h of pageHits) uniqueAsins.add(h.asin);
        hits.push(...pageHits.map((hit) => ({ ...hit, sort, page: pageNo })));
        if (options.onCard) await captureCards(page, pageHits.map((h) => h.asin), captured, options.onCard);

        if (pageHits.length < 40) break;
        await sleep(1800 + Math.random() * 1800);
      }

      return { firstPageTotal, firstPageDepts };
    };

    if (mode === "quick") {
      const { firstPageTotal } = await loadSlice("bestseller", null, "bestseller", maxPages);
      if (firstPageTotal == null || firstPageTotal > uniqueAsins.size) {
        await loadSlice("newest", null, "newest", maxPages);
      }
    } else {
      const { firstPageTotal, firstPageDepts } = await loadSlice("bestseller", null, "bestseller", maxPages);
      if (firstPageTotal != null && firstPageTotal > 336 && uniqueAsins.size < maxAsins) {
        if (firstPageDepts.length > 0) {
          log(`Store có ~${firstPageTotal} sản phẩm — chia nhỏ theo ${firstPageDepts.length} danh mục`);
          for (const dept of firstPageDepts) {
            if (uniqueAsins.size >= maxAsins) break;
            const deptRh = `n:${dept.nodeId}`;
            const { firstPageTotal: deptTotal } = await loadSlice("bestseller", deptRh, dept.label, maxPages);
            if (deptTotal != null && deptTotal > 336 && uniqueAsins.size < maxAsins) {
              for (const bucket of PRICE_BUCKETS) {
                if (uniqueAsins.size >= maxAsins) break;
                await loadSlice("bestseller", `${deptRh},${bucket}`, `${dept.label} (${bucket})`, maxPages);
              }
            }
          }
        } else {
          for (const bucket of PRICE_BUCKETS) {
            if (uniqueAsins.size >= maxAsins) break;
            await loadSlice("bestseller", bucket, bucket, maxPages);
          }
          if (uniqueAsins.size < maxAsins) await loadSlice("newest", null, "newest", maxPages);
        }
      }
    }

    if (sessionFile) {
      mkdirSync(path.dirname(sessionFile), { recursive: true });
      await context.storageState({ path: sessionFile }).catch(() => {});
    }
    await context.close();
    return {
      sellerId: storeKey,
      ...(brandStoreUuid ? { resolvedSellerId: targetSellerId } : {}),
      storeName,
      totalResults,
      hits,
    };
  } catch (error) {
    if (sessionFile && /captcha|chặn|địa chỉ giao hàng/i.test(error instanceof Error ? error.message : String(error))) {
      rmSync(sessionFile, { force: true });
    }
    throw error;
  } finally {
    await browser.close().catch(() => {});
  }
}

export interface VariationParentSeed {
  asin: string;
  parentAsin: string | null;
  hit: SearchHit;
}

/**
 * Mở trang /dp/<ASIN> cho các nhóm có nhiều biến thể để lấy toàn bộ child ASIN anh em
 * (vì trang search /s?me=... bị Amazon gộp chung 1 đại diện cho mỗi parent).
 */
export async function crawlVariationsFromDp(
  parents: VariationParentSeed[],
  options: {
    maxParents?: number;
    zipCode?: string;
    headless?: boolean;
    sessionFile?: string;
    onProgress?: (message: string) => void;
  } = {},
): Promise<SearchHit[]> {
  const maxParents = options.maxParents ?? 50;
  const targets = parents.slice(0, maxParents);
  if (!targets.length) return [];

  const log = options.onProgress ?? (() => {});
  const browser = await launchBrowser(options.headless ?? true);
  const sessionFile = options.sessionFile ?? process.env.NICHE_AMAZON_SESSION_FILE?.trim() ?? "";
  const extraHits: SearchHit[] = [];
  const seen = new Set<string>(targets.map((t) => t.asin));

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
      const seed = targets[i];
      try {
        await navigate(
          page,
          () => page.goto(`https://www.amazon.com/dp/${seed.asin}`, { waitUntil: "domcontentloaded", timeout: PAGE_TIMEOUT_MS }),
          `Bung biến thể ${seed.asin} (${i + 1}/${targets.length})`,
          log,
        );
        await passBotCheck(page, "#productTitle, #twister", log);
        if (await page.$(CAPTCHA_FORM)) {
          log(`Bung biến thể: gặp captcha ở ${seed.asin} — dừng bung thêm`);
          break;
        }

        const extracted = await page.evaluate(() => {
          const children: Record<string, string> = {};
          const asinRe = /^[A-Z0-9]{10}$/;

          const extractJsonObjectAfterKey = (text: string, key: string): Record<string, unknown> | null => {
            const idx = text.indexOf(`"${key}"`);
            if (idx < 0) return null;
            const colon = text.indexOf(":", idx + key.length + 2);
            if (colon < 0) return null;
            const start = text.indexOf("{", colon);
            if (start < 0) return null;
            let depth = 0;
            let inStr = false;
            let escaped = false;
            for (let i = start; i < text.length; i++) {
              const ch = text[i];
              if (inStr) {
                if (escaped) escaped = false;
                else if (ch === "\\") escaped = true;
                else if (ch === '"') inStr = false;
                continue;
              }
              if (ch === '"') {
                inStr = true;
                continue;
              }
              if (ch === "{") depth++;
              else if (ch === "}") {
                depth--;
                if (depth === 0) {
                  try {
                    return JSON.parse(text.slice(start, i + 1)) as Record<string, unknown>;
                  } catch {
                    return null;
                  }
                }
              }
            }
            return null;
          };

          // 1) Đọc JSON twister nhúng trong thẻ <script> (chứa đủ toàn bộ child ASIN + nhãn biến thể)
          for (const script of document.querySelectorAll("script")) {
            const text = script.textContent || "";
            if (!text.includes("dimensionValuesDisplayData") && !text.includes("asinVariationValues")) continue;
            const dimObj = extractJsonObjectAfterKey(text, "dimensionValuesDisplayData");
            if (dimObj) {
              for (const [k, v] of Object.entries(dimObj)) {
                if (!asinRe.test(k)) continue;
                const label = Array.isArray(v) ? v.map((x) => String(x)).join(" / ") : "";
                children[k] = label;
              }
            }
            const varObj = extractJsonObjectAfterKey(text, "asinVariationValues");
            if (varObj) {
              for (const k of Object.keys(varObj)) {
                if (asinRe.test(k) && !(k in children)) children[k] = "";
              }
            }
          }

          // 2) Fallback DOM swatches nếu script bị rút gọn
          for (const el of document.querySelectorAll("[data-defaultasin], #twister li[data-asin], li[data-csa-c-item-id]")) {
            const candidate = (
              el.getAttribute("data-defaultasin") ||
              el.getAttribute("data-asin") ||
              el.getAttribute("data-csa-c-item-id") ||
              ""
            )
              .trim()
              .toUpperCase();
            if (asinRe.test(candidate) && !(candidate in children)) {
              const alt = el.querySelector("img")?.getAttribute("alt")?.trim() || el.textContent?.replace(/\s+/g, " ").trim() || "";
              children[candidate] = alt.slice(0, 60);
            }
          }

          const title = document.querySelector("#productTitle")?.textContent?.replace(/\s+/g, " ").trim() || "";
          const image = document.querySelector("#landingImage, #imgBlkFront")?.getAttribute("src") || "";
          const priceText = document.querySelector(".a-price .a-offscreen")?.textContent?.trim() || "";
          const boughtText =
            document.querySelector("#social-proofing-faceout-title-tk_bought")?.textContent?.replace(/\s+/g, " ").trim() ||
            Array.from(document.querySelectorAll("#centerCol span, #social-proofing-faceout-title-tk_bought span"))
              .map((el) => el.textContent?.replace(/\s+/g, " ").trim() || "")
              .find((t) => /^[\d.,]+\s*[kK]?\+?\s*bought in past/i.test(t)) ||
            "";
          return { children, title, image, priceText, boughtText };
        });

        if (!seed.hit.boughtText && extracted.boughtText) {
          seed.hit.boughtText = extracted.boughtText;
        }

        let pos = 0;
        for (const [childAsin, variantLabel] of Object.entries(extracted.children)) {
          if (seen.has(childAsin)) continue;
          seen.add(childAsin);
          pos += 1;
          const baseTitle = extracted.title || seed.hit.title;
          const title = variantLabel && !baseTitle.includes(variantLabel) ? `${baseTitle} (${variantLabel})` : baseTitle;
          extraHits.push({
            asin: childAsin,
            title,
            priceText: extracted.priceText || seed.hit.priceText,
            boughtText: "",
            image: extracted.image || seed.hit.image,
            sponsored: false,
            sort: "variation",
            page: seed.hit.page,
            position: pos,
          });
        }
      } catch (error) {
        log(`Bung biến thể ${seed.asin} lỗi nhẹ, bỏ qua: ${error instanceof Error ? error.message.slice(0, 80) : error}`);
      }
      if (i + 1 < targets.length) await sleep(800 + Math.random() * 700);
    }

    if (sessionFile) {
      mkdirSync(path.dirname(sessionFile), { recursive: true });
      await context.storageState({ path: sessionFile }).catch(() => {});
    }
    await context.close();
    return extraHits;
  } finally {
    await browser.close().catch(() => {});
  }
}
