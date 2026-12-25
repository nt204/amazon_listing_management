import fs from "node:fs";
import type { Locator, Page } from "playwright-core";

/**
 * Trang Portfolios giao diện mới của Amazon Ads (/campaign-manager/all-portfolios).
 *
 * 24/12/2026: Amazon chuyển MALFIRST sang giao diện này (mở /cm/portfolios thì tự chuyển hướng), các store khác vẫn
 * giao diện cũ. Khác giao diện cũ ở hai chỗ dễ làm sai số mà không báo lỗi:
 * - Export chỉ xuất TRANG ĐANG XEM (mặc định 50 dòng) → phải xuất từng trang rồi ghép, và đối chiếu tổng số dòng.
 * - Tên cột khác ("Total cost (USD)", "Purchases"…) → đổi về đúng cột của file cũ, vì phần nạp Ads trên web và
 *   ingest_monthly_from_raw.py đọc theo tên cột cũ; không đổi thì chi phí Ads thành 0.
 */
const PREFIX = "UCM-PORTFOLIOS-OVERVIEW-APP:allPortfolios:";

/** Nút chọn ngày của giao diện mới — có nút này nghĩa là store đã bị chuyển giao diện. */
export function newUiDatePicker(page: Page): Locator {
  return page.locator(`button[data-e2e-id="${PREFIX}dateRangeFilter:openContainer"]`).first();
}

/** Chờ trang Portfolios hiện ra và cho biết store đang ở giao diện mới hay cũ. */
export async function isNewPortfoliosUi(page: Page): Promise<boolean> {
  const oldPicker = page.locator('button[data-e2e-id="dateRangePickerButton"]').first();
  await oldPicker.or(newUiDatePicker(page)).first().waitFor({ state: "visible", timeout: 30000 });
  return newUiDatePicker(page).isVisible();
}

const LEGACY_HEADER = [
  "State", "Portfolio", "Status", "Budget type", "Budget(USD)", "Budget start", "Budget end", "Campaign count",
  "Impressions", "Clicks", "CTR", "Spend(USD)", "CPC(USD)", "Orders", "Sales(USD)", "ACOS", "ROAS",
  "NTB orders", "% of orders NTB", "NTB sales(USD)", "% of sales NTB", "Viewable impressions", "VCPM(USD)",
];

// Cột cũ → cột mới. Cột cũ không có ở đây (State, Budget type, Campaign count…) thì giao diện mới không xuất, để trống.
const NEW_COLUMN: Record<string, string> = {
  Portfolio: "Portfolio name",
  Status: "Status",
  "Budget(USD)": "Budget (converted)",
  "Budget start": "Budget start",
  "Budget end": "Budget end",
  Impressions: "Impressions",
  Clicks: "Clicks",
  CTR: "CTR",
  "Spend(USD)": "Total cost (USD)",
  "CPC(USD)": "CPC (USD)",
  Orders: "Purchases",
  "Sales(USD)": "Sales (USD)",
  ACOS: "ACOS",
  ROAS: "ROAS",
  "NTB orders": "Purchases (new to brand)",
  "% of orders NTB": "Percent of purchases new to brand",
  "NTB sales(USD)": "Sales (new to brand) (USD)",
  "% of sales NTB": "Percent of sales new to brand",
};
const REQUIRED = ["Portfolio", "Impressions", "Clicks", "Spend(USD)", "Orders", "Sales(USD)"];
const TEXT_COLUMNS = new Set(["Portfolio", "Status", "Budget start", "Budget end"]);

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const csvCell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** Đổi một trang CSV của giao diện mới về đúng cột file cũ. Thiếu cột số liệu chính → báo lỗi, không ghi số 0. */
export function toLegacyPortfolioRows(csvText: string): string[][] {
  const [header = [], ...rows] = parseCsv(csvText);
  const names = header.map((h) => h.trim());
  const missing = REQUIRED.filter((col) => !names.includes(NEW_COLUMN[col]));
  if (missing.length > 0) {
    throw new Error(
      `File Portfolios giao diện mới thiếu cột ${missing.map((c) => `"${NEW_COLUMN[c]}"`).join(", ")} (đang có: ${names.join(", ")}).`,
    );
  }
  return rows.map((cells) =>
    LEGACY_HEADER.map((col) => {
      const idx = NEW_COLUMN[col] ? names.indexOf(NEW_COLUMN[col]) : -1;
      const raw = idx >= 0 ? (cells[idx] ?? "").trim() : "";
      if (col === "Status") return raw === "Delivering" ? "PORTFOLIO_STATUS_ENABLED" : raw;
      return TEXT_COLUMNS.has(col) ? raw : raw.replace(/[$,]/g, "");
    }),
  );
}

