// Chụp biểu đồ "Search Volume" mốc 5 năm của từng từ khoá ngay trên trang Helium 10 (Cerebro → Analyze Keywords → nút biểu đồ cạnh cột Search Volume).
// Tối đa 200 từ một lượt tra; từ đã nằm trong lượt tra cũ thì mở lại lượt đó, Helium 10 không trừ thêm.
import type { Browser, BrowserContext, Page, Response } from "playwright-core";
import {
  buildHelium10CookieHeader, getHelium10ApiTokens, getHelium10PlaywrightConfig, HELIUM10_SESSION_UA, parseHelium10Cookies, type Helium10Account,
} from "./helium10-playwright";
import { rotateAccounts, type ShotFailure, type Turn } from "./helium10-rotate";
import { launchBrowser } from "./niche-research/amazon-search";

class NoChartError extends Error {}
/** Helium 10 trả 429 "Too many requests": tài khoản này phải nghỉ, mở lại trang ngay chỉ bị chặn lâu hơn. */
class BusyError extends Error {}

const US = "ATVPDKIKX0DER";
const PER_SEARCH = 200;
const SHOTS_PER_PAGE = 18;
/** Hộp biểu đồ mở sẵn "1 Year", phải chọn lại. Mốc này là dài nhất, nhưng số của Helium 10 chỉ bắt đầu từ cuối 2023. */
const RANGE = "5 Years";
/** Chụp liền 4 tab thì sau vài trăm ảnh bị chặn 429: chụp từng ảnh, mỗi lần bị chặn thì giãn thêm GAP_MS giữa hai ảnh. */
const GAP_MS = 400;
const HISTORY_PAGES = 12;
/** historyType của lượt "Analyze Keywords"; lượt tra một từ là 1. */
const MANY_KEYWORDS = 2;
const SITE = "https://members.helium10.com";

