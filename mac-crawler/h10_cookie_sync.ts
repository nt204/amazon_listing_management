/**
 * Tự thay cookie Helium 10 khi hết hạn — chạy nền trên Mac mini (install_h10_cookie_service.sh).
 *
 * Mỗi 15 phút hỏi server cookie còn sống không. Hết hạn thì:
 *   1. Mở link xuất .xlsx của Google Sheet bằng Chrome THƯỜNG đang đăng nhập Google (`open -g`), Chrome tải về ~/Downloads.
 *   2. Lấy link Drive ở ô D7, mở tiếp để Chrome tải file cookie JSON.
 *      File cookie cất lại trong ~/Downloads, tên "<tài khoản> - <tên file trên Sheet>.json".
 *   3. Nạp lên server (POST /api/settings/helium10); server kiểm tra cookie với Helium 10 rồi mới lưu.
 *
 * Lỗi thì tự thử có hạn (AUTO_RETRY_DELAYS_MS trong h10_cookie_core.ts) rồi dừng hẳn; chạy lại khi có người bấm "Thử lại"
 * hoặc cookie trên server sống lại (nạp tay). Tin báo và nút bấm do server lo, qua bot action PPC
 * (lib/helium10-cookie-alert.ts); máy này chỉ hỏi server có lượt bấm nào không.
 * Agent R&D gặp phiên chết cũng nhờ qua đường đó (lib/helium10-refresh.ts): làm ngay, kể cả khi máy đã dừng tự thử.
 *
 * Không điều khiển Chrome bằng Playwright/CDP: Chrome chặn CDP trên profile mặc định, và Google chặn đăng nhập ở profile tự động.
 *
 * Chạy tay:  tsx h10_cookie_sync.ts --once [--account=bulk|xray] [--dry-run]
 *   nạp ngay cả khi cookie trên server còn hạn, không gửi tin; --dry-run chỉ tải và kiểm tra, không nạp
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  canAutoTry,
  cookieFileName,
  countAutoTry,
  findCookieLink,
  FRESH_COOKIE_MS,
  hasHelium10Cookies,
  markAlive,
  MAX_AUTO_ATTEMPTS,
  NEW_STATE,
  shouldAlert,
  type AccountState,
  type H10Account,
} from "./h10_cookie_core";

// Mã Google Sheet chứa link cookie chỉ để trong config.env, không ghi vào code: ai có link là lấy được phiên đăng nhập.
const ACCOUNTS: Record<H10Account, { label: string; sheetId: string }> = {
  bulk: {
    label: "H10 crawl chính",
    sheetId: process.env.H10_BULK_SHEET_ID || "",
  },
  xray: {
    label: "H10 crawl ngách theo yêu cầu",
    sheetId: process.env.H10_XRAY_SHEET_ID || "",
  },
};
const ACCOUNT_KEYS = Object.keys(ACCOUNTS) as H10Account[];

const WEB_APP_URL = (process.env.WEB_APP_URL || "").replace(/\/+$/, "");
const AUTH_TOKEN = process.env.WEB_APP_AUTH_TOKEN || "";
const TARGET_CELL = process.env.H10_SHEET_CELL || "D7";
const DOWNLOAD_DIR = process.env.H10_DOWNLOAD_DIR || join(homedir(), "Downloads");
const STATE_FILE = join(__dirname, ".h10-cookie-state.json");

const CHECK_EVERY_MS = 60 * 60_000;
const REQUEST_POLL_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text: string) => console.log(`[H10 Cookie ${new Date().toLocaleString("sv-SE")}] ${text}`);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/* ---------------------------------------------------------------- Server */

