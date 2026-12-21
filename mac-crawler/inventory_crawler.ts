import { chromium, type BrowserContext, type Page } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { sendTelegramMessage, formatRunReport, shortError } from "./telegram";
import { acquireProfileLock, releaseProfileLock } from "./adspower_profile_lock";
import { ensureAmazonSession } from "./amazon_auth";

// ============================================================================
// CONFIGURATION & PATH RESOLUTION
// ============================================================================
export function loadEnv() {
  const envPath = path.join(__dirname, "config.env");
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, "utf8").split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const idx = trimmed.indexOf("=");
      if (idx !== -1) {
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
        if (!process.env[key]) {
          process.env[key] = val.replace("$HOME", os.homedir());
        }
      }
    }
  }
}

loadEnv();

const ADSPOWER_API_URL = process.env.ADSPOWER_API_URL || "http://127.0.0.1:50325";
const DEFAULT_CDP_PORT = Number(process.env.ADSPOWER_CDP_PORT || 0);
const safeAccountingDownloadDir = path.join(os.homedir(), "AmazonAccounting", "downloads");
const ACCOUNTING_DOWNLOAD_DIR = process.env.ACCOUNTING_DOWNLOAD_DIR || safeAccountingDownloadDir;

// Lock file riêng biệt cho Inventory Crawler, tuyệt đối không ảnh hưởng PPC Lock hay Daily Accounting Lock
const INVENTORY_LOCK_PATH = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "AmazonAccounting",
  "inventory_run.lock"
);

export function acquireInventoryLock(): () => void {
  fs.mkdirSync(path.dirname(INVENTORY_LOCK_PATH), { recursive: true });
  try {
    const fd = fs.openSync(INVENTORY_LOCK_PATH, "wx", 0o600);
    fs.writeFileSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
    fs.closeSync(fd);
  } catch (error: unknown) {
    const errorCode = typeof error === "object" && error !== null && "code" in error ? String((error as any).code) : "";
    if (errorCode !== "EEXIST") throw error;
    const pid = Number(fs.readFileSync(INVENTORY_LOCK_PATH, "utf8").split(/\s+/)[0]);
    try {
      if (pid > 0) process.kill(pid, 0);
      throw new Error(`Một tiến trình tải file tồn kho khác đang chạy (PID ${pid}).`);
    } catch (probe: unknown) {
      const probeCode = typeof probe === "object" && probe !== null && "code" in probe ? String((probe as any).code) : "";
      if (probeCode !== "ESRCH") throw probe;
      fs.unlinkSync(INVENTORY_LOCK_PATH);
      return acquireInventoryLock();
    }
  }
  return () => {
    try { fs.unlinkSync(INVENTORY_LOCK_PATH); } catch {}
  };
}

export interface StoreTarget {
  store_name: string;
  profile_id: string;
  store_id?: string;
  enabled?: boolean;
}

interface WebAppStore {
  id: string;
  name: string;
  status?: string;
}

let webAppStoresPromise: Promise<WebAppStore[]> | null = null;

function normalizeStoreName(value: string): string {
  const norm = value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  if (norm === "hsostore") return "warmstorey";
  return norm;
}

async function loadWebAppStores(): Promise<WebAppStore[]> {
  if (webAppStoresPromise) return webAppStoresPromise;
  webAppStoresPromise = (async () => {
    const webAppUrl = (process.env.WEB_APP_URL || "https://ncehub.net").replace(/\/$/, "");
    const authToken = process.env.WEB_APP_AUTH_TOKEN?.trim();
    if (!authToken) {
      throw new Error("Thiếu WEB_APP_AUTH_TOKEN; không thể xác minh store trước khi nạp Inventory Ledger.");
    }
    const response = await fetch(`${webAppUrl}/api/accounting/stores`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!response.ok) {
      throw new Error(`Không lấy được danh sách store từ Web App (HTTP ${response.status}): ${(await response.text()).slice(0, 300)}`);
    }
    const payload = (await response.json()) as { stores?: WebAppStore[] };
    if (!Array.isArray(payload.stores)) throw new Error("Web App trả về danh sách store không hợp lệ.");
    return payload.stores;
  })();
  try {
    return await webAppStoresPromise;
  } catch (error) {
    webAppStoresPromise = null;
    throw error;
  }
}

