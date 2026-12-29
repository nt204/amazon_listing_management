import { chromium, type Browser, type Cookie } from "playwright-core";
import { existsSync } from "node:fs";
import { getAppSetting, setAppSetting } from "@/lib/db";
import type { RawKeywordMetric } from "@/lib/keyword-research";

export interface Helium10Config {
  cookies?: string;
  updatedAt?: string;
  status?: "configured" | "expired" | "not_configured" | "invalid";
  lastTestedAt?: string;
  lastErrorMessage?: string;
  plan?: string;
  email?: string;
  accountId?: string;
}

/**
 * Mỗi việc dùng một tài khoản Helium 10 riêng:
 * - "bulk": đồng bộ Search Volume / rank hàng loạt trên server (app setting `helium10_config`).
 * - "single": nút "Crawl H10" theo 1 ASIN (app setting `helium10_single_config`). Không lấy phiên "bulk" thay.
 * - "xray": tài khoản riêng cho Xray sales con trong Yêu cầu quét (app setting `helium10_xray_config`).
 */
export type Helium10Account = "bulk" | "single" | "xray";

const ACCOUNT_STORAGE: Record<Helium10Account, { settingKey: string; file: string; env: string }> = {
  bulk: { settingKey: "helium10_config", file: "helium10-cookies.json", env: "HELIUM10_COOKIES" },
  single: { settingKey: "helium10_single_config", file: "helium10-single-cookies.json", env: "HELIUM10_SINGLE_COOKIES" },
  xray: { settingKey: "helium10_xray_config", file: "helium10-xray-cookies.json", env: "HELIUM10_XRAY_COOKIES" },
};

export interface Helium10MiningOptions {
  /** Phiên Helium 10 dùng cho lượt này (mặc định "bulk"). */
  account?: Helium10Account;
  asin?: string;
  asins?: string[];
  keyword?: string;
  marketplace?: "US" | "UK" | "DE" | "JP" | "CA";
  limit?: number;
  headless?: boolean;
  timeoutMs?: number;
  /** Bỏ qua fallback Playwright, ném thẳng lỗi API gốc (job nền: tránh mở Chromium và giữ lỗi 401 để dừng đúng). */
  directApiOnly?: boolean;
  /** Có lượt Cerebro cho ASIN này tạo sau mốc này → đọc lại kết quả đó, không tạo lượt mới (không tốn lượt H10). */
  reuseSearchSince?: Date;
}

export interface Helium10KeywordItem {
  keyword: string;
  asin?: string | null;
  search_volume: number | null;
  iq_score: number | null;
  cpc: number | null;
  organic_rank: number | null;
  sponsored_rank: number | null;
  competing_products: number | null;
  cpr: number | null;
  title_density: number | null;
  search_volume_trend?: number | null;
  // --- Trường thêm cho Nghiên cứu ngách (Cerebro trả sẵn) ---
  /** Keyword Sales: lượt bán/tháng từ keyword. */
  keyword_sales?: number | null;
  cpc_low?: number | null;
  cpc_high?: number | null;
  sponsored_asins?: number | null;
  organic_page?: number | null;
  sponsored_page?: number | null;
  /** Thời điểm H10 ghi nhận rank (ISO). */
  organic_scraped_at?: string | null;
  sponsored_scraped_at?: string | null;
  /** ASIN đang giữ badge Amazon's Choice cho keyword. */
  amazon_choice_asin?: string | null;
}

export interface Helium10MiningResult {
  source: "helium10_live";
  query: string;
  type: "asin" | "keyword";
  marketplace: string;
  fetchedAt: string;
  totalResults: number;
  asinMetadata?: {
    brand?: string;
    title?: string;
    sales?: number;
    bsr?: number;
    price?: number;
    imageUrl?: string;
  };
  keywords: Helium10KeywordItem[];
  rawMetrics: RawKeywordMetric[];
  /** true = đọc lại lượt Cerebro có sẵn, không tốn lượt. */
  reusedSearch?: boolean;
}

const MARKETPLACE_ID_MAP: Record<string, string> = {
  US: "ATVPDKIKX0DER",
  UK: "A1F83G8C2ARO7P",
  DE: "A1PA6795UKMFR9",
  JP: "A1VC38T7YXB528",
  CA: "A2EUQ1WTGCTBG2",
};

function sanitizeHelium10Cookie(raw: Partial<Cookie> & Record<string, unknown>): Cookie {
  const name = String(raw.name || "").trim();
  const value = String(raw.value || "").trim();
  let domain = String(raw.domain || ".helium10.com").trim();

  if (!domain.includes("helium10")) {
    domain = ".helium10.com";
  }

  let sameSite: "Strict" | "Lax" | "None" = "Lax";
  const rawSameSite = String(raw.sameSite || "").toLowerCase();
  if (rawSameSite.includes("strict")) sameSite = "Strict";
  else if (rawSameSite.includes("none")) sameSite = "None";

  let expires = -1;
  if (typeof raw.expires === "number" && Number.isFinite(raw.expires) && raw.expires > 0) {
    expires = Math.floor(raw.expires);
  } else if (typeof raw.expirationDate === "number" && Number.isFinite(raw.expirationDate)) {
    expires = Math.floor(raw.expirationDate);
  }

  return {
    name,
    value,
    domain,
    path: String(raw.path || "/"),
    expires,
    httpOnly: Boolean(raw.httpOnly),
    secure: Boolean(raw.secure),
    sameSite,
  };
}