export function buildLegacyPortfolioCsv(rows: string[][]): string {
  return "\uFEFF" + [LEGACY_HEADER, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

type PageStatus = { from: number; to: number; total: number };

/** "1-300 of 2,541 results" → { from: 1, to: 300, total: 2541 } */
export function parsePageStatus(text: string): PageStatus | null {
  const m = text.replace(/,/g, "").match(/(\d+)\s*-\s*(\d+)\s+of\s+(\d+)/);
  return m ? { from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) } : null;
}

/** Khoảng ngày YYYY-MM-DD, tính cả hai đầu; phải nằm trong cùng một tháng (một ngày hoặc cả tháng). */
export type DateRange = { start: string; end: string };

/** Nhãn nút ngày: một ngày là "Dec 23, 2026", nhiều ngày là "Nov 1 - Nov 30, 2026". */
export function dateRangeLabel({ start, end }: DateRange): string {
  const format = (dateStr: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...options })
      .format(new Date(`${dateStr}T00:00:00.000Z`));
  const last = format(end, { year: "numeric" });
  return start === end ? last : `${format(start, {})} - ${last}`;
}

async function selectDateRange(page: Page, range: DateRange): Promise<void> {
  const picker = newUiDatePicker(page);
  const wanted = dateRangeLabel(range);
  if ((await picker.innerText()).trim() === wanted) return;

  await picker.click();
  const box = page.locator(`[data-e2e-id="${PREFIX}dateRangeFilter:container"]`).first();
  await box.waitFor({ state: "visible", timeout: 10000 });
  const dayButton = (dateStr: string) => box.locator(`button[data-iso-date="${dateStr}"]`).first();

  // Lịch mở ở tháng của lần chọn trước nên có thể phải lùi hoặc tiến: crawler tháng vừa chọn tháng 12 thì crawler
  // ngày của 01/01 phải tiến. Ngày tương lai không có data-iso-date → tháng không có ngày nào thì lùi.
  for (let i = 0; i < 36 && !(await dayButton(range.start).isVisible()); i++) {
    const shownDays = await box.locator("button[data-iso-date]").evaluateAll((els) => els.map((e) => e.getAttribute("data-iso-date") || ""));
    const shownMonth = shownDays[0]?.slice(0, 7);
    if (shownMonth === range.start.slice(0, 7)) break;
    const direction = shownMonth && shownMonth < range.start.slice(0, 7) ? "next" : "previous";
    await box.locator(`button[aria-label="go to ${direction} month"]`).first().click();
    await page.waitForTimeout(500);
  }
  // Lịch chọn khoảng: bấm ngày đầu rồi ngày cuối; một ngày thì bấm hai lần cùng ngày đó
  for (const dateStr of [range.start, range.end]) {
    await dayButton(dateStr).click({ timeout: 10000 });
    await page.waitForTimeout(400);
  }

  // Bảng chỉ có số của kỳ mới sau khi Amazon trả báo cáo; không thấy thì báo lỗi để không xuất nhầm số kỳ cũ
  const reloaded = page.waitForResponse(
    (r) => r.url().includes("/retrieveReport") && (r.request().postData() || "").includes("PortfolioReport") && r.ok(),
    { timeout: 45000 },
  );
  await Promise.all([reloaded, box.locator(`button[data-takt-id="${PREFIX}dateRangeFilter:dateRange-save"]`).click()]);
  await page.waitForTimeout(1500);
  const label = (await picker.innerText()).trim();
  if (label !== wanted) throw new Error(`Bộ lọc ngày Portfolios đang là "${label}", cần "${wanted}".`);
}