async function resolveVerifiedStoreId(store: StoreTarget): Promise<string> {
  const stores = await loadWebAppStores();
  const normalizedName = normalizeStoreName(store.store_name);
  const matches = stores.filter((candidate) => normalizeStoreName(candidate.name) === normalizedName);
  if (matches.length !== 1) {
    throw new Error(
      matches.length === 0
        ? `Không tìm thấy store Web App tên chính xác "${store.store_name}".`
        : `Có ${matches.length} store Web App trùng tên "${store.store_name}"; từ chối import để tránh nạp nhầm.`
    );
  }
  const matched = matches[0];
  if (store.store_id && store.store_id !== matched.id) {
    throw new Error(`store_id cấu hình cho ${store.store_name} không khớp Web App (${store.store_id} ≠ ${matched.id}).`);
  }
  return matched.id;
}

export async function parseAndIngestInventoryLedgerFile(
  filePath: string,
  store: StoreTarget,
  snapshotDate: string
): Promise<{ insertedCount: number; updatedSkuMasterCount: number; totalTonKho: number }> {
  const webAppUrl = (process.env.WEB_APP_URL || "https://ncehub.net").replace(/\/$/, "");
  const authToken = process.env.WEB_APP_AUTH_TOKEN?.trim();
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    return { insertedCount: 0, updatedSkuMasterCount: 0, totalTonKho: 0 };
  }
  if (!authToken) throw new Error("Thiếu WEB_APP_AUTH_TOKEN; không thể nạp Inventory Ledger.");

  const storeId = await resolveVerifiedStoreId(store);

  console.log(`  [Ingest - Inventory Ledger] Đang gửi file lên Web App API: ${path.basename(filePath)} → ${store.store_name} (${storeId})...`);
  const content = fs.readFileSync(filePath, "utf8");

  const formData = new FormData();
  const blob = new Blob([content], { type: "text/csv" });
  formData.append("file", blob, path.basename(filePath));
  formData.append("store_id", storeId);
  formData.append("snapshot_date", snapshotDate);

  const res = await fetch(`${webAppUrl}/api/accounting/inventory-ledger`, {
    method: "POST",
    headers: { Authorization: `Bearer ${authToken}` },
    body: formData,
  });

  const responseText = await res.text();
  if (!res.ok) {
    throw new Error(`API nạp Inventory Ledger lỗi HTTP ${res.status}: ${responseText.slice(0, 500)}`);
  }

  const json = JSON.parse(responseText);
  return json.data || { insertedCount: 0, updatedSkuMasterCount: 0, totalTonKho: 0 };
}

export function getStoreList(): StoreTarget[] {
  const storesPath = path.join(__dirname, "stores.json");
  if (fs.existsSync(storesPath)) {
    try {
      const raw = fs.readFileSync(storesPath, "utf8");
      const list = JSON.parse(raw) as StoreTarget[];
      if (Array.isArray(list) && list.length > 0) {
        return list.filter((s) => s.enabled !== false && s.store_name && s.profile_id);
      }
    } catch (err) {
      console.warn(`[Config] Không đọc được stores.json: ${(err as Error).message}`);
    }
  }
  return [];
}

/**
 * Tính ngày thứ 7 của tuần trước:
 * Ví dụ hôm nay thứ 2 ngày 26 -> chốt ngày 24 (thứ 7)
 */
export function getTargetSaturday(refDate = new Date()): { isoDate: string; usDate: string } {
  const d = new Date(refDate);
  const day = d.getDay(); // 0 = CN, 1 = T2, 2 = T3, ..., 6 = T7
  let diff = 0;
  if (day === 1) {
    diff = 2; // Thứ 2 lùi 2 ngày -> Thứ 7
  } else if (day === 0) {
    diff = 1; // Chủ nhật lùi 1 ngày -> Thứ 7
  } else if (day === 6) {
    diff = 7; // Thứ 7 lùi 7 ngày -> Thứ 7 tuần trước
  } else {
    diff = day + 1; // Các ngày khác lùi về thứ 7 gần nhất
  }
  d.setDate(d.getDate() - diff);

  const pad = (n: number) => String(n).padStart(2, "0");
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const date = pad(d.getDate());

  const isoDate = `${year}-${month}-${date}`;
  const usDate = `${month}/${date}/${year}`;
  return { isoDate, usDate };
}

/**
 * Ngày cuối tháng trước (run_*_weekly.sh truyền --date lúc chạy mùng 4 hằng tháng): chốt tồn kho ngày cuối tháng trước (30/31),
 * làm tồn đầu kỳ cho Base Cost tháng mới. Ví dụ mùng 4/11 -> 31/10.
 */