export function parseHelium10Cookies(rawCookiesInput?: string): Cookie[] {
  const cookies: Cookie[] = [];
  if (!rawCookiesInput?.trim()) return cookies;

  const trimmed = rawCookiesInput.trim();

  // 1. Try parsing JSON format (either direct Array or { url, cookies: [...] } or { cookies: [...] })
  try {
    const parsed = JSON.parse(trimmed);
    const candidateList = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.cookies) ? parsed.cookies : null);

    if (Array.isArray(candidateList)) {
      for (const item of candidateList) {
        if (item && item.name && (item.value !== undefined && item.value !== null)) {
          cookies.push(sanitizeHelium10Cookie(item));
        }
      }
      if (cookies.length > 0) return cookies;
    }
  } catch {
    // Fall back to header parsing
  }

  // 2. Fall back to Cookie Header format (name=val; name2=val2; ...)
  if (cookies.length === 0 && trimmed.includes("=")) {
    const pairs = trimmed.split(";");
    for (const pair of pairs) {
      const idx = pair.indexOf("=");
      if (idx > 0) {
        const name = pair.substring(0, idx).trim();
        const value = pair.substring(idx + 1).trim();
        if (name && value) {
          cookies.push(
            sanitizeHelium10Cookie({
              name,
              value,
              domain: ".helium10.com",
            }),
          );
        }
      }
    }
  }

  return cookies;
}