async function serverApi<T = { valid?: boolean; accountId?: string }>(path: string, payload?: unknown): Promise<T> {
  const res = await fetch(`${WEB_APP_URL}/api/settings/helium10${path}`, {
    method: payload === undefined ? "GET" : "POST",
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${AUTH_TOKEN}`, Origin: WEB_APP_URL },
    signal: AbortSignal.timeout(45_000),
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error || `Server trả HTTP ${res.status}`);
  return body;
}

/** Cookie trên server còn sống không. Báo chết thì hỏi lại lần nữa, tránh nhầm lúc mạng tới H10 chập chờn. */
async function isServerCookieAlive(account: H10Account): Promise<boolean> {
  if ((await serverApi(`?action=test&account=${account}`)).valid) return true;
  await sleep(20_000);
  return Boolean((await serverApi(`?action=test&account=${account}`)).valid);
}

/* ---------------------------------------------------------------- Chrome tải file */

/**
 * Mở link bằng Chrome và chờ file mới mà `parse` đọc được. File Chrome chưa đặt tên (.com.google.Chrome.*, khi Chrome
 * đang hỏi chỗ lưu) đã đủ nội dung nên vẫn dùng được. Đọc xong thì xoá bản Chrome tải; file cookie được saveCookieFile cất lại.
 */
async function downloadWithChrome<T>(url: string, what: string, parse: (path: string) => T | null): Promise<T> {
  const before = new Set(readdirSync(DOWNLOAD_DIR));
  const newFiles = () =>
    readdirSync(DOWNLOAD_DIR)
      .filter((name) => !before.has(name) && name !== ".DS_Store" && !name.endsWith(".crdownload"))
      .map((name) => join(DOWNLOAD_DIR, name));
  const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

  execFileSync("/usr/bin/open", ["-g", "-a", "Google Chrome", url], { timeout: 30_000 });

  const sizes = new Map<string, number>();
  const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(700);
    for (const path of newFiles()) {
      try {
        const size = statSync(path).size;
        const stable = size > 0 && sizes.get(path) === size;
        sizes.set(path, size);
        if (!stable) continue;
        const parsed = parse(path);
        if (parsed === null) continue;
        const digest = sha(path);
        await sleep(1500); // Chrome có thể vừa đổi tên file tạm thành tên thật
        for (const file of newFiles()) {
          try {
            if (sha(file) === digest) rmSync(file);
          } catch {
            // file vừa bị đổi tên/xoá
          }
        }
        return parsed;
      } catch {
        // file đang được đổi tên → vòng sau đọc lại
      }
    }
  }
  throw new Error(
    `Chrome không tải được ${what} sau ${DOWNLOAD_TIMEOUT_MS / 1000} giây. Kiểm tra Chrome trên Mac mini còn đăng nhập Google và còn quyền xem ${what}.`,
  );
}

function unzipText(path: string, entry: string): string {
  try {
    return execFileSync("/usr/bin/unzip", ["-p", path, entry], { encoding: "utf8", maxBuffer: 20_000_000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/** Cất file cookie vào Downloads (cùng tên thì ghi đè). Không cất được cũng không làm hỏng việc nạp. */
function saveCookieFile(account: H10Account, sheetLabel: string, raw: string) {
  const path = join(DOWNLOAD_DIR, cookieFileName(ACCOUNTS[account].label, sheetLabel));
  try {
    writeFileSync(path, raw, { mode: 0o600 });
    log(`${account}: đã lưu ${path}`);
  } catch (error) {
    log(`${account}: không lưu được ${path}: ${errorText(error)}`);
  }
}

async function fetchCookieFromSheet(account: H10Account): Promise<{ raw: string; label: string }> {
  const sheet = await downloadWithChrome(
    `https://docs.google.com/spreadsheets/d/${ACCOUNTS[account].sheetId}/export?format=xlsx`,
    "Google Sheet",
    (path) => {
      const xml = unzipText(path, "xl/worksheets/sheet1.xml");
      if (!xml) return null;
      return {
        sheet: xml,
        rels: unzipText(path, "xl/worksheets/_rels/sheet1.xml.rels"),
        sharedStrings: unzipText(path, "xl/sharedStrings.xml"),
      };
    },
  );
  const link = findCookieLink(sheet, TARGET_CELL);
  if (!link) throw new Error(`Không thấy link file cookie ở ô ${TARGET_CELL} trên Sheet.`);
  log(`${account}: ô ${link.cell} = ${link.label || "(không tên)"}`);

  const file = await downloadWithChrome(
    `https://drive.google.com/uc?export=download&id=${link.fileId}`,
    "file cookie trên Drive",
    (path) => {
      const raw = readFileSync(path, "utf8");
      return hasHelium10Cookies(raw) ? { raw } : null;
    },
  );
  saveCookieFile(account, link.label, file.raw);
  return { ...file, label: link.label };
}

/* ---------------------------------------------------------------- Nạp cookie */

/**
 * Server tự kiểm tra cookie với H10 rồi mới lưu. Máy này không gọi thẳng H10, để phiên chỉ được dùng từ một địa chỉ mạng.
 * Hai Sheet là hai tài khoản H10 riêng: `notSameAs` để server từ chối khi file bị lẫn sang tài khoản kia.
 */
async function syncAccount(account: H10Account, dryRun = false): Promise<string> {
  const { raw, label } = await fetchCookieFromSheet(account);
  if (dryRun) {
    log(`${account}: đọc được file cookie (${label}), --dry-run nên không nạp.`);
    return label;
  }
  try {
    await serverApi("", { cookies: raw, account, notSameAs: ACCOUNT_KEYS.find((key) => key !== account) });
  } catch (error) {
    if (!/hết hạn/.test(errorText(error))) throw error;
    throw new Error(`File trên Sheet (${label || "không tên"}) cũng đã chết. Cần nhắn bên bán đổi file mới.`);
  }
  log(`${account}: đã nạp lên server (${label}).`);
  return label;
}

/* ---------------------------------------------------------------- Trạng thái */

type State = Record<H10Account, AccountState>;

function readState(): State {
  let saved: Partial<State> = {};
  try {
    saved = JSON.parse(readFileSync(STATE_FILE, "utf8")) as Partial<State>;
  } catch {
    // chưa có file
  }
  return { bulk: { ...NEW_STATE, ...saved.bulk }, xray: { ...NEW_STATE, ...saved.xray } };
}

const state = readState();

function setState(account: H10Account, next: AccountState) {
  state[account] = next;
  writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state));
  renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
}