export function getPreviousMonthEnd(refDate = new Date()): { isoDate: string; usDate: string } {
  const d = new Date(refDate.getFullYear(), refDate.getMonth(), 0);

  const pad = (n: number) => String(n).padStart(2, "0");
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const date = pad(d.getDate());

  const isoDate = `${year}-${month}-${date}`;
  const usDate = `${month}/${date}/${year}`;
  return { isoDate, usDate };
}

// AdsPower profile control
export async function startAdsPowerProfile(profileId: string): Promise<string> {
  // Chờ crawler khác đóng trình duyệt của store này (xem adspower_profile_lock.ts); nhả trong stopAdsPowerProfile
  await acquireProfileLock(profileId, "crawler tồn FBA");
  if (DEFAULT_CDP_PORT > 0) {
    return `http://127.0.0.1:${DEFAULT_CDP_PORT}`;
  }

  try {
    const res = await fetch(`${ADSPOWER_API_URL}/api/v1/browser/local-active`);
    const data = (await res.json()) as { code?: number; data?: { list?: Array<{ user_id?: string; debug_port?: number }> } };
    const activeProfiles = data.data?.list || [];
    if (data.code === 0 && activeProfiles.length > 0) {
      const match = activeProfiles.find((item) => item.user_id === profileId);
      if (match && match.debug_port) {
        console.log(`[AdsPower] Profile ${profileId} đã chạy sẵn tại port ${match.debug_port}`);
        return `http://127.0.0.1:${match.debug_port}`;
      }
    }
  } catch (err) {
    console.warn(`[AdsPower] Kiểm tra local-active thất bại: ${(err as Error).message}`);
  }

  console.log(`[AdsPower] Đang mở trình duyệt profile: ${profileId}...`);
  const startRes = await fetch(`${ADSPOWER_API_URL}/api/v1/browser/start?user_id=${profileId}&open_tabs=1`);
  const startData = (await startRes.json()) as any;
  if (startData.code === 0 && startData.data?.debug_port) {
    console.log(`[AdsPower] Mở thành công profile ${profileId}! CDP Port: ${startData.data.debug_port}`);
    await new Promise((r) => setTimeout(r, 2000));
    return `http://127.0.0.1:${startData.data.debug_port}`;
  }
  if (startData.data?.ws?.puppeteer) {
    return startData.data.ws.puppeteer;
  }
  throw new Error(`AdsPower API từ chối mở profile ${profileId}: ${startData.msg || "Unknown error"}`);
}

export async function stopAdsPowerProfile(profileId: string): Promise<void> {
  try {
    await closeAdsPowerProfile(profileId);
  } finally {
    releaseProfileLock(profileId);
  }
}

async function closeAdsPowerProfile(profileId: string): Promise<void> {
  try {
    console.log(`[AdsPower] Đang đóng profile ${profileId}...`);
    await fetch(`${ADSPOWER_API_URL}/api/v1/browser/stop?user_id=${profileId}`);
    await new Promise((r) => setTimeout(r, 1500));
    console.log(`[AdsPower] => Đã đóng profile ${profileId}`);
  } catch (err) {
    console.warn(`[AdsPower] Không đóng được profile ${profileId}: ${(err as Error).message}`);
  }
}

function isSignInUrl(url: string): boolean {
  return url.includes("/signin") || url.includes("/ap/signin") || url.includes("/auth/signin");
}

/**
 * Tải file báo cáo Inventory Ledger (LEDGER_REPORT) từ Seller Central
 * Đảm bảo các tùy chọn đúng theo hình ảnh hướng dẫn:
 * - Tab: Download
 * - Type of report: Summary view
 * - Aggregate report by location: Country
 * - Aggregate report by time period: Daily
 * - Date range: Exact dates
 * - From Date & To Date: Thứ 7 tuần trước (MM/DD/YYYY)
 * - Click "Request .csv Download"
 * - Chờ và tải file .csv về thư mục kế toán
 */