/** Xuất báo cáo Portfolios của đúng một ngày hoặc cả tháng ở giao diện mới, ghi ra targetPath theo cột của file cũ. */
export async function exportPortfoliosNewUi(
  page: Page,
  targetPath: string,
  range: DateRange,
  label: string,
  pageSize = Infinity,
): Promise<string> {
  console.log(`  [${label}] Store đang ở giao diện Portfolios mới của Amazon Ads.`);
  const status = page.locator(`[data-e2e-id="${PREFIX}pagination-page-status"]`).first();
  await status.waitFor({ state: "visible", timeout: 30000 });

  // Chữ còn sót trong ô tìm kiếm làm file thiếu dòng (đã gặp ở giao diện cũ, EKASPEEK)
  const search = page.locator(`[data-e2e-id="${PREFIX}quickFilter:input"]`).first();
  if ((await search.inputValue()).trim()) {
    await search.fill("");
    await search.press("Enter");
    await page.waitForTimeout(3000);
  }

  // Số dòng mỗi trang: lấy mức lớn nhất (hiện là 300)
  await page.locator(`button[id="${PREFIX}pagination-dropdown"]`).first().click();
  const options = page.locator("[role=listbox] [role=option]:visible");
  await options.first().waitFor({ state: "visible", timeout: 10000 });
  const sizes = (await options.allInnerTexts()).map((t) => Number(t.replace(/\D/g, "")) || 0);
  await options.nth(sizes.indexOf(Math.max(...sizes.filter((n) => n <= pageSize)))).click();
  await page.waitForTimeout(4000);

  await selectDateRange(page, range);
  await page.waitForTimeout(8000);

  const readStatus = async (): Promise<PageStatus> => {
    const text = await status.innerText();
    const parsed = parsePageStatus(text);
    if (!parsed) throw new Error(`Không đọc được số dòng của bảng Portfolios: "${text}".`);
    return parsed;
  };

  const rows: string[][] = [];
  let current: PageStatus = await readStatus();
  const total = current.total;
  if (current.from !== 1) throw new Error(`Bảng Portfolios không ở trang đầu (đang từ dòng ${current.from}).`);
  for (;;) {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 45000 }),
      page.locator(`button[data-e2e-id="${PREFIX}export"]`).first().click(),
    ]);
    const tmpPath = await download.path();
    const pageRows = toLegacyPortfolioRows(fs.readFileSync(tmpPath, "utf8"));
    const expected: number = current.to - current.from + 1;
    if (pageRows.length !== expected) {
      throw new Error(`Export Portfolios dòng ${current.from}-${current.to} chỉ có ${pageRows.length}/${expected} dòng.`);
    }
    rows.push(...pageRows);
    if (current.to >= total) break;

    const previousFrom: number = current.from;
    await page.locator(`button[data-e2e-id="${PREFIX}pagination-next"]`).first().click();
    for (let i = 0; i < 30 && current.from === previousFrom; i++) {
      await page.waitForTimeout(1000);
      current = await readStatus();
    }
    if (current.from !== previousFrom + pageRows.length) {
      throw new Error(`Chuyển trang Portfolios lỗi: đang ở dòng ${current.from}, cần ${previousFrom + pageRows.length}.`);
    }
    await page.waitForTimeout(3000);
  }
  if (rows.length !== total) throw new Error(`Portfolios thiếu dòng: xuất được ${rows.length}/${total}.`);

  fs.writeFileSync(targetPath, buildLegacyPortfolioCsv(rows), "utf8");
  console.log(`  [${label}] Đã ghép ${rows.length}/${total} portfolio, kỳ ${dateRangeLabel(range)}.`);
  return targetPath;
}