/* ---------------------------------------------------------------- Vòng chạy */

async function reportOk(account: H10Account) {
  if (!state[account].alerted) return;
  await serverApi("/cookie-alert", { action: "ok", account });
  setState(account, { ...state[account], alerted: false, retryUntil: undefined });
}

async function reportFailure(account: H10Account, error: string, fromButton: boolean) {
  if (!shouldAlert(state[account], fromButton)) return;
  const { attempts, nextAutoAt } = state[account];
  const note =
    nextAutoAt === null
      ? `Đã tự thử ${attempts} lần, máy dừng hẳn. Bấm Thử lại, hoặc nạp cookie tay trên NCE Hub.`
      : `Máy tự thử lại lúc ${new Date(nextAutoAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })} (đã thử ${attempts}/${MAX_AUTO_ATTEMPTS} lần).`;
  const { retryUntil } = await serverApi<{ retryUntil: number }>("/cookie-alert", {
    action: "failed", account, error, note, retried: fromButton,
  });
  setState(account, { ...state[account], alerted: true, retryUntil });
}

/** Một lần lấy + nạp cookie, báo kết quả. Không ném lỗi: dịch vụ không được chết vì một lần hỏng. */
async function trySync(account: H10Account, fromButton: boolean) {
  try {
    const { lastSyncAt } = state[account];
    if (!fromButton && lastSyncAt && Date.now() - lastSyncAt < FRESH_COOKIE_MS) {
      throw new Error("Cookie vừa nạp chưa tới 1 tiếng đã chết lại. File trên Sheet có thể đang bị đăng xuất.");
    }
    log(`${account}: lấy cookie mới từ Sheet (${fromButton ? "bấm Thử lại" : `tự thử lần ${state[account].attempts}`})...`);
    await syncAccount(account);
    setState(account, { ...state[account], lastSyncAt: Date.now() });
    await reportOk(account).catch((error) => log(`Không báo được kết quả: ${errorText(error)}`));
  } catch (error) {
    log(`${account}: LỖI ${errorText(error)}`);
    await reportFailure(account, errorText(error), fromButton).catch((e) => log(`Không gửi được tin lỗi: ${errorText(e)}`));
  }
}