export async function downloadInventoryLedgerReport(
  page: Page,
  downloadDir: string,
  targetIsoDate: string,
  targetUsDate: string,
  storeName?: string
): Promise<string> {
  const url = "https://sellercentral.amazon.com/reportcentral/LEDGER_REPORT/1";
  console.log(`  [Inventory Ledger] Đang truy cập ${url}...`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(4000);

  if (storeName) {
    await ensureAmazonSession(page, storeName);
  }

  if (isSignInUrl(page.url())) {
    throw new Error("Seller Central chưa đăng nhập.");
  }

  // 1. Chuyển sang Tab "Download" nếu chưa ở tab Download
  try {
    const downloadTab = page.locator('kat-tab[label="Download"], a:has-text("Download"), button:has-text("Download")').first();
    if (await downloadTab.isVisible({ timeout: 5000 })) {
      await downloadTab.click();
      console.log(`  [Inventory Ledger] Đã click tab 'Download'.`);
      await page.waitForTimeout(2000);
    }
  } catch {}

  // 2. Đảm bảo chọn Radio "Summary view"
  try {
    await page.evaluate(() => {
      const radio = (document.querySelector('kat-radio-button[value="18200"], input[value="18200"], kat-radio-button[label*="Summary"], input[aria-label="Summary view"]') ||
        Array.from(document.querySelectorAll('kat-radio-button, input[type="radio"]')).find((r: any) =>
          (r.textContent || r.label || r.value || "").toLowerCase().includes("summary")
        )) as HTMLElement | null;
      if (radio) radio.click();
    });
    await page.waitForTimeout(1000);
  } catch {}

  // 3. Đảm bảo chọn Radio "Country"
  try {
    await page.evaluate(() => {
      const radio = (document.querySelector('kat-radio-button[value="COUNTRY"], input[value="COUNTRY"], kat-radio-button[label*="Country"], input[aria-label="Country"]') ||
        Array.from(document.querySelectorAll('kat-radio-button, input[type="radio"]')).find((r: any) =>
          (r.textContent || r.label || r.value || "").toLowerCase().includes("country")
        )) as HTMLElement | null;
      if (radio) radio.click();
    });
    await page.waitForTimeout(1000);
  } catch {}

  // 4. Chọn "Daily" trong Dropdown "Aggregate report by time period"
  try {
    await page.evaluate(() => {
      const dd = (document.querySelector('kat-dropdown[label*="time period"]') ||
        Array.from(document.querySelectorAll("kat-dropdown")).find((d: any) =>
          (d.getAttribute("label") || "").toLowerCase().includes("time period")
        )) as any;
      if (dd) {
        if (dd.shadowRoot) {
          const opt = Array.from(dd.shadowRoot.querySelectorAll("kat-option")).find((o: any) =>
            (o.getAttribute("value") || "").toUpperCase() === "DAILY" || (o.textContent || "").toLowerCase().includes("daily")
          ) as HTMLElement | null;
          if (opt) opt.click();
        }
        dd.value = "DAILY";
        dd.dispatchEvent(new CustomEvent("change", { detail: { value: "DAILY" }, bubbles: true, composed: true }));
      }
    });
    await page.waitForTimeout(1000);
  } catch {}

  // 5. Chọn "Exact dates" trong Date range
  console.log(`  [Inventory Ledger] Đang chọn phạm vi ngày: 'Exact dates'...`);
  try {
    await page.evaluate(() => {
      const dd = (document.querySelector("#ledger-date-range-time-picker") ||
        document.querySelector('kat-dropdown[kat-aria-label*="Date range"], kat-dropdown[label*="Date range"]') ||
        Array.from(document.querySelectorAll("kat-dropdown")).find((d: any) =>
          (d.getAttribute("kat-aria-label") || d.getAttribute("label") || "").toLowerCase().includes("date range")
        )) as any;
      if (!dd) return;

      if (dd.shadowRoot) {
        const header = dd.shadowRoot.querySelector(".select-header, button, div[role='button']") as HTMLElement | null;
        if (header) header.click();

        const opts = Array.from(dd.shadowRoot.querySelectorAll("kat-option")) as HTMLElement[];
        const targetOpt = opts.find((o: any) =>
          o.getAttribute("value") === "-1" || (o.textContent || "").toLowerCase().includes("exact")
        );
        if (targetOpt) {
          targetOpt.click();
          return;
        }
      }

      dd.value = "-1";
      dd.dispatchEvent(new CustomEvent("change", { detail: { value: "-1" }, bubbles: true, composed: true }));
    });
    await page.waitForTimeout(2500);
  } catch (err) {
    console.warn(`  [Inventory Ledger] Cảnh báo khi chọn Exact dates: ${(err as Error).message}`);
  }

  // 6. Điền From Date và To Date vào ô nhập liệu
  console.log(`  [Inventory Ledger] Đang điền ngày chốt sổ: ${targetUsDate} (${targetIsoDate})...`);
  const dateFilled = await page.evaluate((usDate) => {
    let count = 0;
    // 1. kat-date-range-picker
    const rangePicker = (document.querySelector("#ledger-time-picker-kat-date-range-picker") ||
      document.querySelector("kat-date-range-picker")) as any;

    if (rangePicker && rangePicker.shadowRoot) {
      const pickers = rangePicker.shadowRoot.querySelectorAll("kat-date-picker");
      pickers.forEach((p: any) => {
        const katInput = p.shadowRoot?.querySelector("kat-input") || p.querySelector("kat-input");
        const input = katInput?.shadowRoot?.querySelector("input") || katInput?.querySelector("input") || p.shadowRoot?.querySelector("input");
        if (input) {
          input.value = usDate;
          input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
          input.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));
          count++;
        }
      });
      rangePicker.setAttribute("start-value", usDate);
      rangePicker.setAttribute("end-value", usDate);
      rangePicker.dispatchEvent(new CustomEvent("change", { detail: { startValue: usDate, endValue: usDate }, bubbles: true, composed: true }));
    }

    // 2. Thử các input ngày khác nếu có
    const allInputs = Array.from(document.querySelectorAll('kat-date-picker input, input[placeholder*="MM/DD/YYYY"]'));
    for (const inp of allInputs as HTMLInputElement[]) {
      inp.value = usDate;
      inp.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      inp.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));
      count++;
    }
    return count;
  }, targetUsDate);

  console.log(`  [Inventory Ledger] Kết quả điền ngày: ${dateFilled} inputs được cập nhật thành ${targetUsDate}`);
  await page.waitForTimeout(2000);

  // 7. Nhấn nút "Request .csv Download"
  console.log(`  [Inventory Ledger] Đang nhấn nút 'Request .csv Download'...`);
  const requestCsvBtn = page.locator('kat-button[label="Request .csv Download"], button:has-text("Request .csv Download"), [data-testid="request-csv-download"]').first();
  await requestCsvBtn.waitFor({ state: "visible", timeout: 15000 });
  await requestCsvBtn.click();
  console.log(`  [Inventory Ledger] Đã click 'Request .csv Download'. Đang chờ báo cáo tạo xong...`);
  await page.waitForTimeout(5000);

  // 8. Chờ nút "Download" xuất hiện ở dòng đầu tiên của bảng lịch sử yêu cầu (tối đa 5 phút)
  console.log(`  [Inventory Ledger] Đang theo dõi tiến độ tạo báo cáo trong bảng...`);
  const startTime = Date.now();
  const MAX_WAIT_MS = 300000; // 5 phút
  let downloadRowIndex = -1;

  while (Date.now() - startTime < MAX_WAIT_MS) {
    // Kiểm tra xem dòng có đúng ngày yêu cầu đã sẵn sàng Download chưa
    const checkRes = await page.evaluate((targetDate) => {
      const rows = Array.from(document.querySelectorAll("kat-table-body kat-table-row, table tbody tr"));
      const parts = targetDate.split("/");
      const shortDate = parts.length === 3 ? `${parseInt(parts[0], 10)}/${parseInt(parts[1], 10)}/${parts[2].slice(2)}` : targetDate;
      for (let i = 0; i < Math.min(rows.length, 6); i++) {
        const text = rows[i].textContent || "";
        if (text.includes(targetDate) || text.includes(shortDate)) {
          const hasDownload = rows[i].querySelector("kat-button[label='Download']") ||
            Array.from(rows[i].querySelectorAll("button, kat-button")).some((b: any) =>
              (b.getAttribute("label") || b.textContent || "").trim() === "Download"
            );
          const inProgress = text.includes("In progress") || text.includes("In queue") || text.includes("In Progress");
          return { found: true, index: i, ready: hasDownload && !inProgress, text };
        }
      }
      return { found: false, ready: false, index: -1, text: "" };
    }, targetUsDate);

    if (checkRes.ready) {
      console.log(`  [Inventory Ledger] ✅ Báo cáo ngày ${targetUsDate} đã tạo xong ở dòng ${checkRes.index + 1}! Đang bấm tải file...`);
      downloadRowIndex = checkRes.index;
      break;
    } else if (checkRes.found) {
      console.log(`  [Inventory Ledger] ⏳ Báo cáo ngày ${targetUsDate} đang xử lý (In progress)... chờ 10 giây`);
    } else {
      console.log(`  [Inventory Ledger] ⏳ Đang chờ yêu cầu ngày ${targetUsDate} xuất hiện trong bảng...`);
    }

    const elapsedSec = Math.round((Date.now() - startTime) / 1000);
    await page.waitForTimeout(10000);

    // Sau 25s nếu vẫn đang In progress, reload trang và quay lại tab Download để cập nhật trạng thái mới nhất từ server Amazon
    if (elapsedSec >= 25 && elapsedSec % 20 < 10) {
      try {
        console.log(`  [Inventory Ledger] Đang làm mới trang để cập nhật trạng thái bảng báo cáo...`);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(3000);
        const tab = page.locator('kat-tab[label="Download"], a:has-text("Download")').first();
        if (await tab.isVisible({ timeout: 5000 })) {
          await tab.click();
          await page.waitForTimeout(2000);
        }
      } catch {}
    }
  }

  if (downloadRowIndex < 0) {
    // Không tải dòng đầu bảng thay thế: dòng đó có thể là báo cáo ngày khác → nạp nhầm ngày
    throw new Error(`Sau 5 phút chưa thấy báo cáo ngày ${targetUsDate} sẵn sàng trong bảng Download.`);
  }
  const targetIdx = downloadRowIndex;
  fs.mkdirSync(downloadDir, { recursive: true });
  const targetFileName = `09_InventoryLedger_${targetIsoDate}.csv`;
  const finalFilePath = path.join(downloadDir, targetFileName);

  console.log(`  [Inventory Ledger] Bắt đầu tải file ở dòng ${targetIdx + 1} và lưu vào: ${finalFilePath}`);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 45000 }),
    page.evaluate((idx) => {
      const rows = document.querySelectorAll("kat-table-body kat-table-row, table tbody tr");
      const targetRow = rows[idx] || rows[0];
      const katBtn = targetRow?.querySelector("kat-button[label='Download']") as any;
      if (katBtn?.shadowRoot?.querySelector("button")) {
        katBtn.shadowRoot.querySelector("button").click();
      } else if (katBtn) {
        katBtn.click();
      }
    }, targetIdx),
  ]);

  await download.saveAs(finalFilePath);
  console.log(`  [Inventory Ledger] ✅ Tải thành công: ${targetFileName} (${fs.statSync(finalFilePath).size} bytes)`);

  const problem = checkLedgerFileDate(fs.readFileSync(finalFilePath, "utf8"), targetUsDate);
  if (problem) {
    // File rỗng (chỉ có tiêu đề) hoặc sai ngày: không nạp, để vòng thử lại / báo lỗi — nạp vào sẽ mất ảnh chụp ngày chốt
    throw new Error(`File ${targetFileName} không dùng được: ${problem}`);
  }

  return finalFilePath;
}