const api = (path: string, headers: Record<string, string>, body?: unknown) => fetch(`https://h10api.pacvue.com/rta/magnet/v1/${path}`, {
  method: body ? "POST" : "GET", headers: { ...headers, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(45_000),
});

/** Từ nào nằm sẵn trong lượt tra nhiều từ nào của tài khoản: mở lại lượt cũ thì Helium 10 không trừ lượt. */
async function oldSearches(need: Set<string>, headers: Record<string, string>, accountId: string): Promise<Map<number, string[]>> {
  const found = new Map<number, string[]>();
  const left = new Set(need);
  for (let page = 1; page <= HISTORY_PAGES && left.size; page++) {
    const res = await api(`search?accountId=${accountId}&page=${page}&per_page=50&sort=-createdAt`, headers);
    if (!res.ok) throw new Error(`Helium 10 trả ${res.status} khi đọc các lượt tra cũ, đã dừng.`);
    const rows = ((await res.json()) as { data?: Array<{ id: number; marketplace: string; keyword: string | null; historyType: number }> }).data ?? [];
    for (const row of rows) {
      if (row.marketplace !== US || row.historyType !== MANY_KEYWORDS) continue;
      const words = (row.keyword ?? "").toLowerCase().split(",").map((k) => k.trim()).filter((k) => left.delete(k));
      if (words.length) found.set(row.id, words);
    }
    if (rows.length < 50) break;
  }
  return found;
}

async function newSearch(keywords: string[], headers: Record<string, string>, accountId: string): Promise<number> {
  const res = await api(`amazon/search/multiple?accountId=${accountId}`, headers, { marketplace: US, keywords });
  const text = await res.text();
  const id = res.ok ? (JSON.parse(text) as { data?: { id?: number } }).data?.id : undefined;
  if (!id) throw new Error(text.includes("Not enough uses") ? "Tài khoản Helium 10 đã hết lượt tra Magnet." : `Helium 10 không nhận lượt tra mới (${res.status}).`);
  return id;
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
  let busy = false;
  const watch = (r: Response) => { if (r.url().includes("/search-volume/chart") && r.status() === 429) busy = true; };
  page.on("response", watch);
  const clicked = await page.evaluate((wanted) => {
    const row = Array.from(document.querySelectorAll("[data-testid=table-row]"))
      .find((r) => r.querySelector("[data-testid=table-cell-phrase]")?.textContent?.trim().toLowerCase() === wanted);
    const button = row?.querySelector<HTMLElement>("[data-testid=table-cell-impressionExact30] button");
    button?.click();
    return Boolean(button);
  }, keyword);
  if (!clicked) throw new NoChartError("Helium 10 không có biểu đồ cho từ này");
  const dialog = page.getByRole("dialog").filter({ hasText: `[${keyword}]` });
  const chart = dialog.locator(".highcharts-container");
  try {
    await chart.waitFor({ timeout: 10_000 });
    const select = dialog.locator("[data-testid=search-graph-modal-range-select]");
    const option = dialog.locator("[data-testid^=search-graph-modal-range-select-option]").filter({ hasText: RANGE });
    for (let i = 0; i < 4 && !(await option.isVisible()); i++) {
      await page.waitForTimeout(300); // hộp còn đang hiện dần thì cú bấm đầu không mở được menu
      await select.locator("[tabindex]").first().click({ timeout: 3_000 });
      await option.waitFor({ timeout: 900 }).catch(() => {});
    }
    await option.click({ timeout: 3_000 });
    await page.waitForTimeout(1_600); // Highcharts vẽ lại đường mất khoảng 1 giây
    if (busy) throw new Error("bị chặn lúc đổi mốc");
    if (!(await select.innerText()).includes(RANGE)) throw new Error(`Không chọn được mốc ${RANGE}`);
    const [box, plot] = [await dialog.boundingBox(), await chart.boundingBox()];
    if (!box || !plot) throw new Error("Không đo được khung biểu đồ");
    return await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: Math.min(plot.y + plot.height - box.y, box.height) } });
  } catch (error) {
    throw busy ? new BusyError("Helium 10 báo quá nhiều yêu cầu (429)") : error;
  } finally {
    page.off("response", watch);
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click({ timeout: 3_000 }).catch(() => page.keyboard.press("Escape"));
    await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
  }
}

interface Session { context: BrowserContext; headers: Record<string, string>; accountId: string; gap: number }

async function openSession(browser: Browser, account: Helium10Account): Promise<Session> {
  const config = await getHelium10PlaywrightConfig(account);
  const cookies = parseHelium10Cookies(config.cookies);
  const { token, pacvueToken, accountId } = await getHelium10ApiTokens(buildHelium10CookieHeader(cookies), config.accountId);
  const headers = { authorization: `Bearer ${token}`, "x-pacvue-token": `Bearer ${pacvueToken}`, referer: `${SITE}/cerebro-new?accountId=${accountId}`, accept: "application/json" };
  const context = await browser.newContext({ userAgent: HELIUM10_SESSION_UA, viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 2 });
  await context.addCookies(cookies);
  // Lần mở đầu trang tự làm mới mã đăng nhập; chưa xong mà vào bảng thì Helium 10 coi là bản dùng thử
  const first = await context.newPage();
  const refreshed = first.waitForResponse((r) => r.url().includes("/Helium10/refreshToken"), { timeout: 30_000 }).catch(() => null);
  await first.goto(`${SITE}/magnet?accountId=${accountId}`, { waitUntil: "domcontentloaded", timeout: 40_000 });
  await refreshed;
  await first.waitForTimeout(2_500);
  await first.close();
  return { context, headers, accountId, gap: GAP_MS };
}

