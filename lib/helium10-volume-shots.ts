// Chụp biểu đồ "Search Volume" (mốc dài nhất, gần 3 năm) của từng từ khoá ngay trên trang Helium 10 (Cerebro → Analyze Keywords → nút biểu đồ cạnh cột Search Volume).
// Tối đa 200 từ một lượt tra; cùng danh sách đã tra rồi thì mở lại lượt cũ, Helium 10 không trừ thêm.
import type { BrowserContext, Page } from "playwright-core";
import {
  buildHelium10CookieHeader, getHelium10ApiTokens, getHelium10PlaywrightConfig, HELIUM10_SESSION_UA, parseHelium10Cookies, type Helium10Account,
} from "./helium10-playwright";
import { launchBrowser } from "./niche-research/amazon-search";

export interface ShotFailure { keyword: string; reason: string }

const US = "ATVPDKIKX0DER";
const PER_SEARCH = 200;
const TABS = 4;
const SITE = "https://members.helium10.com";

/** Mã lượt tra nhiều từ: dùng lại lượt cũ cùng danh sách, không có mới tạo lượt mới. */
async function searchIdOf(keywords: string[], headers: Record<string, string>, accountId: string): Promise<{ id: number; isNew: boolean }> {
  const post = (path: string) => fetch(`https://h10api.pacvue.com/rta/magnet/v1/${path}?accountId=${accountId}`, {
    method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ marketplace: US, keywords }), signal: AbortSignal.timeout(45_000),
  });
  const old = await post("search/multiple/previous-searches");
  const oldId = old.ok ? ((await old.json().catch(() => null)) as { data?: { id?: number } } | null)?.data?.id : undefined;
  if (oldId) return { id: oldId, isNew: false };
  // Chỉ 404 mới chắc là chưa từng tra; lỗi khác mà vẫn tạo thì có thể mất lượt oan
  if (old.status !== 404) throw new Error(`Helium 10 trả ${old.status} khi hỏi lượt tra cũ, đã dừng.`);
  const made = await post("amazon/search/multiple");
  const id = made.ok ? ((await made.json().catch(() => null)) as { data?: { id?: number } } | null)?.data?.id : undefined;
  if (!id) throw new Error(`Helium 10 không nhận lượt tra mới (${made.status}).`);
  return { id, isNew: true };
}

const rowsReady = (page: Page) => page.waitForFunction(() => document.querySelectorAll("[data-testid=table-row]").length > 0, undefined, { timeout: 30_000 });

async function openResults(context: BrowserContext, id: number, accountId: string): Promise<Page> {
  const page = await context.newPage();
  // Bảng mặc định 50 dòng một trang: xin luôn 200 để khỏi lật trang
  await page.route(/\/search\/multiple\/\d+\/results/, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("per_page", String(PER_SEARCH));
    return route.continue({ url: url.toString() });
  });
  await page.goto(`${SITE}/cerebro-new/analysis/amazon/view-multi-search/${id}?accountId=${accountId}`, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await rowsReady(page);
  return page;
}

async function shoot(page: Page, keyword: string): Promise<Buffer> {
  const clicked = await page.evaluate((wanted) => {
    const row = Array.from(document.querySelectorAll("[data-testid=table-row]"))
      .find((r) => r.querySelector("[data-testid=table-cell-phrase]")?.textContent?.trim().toLowerCase() === wanted);
    const button = row?.querySelector<HTMLElement>("[data-testid=table-cell-impressionExact30] button");
    button?.click();
    return Boolean(button);
  }, keyword);
  if (!clicked) throw new Error("Helium 10 không có biểu đồ cho từ này");
  const dialog = page.getByRole("dialog").filter({ hasText: `[${keyword}]` });
  const chart = dialog.locator(".highcharts-container");
  try {
    await chart.waitFor({ timeout: 15_000 });
    // Mốc dài nhất: bảng một từ ghi "3 Years", bảng nhiều từ ghi "5 Years", số liệu đều bắt đầu từ cuối 2023
    const longest = dialog.locator("[data-testid^=search-graph-modal-range-select-option]").last();
    for (let i = 0; i < 4 && !(await longest.isVisible()); i++) {
      await page.waitForTimeout(300); // hộp còn đang hiện dần thì cú bấm đầu không mở được menu
      await dialog.locator("[data-testid=search-graph-modal-range-select] [tabindex]").first().click({ timeout: 3_000 });
      await longest.waitFor({ timeout: 900 }).catch(() => {});
    }
    await longest.click({ timeout: 3_000 });
    await page.waitForTimeout(1_600); // Highcharts vẽ lại đường mất khoảng 1 giây
    const [box, plot] = [await dialog.boundingBox(), await chart.boundingBox()];
    if (!box || !plot) throw new Error("Không đo được khung biểu đồ");
    return await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: Math.min(plot.y + plot.height - box.y, box.height) } });
  } finally {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click({ timeout: 3_000 }).catch(() => page.keyboard.press("Escape"));
    await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
  }
}

/** Gọi `onShot` cho từng ảnh PNG chụp được. Trả từ khoá không chụp được và số lượt tra đã dùng. */
export async function captureVolumeCharts(
  keywords: string[], onShot: (keyword: string, png: Buffer) => Promise<void>, account: Helium10Account = "xray",
): Promise<{ failed: ShotFailure[]; searches: number }> {
  const list = Array.from(new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))).sort();
  if (!list.length) return { failed: [], searches: 0 };
  const config = await getHelium10PlaywrightConfig(account);
  const cookies = parseHelium10Cookies(config.cookies);
  const { token, pacvueToken, accountId } = await getHelium10ApiTokens(buildHelium10CookieHeader(cookies), config.accountId);
  const headers = { authorization: `Bearer ${token}`, "x-pacvue-token": `Bearer ${pacvueToken}`, referer: `${SITE}/cerebro-new?accountId=${accountId}`, accept: "application/json" };
  const failed: ShotFailure[] = [];
  let searches = 0;
  const browser = await launchBrowser(true);
  try {
    const context = await browser.newContext({ userAgent: HELIUM10_SESSION_UA, viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 2 });
    await context.addCookies(cookies);
    // Lần mở đầu trang tự làm mới mã đăng nhập; chưa xong mà vào bảng thì Helium 10 coi là bản dùng thử
    const first = await context.newPage();
    const refreshed = first.waitForResponse((r) => r.url().includes("/Helium10/refreshToken"), { timeout: 30_000 }).catch(() => null);
    await first.goto(`${SITE}/magnet?accountId=${accountId}`, { waitUntil: "domcontentloaded", timeout: 40_000 });
    await refreshed;
    await first.waitForTimeout(2_500);
    await first.close();
    for (let at = 0; at < list.length; at += PER_SEARCH) {
      const part = list.slice(at, at + PER_SEARCH);
      const { id, isNew } = await searchIdOf(part, headers, accountId);
      if (isNew) searches++;
      const queue = [...part];
      await Promise.all(Array.from({ length: Math.min(TABS, part.length) }, async () => {
        const page = await openResults(context, id, accountId);
        for (let keyword = queue.shift(); keyword; keyword = queue.shift()) {
          try {
            await onShot(keyword, await shoot(page, keyword));
          } catch (error) {
            failed.push({ keyword, reason: (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 160) });
          }
        }
        await page.close();
      }));
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return { failed, searches };
}