/**
 * Kiểm tra file Inventory Ledger có dữ liệu đúng ngày chốt không. Trả về lý do nếu không dùng được, null nếu ổn.
 * Ví dụ 01/11/2026 (giờ VN) bên Mỹ vẫn là 31/10 → Amazon trả file chỉ có dòng tiêu đề.
 */
export function checkLedgerFileDate(content: string, targetUsDate: string): string | null {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const dataLines = lines.slice(1);
  if (dataLines.length === 0) return "chỉ có dòng tiêu đề, chưa có dữ liệu (Amazon chưa chốt ngày này)";
  const [m, d, y] = targetUsDate.split("/").map((x) => parseInt(x, 10));
  const dates = new Set(
    dataLines.map((l) => {
      const raw = (l.split(",")[0] || "").replace(/"/g, "").trim();
      const p = raw.split("/").map((x) => parseInt(x, 10));
      return p.length === 3 && p[0] === m && p[1] === d && (p[2] === y || p[2] === y % 100) ? "ok" : raw;
    })
  );
  dates.delete("ok");
  return dates.size ? `ngày trong file (${[...dates].slice(0, 3).join(", ")}) khác ngày yêu cầu ${targetUsDate}` : null;
}

/**
 * Tải file lên Cloudflare R2
 */
export async function uploadFileToR2(filePath: string, storeName: string, dateStr: string) {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME || "amazon-listing-production";
  const prefix = (process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "");

  if (!accountId || !accessKeyId || !secretAccessKey) {
    console.warn(`[R2] Chưa cấu hình R2 credentials; bỏ qua upload Cloudflare R2.`);
    return;
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  const fileName = path.basename(filePath);
  const fileBuffer = fs.readFileSync(filePath);
  const r2Key = `${prefix}/${dateStr}/${storeName}/${fileName}`;

  console.log(`  [R2 Upload] Đang tải lên R2: ${r2Key}...`);
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: r2Key,
      Body: fileBuffer,
      ContentType: "text/csv",
    })
  );
  console.log(`  [R2 Upload] ✅ Đã lưu vào Quản lý file trên R2: ${r2Key}`);
}