/** Một tài khoản chụp tới khi xong, hết lượt tra hoặc bị chặn. Từ đã nằm trong lượt tra cũ của nó thì mở lại lượt đó, chỉ từ còn lại mới tạo lượt mới (`reuseOnly` thì không tạo). */
async function shootWith(session: Session, words: string[], onShot: (keyword: string, png: Buffer) => Promise<void>, reuseOnly: boolean): Promise<Turn> {
  const { context, headers, accountId } = session;
  const left = new Set(words);
  const failed: ShotFailure[] = [];
  let searches = 0, reason = "", page: Page | null = null;
  const jobs = await oldSearches(left, headers, accountId);
  const known = new Set([...jobs.values()].flat());
  const fresh = words.filter((k) => !known.has(k));
  if (fresh.length && reuseOnly) reason = "chưa nằm trong lượt tra cũ nào";
  for (let at = 0; at < fresh.length && !reason; at += PER_SEARCH) {
    const part = fresh.slice(at, at + PER_SEARCH);
    try {
      jobs.set(await newSearch(part, headers, accountId), part);
      searches++;
    } catch (error) { reason = error instanceof Error ? error.message : String(error); }
  }
  const drop = (keyword: string, why: string) => { left.delete(keyword); failed.push({ keyword, reason: why }); };
  const reopen = async (id: number) => {
    await page?.close().catch(() => {});
    for (let tries = 3; ;) {
      try { return (page = await openResults(context, id, accountId)); } catch (error) {
        if (!--tries) throw error;
        await new Promise((done) => setTimeout(done, 30_000));
      }
    }
  };
  try {
    for (const [id, list] of jobs) {
      let shots = SHOTS_PER_PAGE;
      for (const keyword of list) {
        for (let tries = 0; ;) {
          try {
            // Chụp liền chừng 25 ảnh thì trang Helium 10 không mở biểu đồ nữa: mở lại trang trước mốc đó
            if (!page || shots >= SHOTS_PER_PAGE) { await reopen(id); shots = 0; }
            shots++;
            await onShot(keyword, await shoot(page!, keyword));
            left.delete(keyword);
            await page!.waitForTimeout(session.gap);
            break;
          } catch (error) {
            if (error instanceof BusyError) {
              session.gap += GAP_MS;
              return { left: [...left], failed, searches, busy: true, reason: error.message };
            }
            if (!(error instanceof NoChartError)) shots = SHOTS_PER_PAGE;
            if (error instanceof NoChartError || ++tries === 2) {
              drop(keyword, (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 160));
              break;
            }
          }
        }
      }
    }
  } finally {
    await (page as Page | null)?.close().catch(() => {});
  }
  return { left: [...left], failed, searches, busy: false, reason };
}

/**
 * Gọi `onShot` cho từng ảnh PNG chụp được. Trả từ khoá không chụp được và số lượt tra đã dùng.
 * Xoay giữa các tài khoản theo thứ tự `accounts`: hết lượt tra hoặc bị chặn thì tài khoản kế làm tiếp phần còn lại.
 */
export async function captureVolumeCharts(
  keywords: string[], onShot: (keyword: string, png: Buffer) => Promise<void>, { accounts = ["xray", "bulk"], reuseOnly = false }: { accounts?: Helium10Account[]; reuseOnly?: boolean } = {},
): Promise<{ failed: ShotFailure[]; searches: number }> {
  const list = Array.from(new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))).sort();
  if (!list.length) return { failed: [], searches: 0 };
  const browser = await launchBrowser(true);
  const sessions = new Map<Helium10Account, Session>();
  try {
    return await rotateAccounts(list, accounts, async (account, words) => {
      let got = 0;
      const turn = await (async () => {
        const session = sessions.get(account) ?? await openSession(browser, account);
        sessions.set(account, session);
        return shootWith(session, words, async (keyword, png) => { await onShot(keyword, png); got++; }, reuseOnly);
      })().catch((error): Turn => ({ left: words, failed: [], searches: 0, busy: false, reason: (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 160) }));
      console.log(`  tài khoản ${account}: ${got} ảnh, ${turn.searches} lượt tra mới, còn ${turn.left.length} từ${turn.left.length && turn.reason ? ` (${turn.reason})` : ""}`);
      return turn;
    });
  } finally {
    await browser.close().catch(() => {});
  }
}