export function buildHelium10CookieHeader(cookies: Cookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

export async function getHelium10PlaywrightConfig(account: Helium10Account = "bulk"): Promise<Helium10Config> {
  if (account === "single") return getHelium10SingleConfig();
  if (account === "xray") return getHelium10XrayConfig();
  return getHelium10BulkConfig();
}

async function getHelium10XrayConfig(): Promise<Helium10Config> {
  const storage = ACCOUNT_STORAGE.xray;
  try {
    const setting = await getAppSetting<Helium10Config>(storage.settingKey);
    if (setting?.cookies?.trim()) return setting;
  } catch {}

  const envCookie = process.env[storage.env]?.trim();
  if (envCookie) {
    return { cookies: envCookie, updatedAt: new Date().toISOString(), status: "configured" };
  }

  try {
    const { readFileSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fallbackFile = join(process.cwd(), "config", storage.file);
    if (existsSync(fallbackFile)) {
      const raw = readFileSync(fallbackFile, "utf8");
      if (raw.trim()) {
        return { cookies: raw.trim(), updatedAt: new Date().toISOString(), status: "configured" };
      }
    }
  } catch {}

  return { status: "not_configured" };
}

async function getHelium10BulkConfig(): Promise<Helium10Config> {
  // 1. Check PostgreSQL app_settings
  try {
    const setting = await getAppSetting<Helium10Config>("helium10_config");
    if (setting?.cookies?.trim()) {
      return setting;
    }
  } catch {}

  // 2. Check Environment Variable
  const envCookie = process.env.HELIUM10_COOKIES?.trim();
  if (envCookie) {
    return {
      cookies: envCookie,
      updatedAt: new Date().toISOString(),
      status: "configured",
    };
  }

  // 3. Check persistent file fallback (config/helium10-cookies.json or local Downloads)
  try {
    const { readFileSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fallbackFile = join(process.cwd(), "config", "helium10-cookies.json");
    if (existsSync(fallbackFile)) {
      const raw = readFileSync(fallbackFile, "utf8");
      if (raw.trim()) {
        return {
          cookies: raw.trim(),
          updatedAt: new Date().toISOString(),
          status: "configured",
          plan: "Helium 10 Diamond",
          accountId: "1547806313",
        };
      }
    }
  } catch {}

  return {
    status: "not_configured",
  };
}

/**
 * Phiên crawl lẻ: lấy bản mới nhất giữa app setting và file config/helium10-single-cookies.json
 * (đăng nhập chạy trên Mac rồi chép file lên server, nên file trên server có thể mới hơn setting trong DB server).
 */
async function getHelium10SingleConfig(): Promise<Helium10Config> {
  const { settingKey, file, env } = ACCOUNT_STORAGE.single;
  const candidates: Helium10Config[] = [];
  try {
    const setting = await getAppSetting<Helium10Config>(settingKey);
    if (setting?.cookies?.trim()) candidates.push(setting);
  } catch {}
  try {
    const { readFileSync, existsSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const path = join(process.cwd(), "config", file);
    if (existsSync(path)) {
      const raw = readFileSync(path, "utf8").trim();
      if (raw) {
        candidates.push({ cookies: raw, updatedAt: statSync(path).mtime.toISOString(), status: "configured" });
      }
    }
  } catch {}
  const envCookie = process.env[env]?.trim();
  if (envCookie) candidates.push({ cookies: envCookie, updatedAt: new Date(0).toISOString(), status: "configured" });

  if (!candidates.length) return { status: "not_configured" };
  return candidates.reduce((best, c) =>
    Date.parse(c.updatedAt || "") > Date.parse(best.updatedAt || "") ? c : best,
  );
}

/** Đúng chuỗi UA lúc đăng nhập (scripts/open-h10-interactive-login-window.ts): gọi bằng UA khác thì H10 xoá phiên. */
export const HELIUM10_SESSION_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Ghép Set-Cookie H10 trả về vào danh sách cookie đang lưu (theo tên + domain). */
export function mergeHelium10SetCookies(cookies: Cookie[], setCookies: string[], host = "members.helium10.com"): Cookie[] {
  const merged = cookies.map((c) => ({ ...c }));
  for (const line of setCookies) {
    const [pair, ...attrs] = line.split(";").map((part) => part.trim());
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    const attr = new Map(
      attrs.map((a) => {
        const i = a.indexOf("=");
        return [(i < 0 ? a : a.slice(0, i)).toLowerCase(), i < 0 ? "" : a.slice(i + 1)] as const;
      }),
    );
    const domain = attr.get("domain") || host;
    let expires = -1;
    if (attr.has("max-age")) expires = Math.floor(Date.now() / 1000) + Number(attr.get("max-age"));
    else if (attr.get("expires")) expires = Math.floor(Date.parse(attr.get("expires")!) / 1000);
    const bare = (d: string) => d.replace(/^\./, "");
    const idx = merged.findIndex((c) => c.name === name && bare(c.domain) === bare(domain));
    const next: Cookie = {
      name,
      value,
      domain: idx >= 0 ? merged[idx].domain : domain,
      path: attr.get("path") || (idx >= 0 ? merged[idx].path : "/"),
      expires: Number.isFinite(expires) ? expires : -1,
      httpOnly: attr.has("httponly"),
      secure: attr.has("secure"),
      sameSite: idx >= 0 ? merged[idx].sameSite : "Lax",
    };
    if (idx >= 0) merged[idx] = next;
    else merged.push(next);
  }
  return merged;
}

/**
 * Giữ phiên H10 sống: gọi site/token (không tốn lượt Cerebro) bằng cookie đang lưu, H10 trả cookie mới
 * (_identity "Remember Me" được gia hạn thêm 30 ngày mỗi lần dùng) → lưu lại vào app setting + file.
 * 401/403 → phiên đã bị H10 đăng xuất: KHÔNG ghi đè cookie, trả về ok=false để báo đăng nhập lại.
 */
export async function refreshHelium10Session(account: Helium10Account = "single"): Promise<{
  ok: boolean;
  status: number | null;
  identityExpiresAt?: string;
  error?: string;
}> {
  const config = await getHelium10PlaywrightConfig(account);
  const cookies = parseHelium10Cookies(config.cookies);
  if (!cookies.length) return { ok: false, status: null, error: "Chưa có cookie" };
  let res: Response;
  try {
    res = await fetch("https://members.helium10.com/api/v1/site/token", {
      headers: {
        Cookie: buildHelium10CookieHeader(cookies),
        "User-Agent": HELIUM10_SESSION_UA,
        Accept: "application/json, text/plain, */*",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    return { ok: false, status: null, error: error instanceof Error ? error.message : String(error) };
  }
  if (!res.ok) return { ok: false, status: res.status, error: `site/token ${res.status}` };

  const setCookies = res.headers.getSetCookie();
  const merged = mergeHelium10SetCookies(cookies, setCookies);
  const identity = merged.find((c) => c.name === "_identity");
  const identityExpiresAt = identity && identity.expires > 0 ? new Date(identity.expires * 1000).toISOString() : undefined;
  if (!setCookies.length) return { ok: true, status: res.status, identityExpiresAt };

  const raw = JSON.stringify(merged, null, 2);
  const now = new Date().toISOString();
  const storage = ACCOUNT_STORAGE[account];
  try {
    await setAppSetting(storage.settingKey, {
      ...config,
      cookies: raw,
      updatedAt: now,
      lastTestedAt: now,
      status: "configured",
    } as unknown as Record<string, unknown>);
  } catch {}
  try {
    const { writeFileSync, mkdirSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "config");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, storage.file), raw, "utf8");
  } catch {}
  return { ok: true, status: res.status, identityExpiresAt };
}

/**
 * Validates Helium 10 cookies against live authenticated APIs.
 */
export async function validateHelium10Session(rawCookiesInput?: string): Promise<{
  valid: boolean;
  plan?: string;
  email?: string;
  accountId?: string;
  error?: string;
}> {
  const cookies = parseHelium10Cookies(rawCookiesInput);
  if (cookies.length === 0) {
    return { valid: false, error: "Định dạng cookie không hợp lệ. Vui lòng tải lên file Cookie JSON hợp lệ của Helium 10." };
  }

  const cookieHeader = buildHelium10CookieHeader(cookies);

  try {
    const siteTokenRes = await fetch("https://members.helium10.com/api/v1/site/token", {
      headers: {
        Cookie: cookieHeader,
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        "X-Requested-With": "XMLHttpRequest",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (siteTokenRes.status === 401 || siteTokenRes.status === 403) {
      return {
        valid: false,
        error: "Cookie Helium 10 đã hết hạn hoặc không có quyền truy cập. Vui lòng tải lên file Cookie mới.",
      };
    }

    const tokenJson = await siteTokenRes.json().catch(() => null);
    const token = tokenJson?.data?.token;
    const accountId = String(tokenJson?.data?.account?.id || tokenJson?.data?.user?.id || "");

    // Also fetch sales estimator to check subscription plan
    const salesRes = await fetch(
      "https://members.helium10.com/black-box/sales-estimator?asin=B0D1XD1ZV3&marketplace=ATVPDKIKX0DER",
      {
        headers: {
          Cookie: cookieHeader,
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
        },
        signal: AbortSignal.timeout(8000),
      },
    );

    const salesJson = await salesRes.json().catch(() => null);
    const rawPlan = salesJson?.userData?.plan || "Diamond";
    const plan = rawPlan.includes("diamond") ? "Helium 10 Diamond" : rawPlan;

    if (token) {
      return {
        valid: true,
        plan,
        accountId: accountId || undefined,
      };
    }

    return {
      valid: false,
      error: "Không thể xác thực với Helium 10 API. Vui lòng kiểm tra lại file Cookie.",
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Lỗi kết nối tới Helium 10.",
    };
  }
}

export async function saveHelium10PlaywrightCookies(
  rawCookies: string,
  account: Helium10Account = "bulk",
  /** Từ chối nếu cookie thuộc tài khoản H10 đang dùng ở mục này (tránh nạp nhầm file của mục khác). */
  notSameAs?: Helium10Account,
): Promise<Helium10Config> {
  const storage = ACCOUNT_STORAGE[account];
  const parsed = parseHelium10Cookies(rawCookies);
  if (parsed.length === 0) {
    throw new Error(
      "Định dạng Cookie không hợp lệ. Vui lòng tải lên file JSON Cookie từ Helium 10."
    );
  }

  const check = await validateHelium10Session(rawCookies);
  if (!check.valid) {
    throw new Error(check.error || "Cookie Helium 10 không hợp lệ hoặc đã hết hạn.");
  }
  if (notSameAs && check.accountId && check.accountId === (await getHelium10PlaywrightConfig(notSameAs)).accountId) {
    throw new Error("File cookie này thuộc tài khoản Helium 10 của mục khác, không nạp để tránh nhầm.");
  }

  const config: Helium10Config = {
    cookies: rawCookies.trim(),
    updatedAt: new Date().toISOString(),
    status: "configured",
    lastTestedAt: new Date().toISOString(),
    plan: check.plan || "Helium 10 Diamond",
    accountId: check.accountId,
  };

  try {
    await setAppSetting(storage.settingKey, config as unknown as Record<string, unknown>);
  } catch (err) {
    console.warn("Could not save to PostgreSQL app_settings:", err);
  }

  // Also write to config/<file>.json for filesystem persistence fallback
  try {
    const { writeFileSync, mkdirSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "config");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, storage.file), rawCookies.trim(), "utf8");
  } catch {}

  return config;
}

/**
 * Gets authentication tokens (site token + Pacvue bearer token) from Helium 10.
 */
export async function getHelium10ApiTokens(cookieHeader: string, accountIdHint?: string) {
  const url = accountIdHint
    ? `https://members.helium10.com/api/v1/site/token?accountId=${accountIdHint}`
    : "https://members.helium10.com/api/v1/site/token";

  const res = await fetch(url, {
    headers: {
      Cookie: cookieHeader,
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "X-Requested-With": "XMLHttpRequest",
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    throw new Error(`Helium 10 site token request failed with status ${res.status}`);
  }

  const json = await res.json();
  const token = json?.data?.token;
  const pacvueToken = json?.data?.pacvueToken;
  const accountId = String(json?.data?.account?.id || json?.data?.user?.id || accountIdHint || "");

  if (!token || !pacvueToken) {
    throw new Error("Không thể trích xuất token API Helium 10 từ phiên đăng nhập.");
  }

  return { token, pacvueToken, accountId };
}

/** Giây Unix (chuỗi hoặc số) → ISO; trống/không hợp lệ → null. */
function unixToIso(value: unknown): string | null {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

/**
 * Direct REST API implementation of Cerebro Reverse ASIN (Server-ready, Headless, Blazing Fast).
 */
async function fetchCerebroDirectApi(
  asin: string,
  cookieHeader: string,
  marketplaceCode: string,
  limit: number,
  accountIdHint?: string,
  allAsins?: string[],
  reuseSince?: Date,
): Promise<{
  keywords: Helium10KeywordItem[];
  asinMetadata?: Helium10MiningResult["asinMetadata"];
  reusedSearch: boolean;
}> {
  const { token, pacvueToken, accountId } = await getHelium10ApiTokens(cookieHeader, accountIdHint);
  const mpId = MARKETPLACE_ID_MAP[marketplaceCode] || MARKETPLACE_ID_MAP.US;

  // Endpoint search/single chỉ tìm MỘT ASIN (productId) — productIds gửi kèm bị H10 bỏ qua (đã kiểm 2026-11-25:
  // lượt "5 ASIN" chỉ có dòng của ASIN đầu, currentAsin = ASIN đầu). Muốn đủ từng ASIN thì mỗi ASIN một lượt.
  const primaryAsin = (asin || allAsins?.[0] || "").trim().toUpperCase();

  // 1. Fetch ASIN metadata concurrently
  const [salesRes, calcRes] = await Promise.all([
    fetch(
      `https://members.helium10.com/black-box/sales-estimator?asin=${encodeURIComponent(primaryAsin)}&marketplace=${mpId}`,
      {
        headers: {
          Cookie: cookieHeader,
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
        },
        signal: AbortSignal.timeout(8000),
      },
    ).catch(() => null),
    fetch(
      `https://members.helium10.com/extension/calculator-v2?asin=${encodeURIComponent(primaryAsin)}&marketplace=${mpId}`,
      {
        headers: {
          Cookie: cookieHeader,
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
        },
        signal: AbortSignal.timeout(8000),
      },
    ).catch(() => null),
  ]);

  const salesData = salesRes && salesRes.ok ? await salesRes.json().catch(() => null) : null;
  const calcData = calcRes && calcRes.ok ? await calcRes.json().catch(() => null) : null;

  let mainBsr: number | undefined = undefined;
  if (calcData?.bsrList && typeof calcData.bsrList === "object") {
    const bsrValues = Object.values(calcData.bsrList) as number[];
    if (bsrValues.length > 0) mainBsr = bsrValues[bsrValues.length - 1];
  }

  const asinMetadata: Helium10MiningResult["asinMetadata"] = {
    brand: calcData?.brand || undefined,
    title: calcData?.title || undefined,
    sales: typeof salesData?.last30DaysSales === "number" ? salesData.last30DaysSales : undefined,
    bsr: mainBsr,
    price: calcData?.price || calcData?.listPrice || undefined,
    imageUrl: calcData?.imageUrl || undefined,
  };

  // 2a. Đã có lượt Cerebro cho ASIN này (job trước / người dùng H10 tự tìm) sau mốc reuseSince → đọc lại, không tốn lượt
  let searchId: string | number | undefined;
  let reusedSearch = false;
  if (reuseSince) {
    try {
      const prevRes = await fetch(
        `https://h10api.pacvue.com/rta/cerebro/v1/search/single/previous-searches?accountId=${accountId}&marketplace=${mpId}&productId=${encodeURIComponent(primaryAsin)}`,
        {
          headers: {
            authorization: "Bearer " + token,
            "x-pacvue-token": "Bearer " + pacvueToken,
            referer: `https://members.helium10.com/cerebro-new?accountId=${accountId}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(15000),
        },
      );
      if (prevRes.ok) {
        const prev = (await prevRes.json())?.data;
        const createdAtMs = Number(prev?.createdAt) * 1000;
        if (prev?.id && String(prev.productId || "").toUpperCase() === primaryAsin && createdAtMs >= reuseSince.getTime()) {
          searchId = prev.id;
          reusedSearch = true;
          if (prev.title && !asinMetadata.title) asinMetadata.title = prev.title;
          if (prev.imageUrl && !asinMetadata.imageUrl) asinMetadata.imageUrl = prev.imageUrl;
        }
      }
    } catch {}
  }

  // 2b. POST tạo lượt Cerebro mới (tốn 1 lượt)
  if (!searchId) {
    const createSearchUrl = `https://h10api.pacvue.com/rta/cerebro/v1/amazon/search/single?accountId=${accountId}`;
    const createRes = await fetch(createSearchUrl, {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "x-pacvue-token": "Bearer " + pacvueToken,
        referer: `https://members.helium10.com/cerebro-new?accountId=${accountId}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        productId: primaryAsin,
        productIds: [primaryAsin],
        marketplace: mpId,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => "");
      throw new Error(`Cerebro search creation failed (${createRes.status}): ${errText.slice(0, 200)}`);
    }

    const createJson = await createRes.json();
    searchId = createJson?.data?.id;
    if (!searchId) {
      throw new Error("Không nhận được searchId từ Helium 10 Cerebro.");
    }

    if (createJson.data.title && !asinMetadata.title) asinMetadata.title = createJson.data.title;
    if (createJson.data.imageUrl && !asinMetadata.imageUrl) asinMetadata.imageUrl = createJson.data.imageUrl;
  }

  // 3. Poll and retrieve keyword table data
  let tableData: any[] = [];
  const pageSize = Math.min(Math.max(limit, 50), 1000);

  for (let attempt = 1; attempt <= 12; attempt++) {
    const dataUrl = `https://h10api.pacvue.com/rta/cerebro/v1/amazon/search/single/${searchId}/data?accountId=${accountId}&include-all=0&include-any=1&page=1&per_page=${pageSize}&sort=default`;
    const dataRes = await fetch(dataUrl, {
      headers: {
        authorization: "Bearer " + token,
        "x-pacvue-token": "Bearer " + pacvueToken,
        referer: `https://members.helium10.com/cerebro-new/find-by-product/amazon/view/${searchId}?accountId=${accountId}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (dataRes.ok) {
      const dataJson = await dataRes.json();
      if (Array.isArray(dataJson?.data?.tableData) && dataJson.data.tableData.length > 0) {
        tableData = dataJson.data.tableData;
        break;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  if (tableData.length === 0) {
    throw new Error("Không có từ khóa nào được trả về từ Helium 10 Cerebro cho ASIN này.");
  }

  tableData = await fetchRemainingPages(tableData, pageSize, limit, async (page) => {
    const res = await fetch(
      `https://h10api.pacvue.com/rta/cerebro/v1/amazon/search/single/${searchId}/data?accountId=${accountId}&include-all=0&include-any=1&page=${page}&per_page=${pageSize}&sort=default`,
      {
        headers: {
          authorization: "Bearer " + token,
          "x-pacvue-token": "Bearer " + pacvueToken,
          referer: `https://members.helium10.com/cerebro-new/find-by-product/amazon/view/${searchId}?accountId=${accountId}`,
          accept: "application/json",
        },
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!res.ok) return null;
    const json = await res.json();
    return Array.isArray(json?.data?.tableData) ? json.data.tableData : null;
  });

  const keywords: Helium10KeywordItem[] = tableData.slice(0, limit).map((row) => {
    const rawVolume = typeof row.impressionExact30 === "number" ? row.impressionExact30 : (typeof row.searchVolume === "number" ? row.searchVolume : null);
    // Cerebro trả CPC theo cent (85 = $0.85, đã đối chiếu giao diện H10 01/12/2026) — luôn chia 100
    const rawCpc = typeof row.cpc === "number" ? row.cpc / 100 : null;
    const currentAsin = row.currentAsin || row.asin || null;

    return {
      keyword: String(row.phrase || row.keyword || "").trim(),
      asin: currentAsin ? String(currentAsin).trim().toUpperCase() : null,
      search_volume: rawVolume,
      iq_score: typeof row.iq === "number" ? Math.round(row.iq) : (typeof row.iq_score === "number" ? Math.round(row.iq_score) : null),
      cpc: rawCpc,
      organic_rank: typeof row.organicPosition === "number" ? row.organicPosition : (typeof row.organic_rank === "number" ? row.organic_rank : null),
      sponsored_rank: typeof row.sponsoredPosition === "number" ? row.sponsoredPosition : null,
      competing_products: typeof row.resultsNumber === "number" ? row.resultsNumber : null,
      cpr: typeof row.newCprExact === "number" ? Math.round(row.newCprExact) : null,
      title_density: typeof row.exactTitleMatchProductsCount === "number" ? row.exactTitleMatchProductsCount : null,
      search_volume_trend: typeof row.searchVolumeTrend30 === "number" ? row.searchVolumeTrend30 : null,
      keyword_sales: typeof row.monthlySales === "number" ? row.monthlySales : null,
      cpc_low: typeof row.lowCpc === "number" ? row.lowCpc / 100 : null,
      cpc_high: typeof row.highCpc === "number" ? row.highCpc / 100 : null,
      sponsored_asins: typeof row.sponsoredAsins === "number" ? row.sponsoredAsins : null,
      organic_page: typeof row.organicPage === "number" ? row.organicPage : null,
      sponsored_page: typeof row.sponsoredPage === "number" ? row.sponsoredPage : null,
      organic_scraped_at: unixToIso(row.organicScrapedAt),
      sponsored_scraped_at: unixToIso(row.sponsoredScrapedAt),
      amazon_choice_asin: typeof row.amazonChoice === "string" && row.amazonChoice ? row.amazonChoice : null,
    };
  }).filter((k) => k.keyword.length > 0);

  return { keywords, asinMetadata, reusedSearch };
}

/**
 * Đọc tiếp các trang 2..n của một lượt Cerebro/Magnet đã tạo. H10 tính lượt khi TẠO search, đọc thêm trang không tốn lượt
 * → trước đây chỉ đọc trang 1 (Cerebro 1.000 dòng cho cả 10 ASIN, Magnet 200) là bỏ phí phần lớn keyword.
 * Dừng khi trang thiếu dòng, rỗng, lỗi, lặp lại trang trước (API bỏ qua tham số page) hoặc đủ maxRows.
 */
async function fetchRemainingPages(
  firstPage: any[],
  pageSize: number,
  maxRows: number,
  fetchPage: (page: number) => Promise<any[] | null>,
): Promise<any[]> {
  const rows = [...firstPage];
  let last = firstPage;
  for (let page = 2; rows.length < maxRows && last.length >= pageSize && page <= 50; page++) {
    let next: any[] | null = null;
    try {
      next = await fetchPage(page);
    } catch {
      next = null;
    }
    if (!next || next.length === 0) break;
    const firstKey = (row: any) => String(row?.phrase || row?.keyword || "");
    if (firstKey(next[0]) === firstKey(last[0])) break;
    rows.push(...next);
    last = next;
  }
  return rows.slice(0, maxRows);
}

/**
 * Direct REST API implementation of Magnet Seed Keyword (Server-ready, Headless, Blazing Fast).
 */
async function fetchMagnetDirectApi(
  keyword: string,
  cookieHeader: string,
  marketplaceCode: string,
  limit: number,
  accountIdHint?: string,
): Promise<{ keywords: Helium10KeywordItem[] }> {
  const { token, pacvueToken, accountId } = await getHelium10ApiTokens(cookieHeader, accountIdHint);
  const mpId = MARKETPLACE_ID_MAP[marketplaceCode] || MARKETPLACE_ID_MAP.US;

  // 1. POST create Magnet search
  const createSearchUrl = `https://h10api.pacvue.com/rta/magnet/v1/amazon/search/single?accountId=${accountId}`;
  const createRes = await fetch(createSearchUrl, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "x-pacvue-token": "Bearer " + pacvueToken,
      referer: `https://members.helium10.com/magnet?accountId=${accountId}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      keyword,
      marketplace: mpId,
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Magnet search creation failed (${createRes.status}): ${errText.slice(0, 200)}`);
  }

  const createJson = await createRes.json();
  const searchId = createJson?.data?.id;
  if (!searchId) {
    throw new Error("Không nhận được searchId từ Helium 10 Magnet.");
  }

  // 2. Poll and retrieve keyword table data
  let tableData: any[] = [];
  let seedKeywordData: any = null;
  const pageSize = Math.min(Math.max(limit, 50), 200);

  for (let attempt = 1; attempt <= 15; attempt++) {
    const dataUrl = `https://h10api.pacvue.com/rta/magnet/v1/amazon/search/single/${searchId}/results?accountId=${accountId}&page=1&per_page=${pageSize}`;
    const dataRes = await fetch(dataUrl, {
      headers: {
        authorization: "Bearer " + token,
        "x-pacvue-token": "Bearer " + pacvueToken,
        referer: `https://members.helium10.com/magnet/search/single/${searchId}?accountId=${accountId}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(20000),
    });

    if (dataRes.ok) {
      const dataJson = await dataRes.json();
      seedKeywordData = dataJson?.data?.seedKeyword || dataJson?.data?.seedKeywordData || seedKeywordData;
      if (Array.isArray(dataJson?.data?.tableData) && dataJson.data.tableData.length > 0) {
        tableData = dataJson.data.tableData;
        break;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  if (tableData.length > 0) {
    tableData = await fetchRemainingPages(tableData, pageSize, limit, async (page) => {
      const res = await fetch(
        `https://h10api.pacvue.com/rta/magnet/v1/amazon/search/single/${searchId}/results?accountId=${accountId}&page=${page}&per_page=${pageSize}`,
        {
          headers: {
            authorization: "Bearer " + token,
            "x-pacvue-token": "Bearer " + pacvueToken,
            referer: `https://members.helium10.com/magnet/search/single/${searchId}?accountId=${accountId}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(20000),
        },
      );
      if (!res.ok) return null;
      const json = await res.json();
      return Array.isArray(json?.data?.tableData) ? json.data.tableData : null;
    });
  }

  const rowsToProcess: any[] = [];
  if (seedKeywordData && (seedKeywordData.phrase || seedKeywordData.keyword)) {
    rowsToProcess.push(seedKeywordData);
  }
  rowsToProcess.push(...tableData);

  if (rowsToProcess.length === 0) {
    throw new Error("Không có từ khóa nào được trả về từ Helium 10 Magnet cho cụm từ khóa này.");
  }

  const keywords: Helium10KeywordItem[] = rowsToProcess.slice(0, limit).map((row) => {
    const rawVolume = typeof row.impressionExact30 === "number" ? row.impressionExact30 : (typeof row.searchVolume === "number" ? row.searchVolume : null);
    const rawCpc = typeof row.cpc === "number" ? (row.cpc > 50 ? row.cpc / 100 : row.cpc) : null;

    return {
      keyword: String(row.phrase || row.keyword || "").trim(),
      search_volume: rawVolume,
      iq_score: typeof row.iq === "number" ? Math.round(row.iq) : null,
      cpc: rawCpc,
      organic_rank: typeof row.position === "number" ? row.position : null,
      sponsored_rank: null,
      competing_products: typeof row.resultsNumber === "number" ? row.resultsNumber : null,
      cpr: typeof row.newCprExact === "number" ? Math.round(row.newCprExact) : null,
      title_density: typeof row.exactTitleMatchProductsCount === "number" ? row.exactTitleMatchProductsCount : null,
      search_volume_trend: typeof row.searchVolumeTrend30 === "number" ? row.searchVolumeTrend30 : null,
    };
  }).filter((k) => k.keyword.length > 0);

  return { keywords };
}

/**
 * Finds Chromium executable path across macOS and Linux servers.
 */
function resolveChromiumExecutablePath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH && existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }

  const candidatePaths = [
    // macOS
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    // Linux VPS / Debian / Ubuntu / Docker
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    // Playwright installed binaries on Linux VPS
    "/root/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome",
    "/root/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome",
  ];

  // Also check dynamic home cache for Playwright
  try {
    const { globSync } = require("node:fs");
    // fallback check if glob exists
  } catch {}

  for (const p of candidatePaths) {
    if (existsSync(p)) return p;
  }

  return undefined;
}

/**
 * Main Helium 10 Keyword Mining entry point.
 * Uses Direct REST API by default (100% headless, server-friendly, 1.5s execution),
 * and falls back to Playwright if needed.
 */
export async function mineHelium10Keywords(
  options: Helium10MiningOptions
): Promise<Helium10MiningResult> {
  const asinsList = Array.isArray(options.asins) ? options.asins.filter(Boolean) : [];
  const query = (
    asinsList.length > 0 ? asinsList[0] : (options.asin || options.keyword || "")
  ).trim();
  const searchType: "asin" | "keyword" =
    asinsList.length > 0 || options.asin || /^B[A-Z0-9]{9}$/i.test(query) ? "asin" : "keyword";
  const marketplace = options.marketplace || "US";
  const limit = options.limit || 500;

  if (!query) {
    throw new Error("Vui lòng cung cấp ASIN hoặc Seed Keyword để đào từ khóa Helium 10.");
  }

  const config = await getHelium10PlaywrightConfig(options.account);
  if (!config.cookies) {
    throw new Error(
      options.account === "single"
        ? "Chưa có phiên Helium 10 cho Crawl H10 lẻ. Chạy đăng nhập tài khoản crawl lẻ trên Mac (npm run h10:login)."
        : "Chưa cấu hình Cookie Helium 10. Vui lòng bấm 'Cấu hình Cookie H10' ở góc trên để dán Cookie đăng nhập Helium 10."
    );
  }

  const cookies = parseHelium10Cookies(config.cookies);
  if (cookies.length === 0) {
    throw new Error(
      "Cookie Helium 10 không khả dụng hoặc đã hỏng. Vui lòng cập nhật Cookie trong phần Cấu hình Cookie."
    );
  }

  const cookieHeader = buildHelium10CookieHeader(cookies);

  // --- STRATEGY 1: Pure Direct Authenticated REST API (Primary, Blazing Fast & Server-Ready) ---
  try {
    if (searchType === "asin") {
      const apiResult = await fetchCerebroDirectApi(
        query,
        cookieHeader,
        marketplace,
        limit,
        config.accountId,
        asinsList.length > 0 ? asinsList : undefined,
        options.reuseSearchSince,
      );

      const rawMetrics: RawKeywordMetric[] = apiResult.keywords.map((k) => ({
        keyword: k.keyword,
        searchVolume: k.search_volume ?? undefined,
        relevance: k.iq_score ? Math.min(100, Math.max(10, Math.round(k.iq_score / 100))) : undefined,
        cpc: k.cpc ?? undefined,
        source: "helium10" as const,
      }));

      return {
        source: "helium10_live",
        query,
        type: "asin",
        marketplace,
        fetchedAt: new Date().toISOString(),
        totalResults: apiResult.keywords.length,
        asinMetadata: apiResult.asinMetadata,
        keywords: apiResult.keywords,
        rawMetrics,
        reusedSearch: apiResult.reusedSearch,
      };
    } else {
      const apiResult = await fetchMagnetDirectApi(
        query,
        cookieHeader,
        marketplace,
        limit,
        config.accountId,
      );

      const rawMetrics: RawKeywordMetric[] = apiResult.keywords.map((k) => ({
        keyword: k.keyword,
        searchVolume: k.search_volume ?? undefined,
        relevance: k.iq_score ? Math.min(100, Math.max(10, Math.round(k.iq_score / 100))) : undefined,
        cpc: k.cpc ?? undefined,
        source: "helium10" as const,
      }));

      return {
        source: "helium10_live",
        query,
        type: "keyword",
        marketplace,
        fetchedAt: new Date().toISOString(),
        totalResults: apiResult.keywords.length,
        keywords: apiResult.keywords,
        rawMetrics,
      };
    }
  } catch (directApiErr) {
    if (options.directApiOnly) throw directApiErr;
    console.warn("[Helium 10] Direct API attempt failed, trying browser automation fallback:", directApiErr);
  }

  // --- STRATEGY 2: Playwright Headless Browser Fallback ---
  let browser: Browser | null = null;
  let extractedKeywords: Helium10KeywordItem[] = [];
  let asinMetadata: Helium10MiningResult["asinMetadata"] = undefined;

  try {
    const executablePath = resolveChromiumExecutablePath();
    browser = await chromium.launch({
      headless: options.headless ?? true,
      executablePath,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-web-security",
        "--disable-blink-features=AutomationControlled",
      ],
    });

    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      viewport: { width: 1440, height: 900 },
    });

    await context.addCookies(cookies);
    const page = await context.newPage();

    let interceptedKeywordsList: unknown[] = [];

    page.on("response", async (response) => {
      const url = response.url();
      if (
        (url.includes("cerebro") || url.includes("magnet") || url.includes("pacvue.com")) &&
        !url.includes(".js") &&
        !url.includes(".css") &&
        !url.includes(".png")
      ) {
        try {
          const json = await response.json();
          const seed = json?.data?.seedKeyword || json?.data?.seedKeywordData;
          const list =
            json?.data?.tableData ||
            json?.data?.items ||
            json?.data?.list ||
            json?.keywords ||
            (Array.isArray(json?.data) ? json.data : []);

          const combined: unknown[] = [];
          if (seed && typeof seed === "object") combined.push(seed);
          if (Array.isArray(list)) combined.push(...list);

          if (combined.length > 0) {
            interceptedKeywordsList = combined;
          }
        } catch {}
      }
    });

    const targetUrl = "https://members.helium10.com/cerebro-new";
    await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs || 35000,
    });

    await page.waitForTimeout(4000);

    const currentUrl = page.url();
    if (currentUrl.includes("/user/signin") || currentUrl.includes("/login")) {
      throw new Error(
        "Cookie Helium 10 đã hết hạn hoặc chưa đăng nhập. Vui lòng bấm 'Cấu hình Cookie H10' để dán Cookie mới."
      );
    }

    // Wait up to 10 seconds for intercepted keywords
    for (let i = 0; i < 10; i++) {
      if (interceptedKeywordsList.length > 0) break;
      await page.waitForTimeout(1000);
    }

    if (interceptedKeywordsList.length > 0) {
      extractedKeywords = interceptedKeywordsList.slice(0, limit).map((row: any) => ({
        keyword: String(row.phrase || row.keyword || "").trim(),
        asin: (row.currentAsin || row.asin) ? String(row.currentAsin || row.asin).trim().toUpperCase() : null,
        search_volume: typeof row.impressionExact30 === "number" ? row.impressionExact30 : (typeof row.searchVolume === "number" ? row.searchVolume : null),
        iq_score: typeof row.iq === "number" ? Math.round(row.iq) : null,
        cpc: typeof row.cpc === "number" ? (row.cpc > 50 ? row.cpc / 100 : row.cpc) : null,
        organic_rank: typeof row.organicPosition === "number" ? row.organicPosition : (typeof row.position === "number" ? row.position : null),
        sponsored_rank: typeof row.sponsoredPosition === "number" ? row.sponsoredPosition : null,
        competing_products: typeof row.resultsNumber === "number" ? row.resultsNumber : null,
        cpr: typeof row.newCprExact === "number" ? Math.round(row.newCprExact) : null,
        title_density: typeof row.exactTitleMatchProductsCount === "number" ? row.exactTitleMatchProductsCount : null,
        search_volume_trend: typeof row.searchVolumeTrend30 === "number" ? row.searchVolumeTrend30 : null,
      })).filter((k) => k.keyword.length > 0);
    }

    await context.close();
  } catch (err) {
    console.error("[Helium 10] Fallback error:", err);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  if (extractedKeywords.length === 0) {
    throw new Error(
      "Không thể lấy dữ liệu từ Helium 10 Cerebro/Magnet. Vui lòng kiểm tra lại Cookie đăng nhập Helium 10 bằng cách bấm 'Cài đặt Cookie H10'."
    );
  }

  const rawMetrics: RawKeywordMetric[] = extractedKeywords.map((k) => ({
    keyword: k.keyword,
    searchVolume: k.search_volume ?? undefined,
    relevance: k.iq_score ? Math.min(100, Math.max(10, Math.round(k.iq_score / 100))) : undefined,
    cpc: k.cpc ?? undefined,
    source: "helium10" as const,
  }));

  return {
    source: "helium10_live",
    query,
    type: searchType,
    marketplace,
    fetchedAt: new Date().toISOString(),
    totalResults: extractedKeywords.length,
    asinMetadata,
    keywords: extractedKeywords,
    rawMetrics,
  };
}