/**
 * Hàm thực thi toàn bộ pipeline tải Inventory Ledger cho tất cả các Store
 */
export async function runInventoryLedgerCrawler(): Promise<void> {
  const releaseLock = acquireInventoryLock();
  try {
    const requestedDate = process.argv.find((arg) => arg.startsWith("--date="))?.slice("--date=".length);
    const requestedStore = process.argv.find((arg) => arg.startsWith("--store="))?.slice("--store=".length);

    let targetSaturday: { isoDate: string; usDate: string };
    if (requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      const [y, m, d] = requestedDate.split("-");
      targetSaturday = { isoDate: requestedDate, usDate: `${m}/${d}/${y}` };
    } else {
      // Chốt tồn cuối tháng do run_*_weekly.sh truyền --date (chạy ngày 4 hằng tháng), không tự đoán theo ngày ở đây
      targetSaturday = getTargetSaturday(new Date());
    }

    console.log(`\n======================================================================`);
    console.log(`📦 BẮT ĐẦU CRAWL TỒN KHO (INVENTORY LEDGER REPORT)`);
    console.log(`📅 Ngày chốt tồn kho: ${targetSaturday.isoDate} (${targetSaturday.usDate})`);
    console.log(`⏰ Thời gian chạy: ${new Date().toLocaleString("vi-VN")}`);
    console.log(`======================================================================\n`);

    const allStores = getStoreList();
    const stores = requestedStore
      ? allStores.filter((s) => s.store_name.toUpperCase() === requestedStore.toUpperCase())
      : allStores;

    if (stores.length === 0) {
      console.log(`[Config] Không có store nào cần crawl tồn kho.`);
      return;
    }

    // --only-missing: bỏ qua store đã có file của ngày này (dùng cho tải bù / chạy lại ngày 5–6 sau lần chốt cuối tháng)
    const onlyMissing = process.argv.includes("--only-missing");
    const hasFile = (storeName: string) => {
      const file = path.join(ACCOUNTING_DOWNLOAD_DIR, targetSaturday.isoDate, storeName, `09_InventoryLedger_${targetSaturday.isoDate}.csv`);
      return fs.existsSync(file) && fs.statSync(file).size > 0;
    };
    let pending = onlyMissing ? stores.filter((s) => !hasFile(s.store_name)) : stores;
    if (onlyMissing) {
      const done = stores.filter((s) => hasFile(s.store_name)).map((s) => s.store_name);
      console.log(`[--only-missing] Đã có file ngày ${targetSaturday.isoDate}: ${done.join(", ") || "(chưa store nào)"} → bỏ qua.`);
      console.log(`[--only-missing] Cần tải: ${pending.map((s) => s.store_name).join(", ") || "(không còn store nào)"}`);
    }

    // Store lỗi (trình duyệt bị đóng, AdsPower từ chối...) được thử lại cả lượt sau 3 phút, tối đa 3 lượt
    const MAX_ROUNDS = 3;
    const failed = new Set<string>();
    const initialStores = [...pending];
    const okInfo = new Map<string, string>();
    const lastError = new Map<string, string>();
    for (let round = 1; round <= MAX_ROUNDS && pending.length > 0; round++) {
      if (round > 1) {
        console.log(`\n[Thử lại] Lượt ${round}/${MAX_ROUNDS} sau 3 phút cho: ${pending.map((s) => s.store_name).join(", ")}`);
        await new Promise((r) => setTimeout(r, 180_000));
      }
      failed.clear();
      for (const store of pending) {
        console.log(`\n------------------------------------------------------------`);
        console.log(`🏪 Bắt đầu xử lý Store: ${store.store_name} (Profile: ${store.profile_id})`);
        console.log(`------------------------------------------------------------`);

        let browserContext: BrowserContext | null = null;
        try {
          const cdpUrl = await startAdsPowerProfile(store.profile_id);
          const browser = await chromium.connectOverCDP(cdpUrl);
          const contexts = browser.contexts();
          browserContext = contexts[0] || (await browser.newContext());
          const page = browserContext.pages()[0] || (await browserContext.newPage());

          const storeDownloadDir = path.join(ACCOUNTING_DOWNLOAD_DIR, targetSaturday.isoDate, store.store_name);
          // File rỗng / sai ngày thì yêu cầu lại báo cáo (tối đa 3 lần, cách nhau 2 phút); vẫn hỏng thì báo lỗi, không nạp
          const MAX_ATTEMPTS = 3;
          let downloadedFilePath = "";
          for (let attempt = 1; ; attempt++) {
            try {
              downloadedFilePath = await downloadInventoryLedgerReport(
                page,
                storeDownloadDir,
                targetSaturday.isoDate,
                targetSaturday.usDate,
                store.store_name
              );
              break;
            } catch (err: any) {
              if (attempt >= MAX_ATTEMPTS) throw err;
              console.warn(`  ⚠️ [Inventory Ledger] Lần ${attempt}/${MAX_ATTEMPTS} hỏng: ${err?.message || err} → thử lại sau 2 phút`);
              await page.waitForTimeout(120000);
            }
          }

          if (process.env.CRAWLER_DOWNLOAD_ONLY === "1") {
            console.log(`  [Chỉ tải về] Đã tải file ${downloadedFilePath}; không đẩy R2, không nạp vào database.`);
            okInfo.set(store.store_name, "chỉ tải về, chưa nạp");
            continue;
          }

          // 1. Upload lên Cloudflare R2
          await uploadFileToR2(downloadedFilePath, store.store_name, targetSaturday.isoDate);

          // 2. Tự động gửi file lên Web App API để đọc các cột và nạp vào database
          console.log(`  [Database] Đang nạp dữ liệu tồn kho vào Database qua Web App API...`);
          const ingestResult = await parseAndIngestInventoryLedgerFile(
            downloadedFilePath,
            store,
            targetSaturday.isoDate
          );

          console.log(
            `  [Database] ✅ Nạp thành công: ${ingestResult.insertedCount} dòng, cập nhật ${ingestResult.updatedSkuMasterCount} SKU, tổng tồn kho ${ingestResult.totalTonKho.toLocaleString("en-US")} units!`
          );

          okInfo.set(store.store_name, `${ingestResult.totalTonKho.toLocaleString("en-US")} units`);
        } catch (err: any) {
          console.error(`  ❌ [LỖI] Store ${store.store_name} gặp lỗi khi tải Inventory Ledger:`, err?.message || err);
          failed.add(store.store_name);
          lastError.set(store.store_name, String(err?.message || err));
        } finally {
          if (browserContext) {
            try { await browserContext.close(); } catch {}
          }
          await stopAdsPowerProfile(store.profile_id);
        }
      }
      pending = pending.filter((s) => failed.has(s.store_name));
    }

    // Báo cáo cuối: mỗi store một trạng thái (xong / lỗi).
    await sendTelegramMessage(
      formatRunReport({
        title: "Tồn kho FBA thứ 7",
        date: targetSaturday.isoDate,
        listOk: true,
        results: initialStores.map((store) => {
          const name = store.store_name;
          if (okInfo.has(name)) return { store: name, ok: true, note: okInfo.get(name) };
          return { store: name, ok: false, note: shortError(lastError.get(name) || "không xử lý được") };
        }),
        footer: failed.size > 0 ? `Chạy lại: <code>--date=${targetSaturday.isoDate} --only-missing</code>` : undefined,
      }),
    );

    if (failed.size > 0) {
      console.error(`\n❌ CÒN STORE LỖI SAU ${MAX_ROUNDS} LƯỢT (ngày ${targetSaturday.isoDate}): ${[...failed].join(", ")}`);
      process.exitCode = 1;
      return;
    }

    console.log(`\n======================================================================`);
    console.log(`🎉 HOÀN TẤT TOÀN BỘ TIẾN TRÌNH CRAWL TỒN KHO HÀNG TUẦN!`);
    console.log(`======================================================================\n`);
  } finally {
    releaseLock();
  }
}

if (require.main === module) {
  runInventoryLedgerCrawler().catch((err) => {
    console.error("FATAL ERROR IN INVENTORY LEDGER CRAWLER:", err);
    process.exit(1);
  });
}