/** Agent R&D đang chờ kết quả này nên luôn báo về server; nhắn Telegram hay không do server quyết. */
async function syncForAgent(account: H10Account) {
  let file = "", error = "";
  try {
    log(`${account}: lấy cookie mới từ Sheet (agent R&D nhờ)...`);
    file = await syncAccount(account);
    setState(account, { ...state[account], lastSyncAt: Date.now() });
  } catch (e) {
    error = errorText(e);
    log(`${account}: LỖI ${error}`);
  }
  try {
    const { retryUntil, sent } = await serverApi<{ retryUntil: number; sent: boolean }>("/cookie-alert", { action: "agent-done", account, error, file });
    if (!error) setState(account, { ...state[account], alerted: false, retryUntil: undefined });
    else if (sent) setState(account, { ...state[account], alerted: true, retryUntil });
  } catch (e) {
    log(`Không báo được kết quả cho agent: ${errorText(e)}`);
  }
}

async function checkAccount(account: H10Account) {
  let alive: boolean;
  try {
    alive = await isServerCookieAlive(account);
  } catch (error) {
    log(`${account}: không hỏi được server, lượt sau hỏi lại: ${errorText(error)}`);
    return;
  }
  if (alive) {
    await reportOk(account).catch((error) => log(`Không báo được kết quả: ${errorText(error)}`));
    if (state[account].attempts > 0) setState(account, { ...markAlive(state[account], Date.now()), alerted: state[account].alerted });
    return;
  }
  if (!canAutoTry(state[account], Date.now())) return;
  setState(account, countAutoTry(state[account], Date.now()));
  await trySync(account, false);
}

async function serve(): Promise<never> {
  log(`Bắt đầu: server ${WEB_APP_URL}, tự thử tối đa ${MAX_AUTO_ATTEMPTS} lần mỗi đợt lỗi`);
  let nextCheckAt = 0;
  for (; ;) {
    if (Date.now() >= nextCheckAt) {
      for (const account of ACCOUNT_KEYS) await checkAccount(account);
      nextCheckAt = Date.now() + CHECK_EVERY_MS;
    }
    try {
      const { accounts, agent = [] } = await serverApi<{ accounts: H10Account[]; agent?: H10Account[] }>("/cookie-alert", { action: "take-retries" });
      for (const account of accounts) await trySync(account, true);
      for (const account of agent) await syncForAgent(account);
    } catch (error) {
      log(`Không hỏi được lượt nhờ nạp lại: ${errorText(error)}`);
    }
    await sleep(REQUEST_POLL_MS);
  }
}

async function main() {
  if (!WEB_APP_URL || !AUTH_TOKEN) throw new Error("Thiếu WEB_APP_URL / WEB_APP_AUTH_TOKEN trong config.env.");
  if (ACCOUNT_KEYS.some((key) => !ACCOUNTS[key].sheetId)) throw new Error("Thiếu H10_BULK_SHEET_ID / H10_XRAY_SHEET_ID trong config.env.");
  const args = process.argv.slice(2);
  if (!args.includes("--once")) return serve();

  const only = args.find((arg) => arg.startsWith("--account="))?.split("=")[1];
  if (only && !ACCOUNT_KEYS.includes(only as H10Account)) throw new Error(`Tài khoản không hợp lệ: ${only}`);
  for (const account of only ? [only as H10Account] : ACCOUNT_KEYS) await syncAccount(account, args.includes("--dry-run"));
}

main().catch((error) => {
  console.error("[H10 Cookie] LỖI:", error);
  process.exit(1);
});
