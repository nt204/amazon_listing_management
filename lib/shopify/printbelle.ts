import "server-only";
import { getDatabaseClient } from "@/lib/db";
import { parseCostCode } from "./import-parse";
import { listShopifyStores } from "./shopify-db";

const DEFAULT_BASE_URL = "https://fulfillment.printbelle.com/prod_api";
const BY = "printbelle-api";
const HOURLY_DAYS = 30;
const FULL_DAYS = 365;
/** Printbelle API giới hạn mỗi lần query tối đa 6 tháng → chia khúc 150 ngày cho an toàn. */
const CHUNK_DAYS = 150;
const PAGE_SIZE = 100;
const MAX_ATTEMPTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PrintbelleAccount {
  label: string;
  email: string;
  password: string;
}

interface PrintbelleOrder {
  orderNo?: string;
  orderId?: string;
  totalPrice?: number | null;
  basePrice?: number | null;
  logisticsCost?: number | null;
  discountFee?: number | null;
  cancelRefundFee?: number | null;
  payStatus?: number;
  orderStatus?: number;
  createTime?: string;
}

export interface PrintbelleSyncResult {
  account: string;
  fetched: number;
  saved: number;
  cancelled: number;
  skippedManual: number;
  unmatched: string[];
}

function loadPrintbelleAccounts(): PrintbelleAccount[] {
  const raw = process.env.PRINTBELLE_ACCOUNTS?.trim();
  if (raw) {
    const parsed = JSON.parse(raw) as Array<{ label?: string; email?: string; password?: string }>;
    if (!Array.isArray(parsed)) throw new Error("PRINTBELLE_ACCOUNTS phải là mảng JSON.");
    return parsed
      .filter((a) => a && typeof a.email === "string" && a.email.trim() && typeof a.password === "string" && a.password)
      .map((a) => ({ label: (a.label || a.email!).trim(), email: a.email!.trim(), password: a.password! }));
  }
  const email = process.env.PRINTBELLE_EMAIL?.trim();
  const password = process.env.PRINTBELLE_PASSWORD;
  if (email && password) return [{ label: email, email, password }];
  return [];
}

/** Định dạng YYYY-MM-DDTHH:mm:ss+0800 theo chuẩn API Printbelle. */
function formatPbTime(date: Date): string {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19)}+0800`;
}

function buildDateChunks(now: Date, totalDays: number): { begin: string; end: string }[] {
  const chunks: { begin: string; end: string }[] = [];
  let cursorEnd = now;
  let remaining = totalDays;
  while (remaining > 0) {
    const span = Math.min(remaining, CHUNK_DAYS);
    const cursorBegin = new Date(cursorEnd.getTime() - span * DAY_MS);
    chunks.push({ begin: formatPbTime(cursorBegin), end: formatPbTime(cursorEnd) });
    cursorEnd = new Date(cursorBegin.getTime() - 1000);
    remaining -= span;
  }
  return chunks.reverse();
}

async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await res.json().catch(() => null)) as { code?: number; msg?: string | null; data?: T } | null;
      if (res.ok && data?.code === 200 && data.data !== undefined) return data.data;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= MAX_ATTEMPTS) {
        throw new Error(`HTTP ${res.status} / code ${data?.code ?? "?"}: ${data?.msg || "Printbelle API error"}`);
      }
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
  }
}

async function authenticate(baseUrl: string, account: PrintbelleAccount): Promise<string> {
  const data = await postJson<{ access_token?: string }>(`${baseUrl}/api/auth/v1/token`, {
    email: account.email,
    password: account.password,
  });
  if (!data.access_token) throw new Error(`Printbelle (${account.label}): không nhận được access_token.`);
  return data.access_token;
}

async function fetchOrders(baseUrl: string, token: string, begin: string, end: string): Promise<PrintbelleOrder[]> {
  const all: PrintbelleOrder[] = [];
  let pageNum = 1;
  let total = Infinity;
  while (all.length < total) {
    const page = await postJson<{ total?: number; list?: PrintbelleOrder[] }>(
      `${baseUrl}/api/orders/v2/all`,
      { createBeginTime: begin, createEndTime: end, pageSize: PAGE_SIZE, pageNum },
      { "PB-ACCESS-TOKEN": token },
    );
    const list = page.list ?? [];
    total = page.total ?? list.length;
    all.push(...list);
    if (list.length < PAGE_SIZE) break;
    pageNum += 1;
  }
  return all;
}

function chunkArray<T>(items: T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function syncAccount(baseUrl: string, account: PrintbelleAccount, full: boolean): Promise<PrintbelleSyncResult> {
  const token = await authenticate(baseUrl, account);
  const chunks = buildDateChunks(new Date(), full ? FULL_DAYS : HOURLY_DAYS);
  const orders: PrintbelleOrder[] = [];
  for (const c of chunks) orders.push(...(await fetchOrders(baseUrl, token, c.begin, c.end)));

  const stores = await listShopifyStores();
  const storeByPrefix = new Map(
    stores.filter((s) => s.orderPrefix).map((s) => [s.orderPrefix!.trim().toLowerCase(), s]),
  );
  const prefixes = [...storeByPrefix.keys()];

  type CostEntry = { storeId: number; orderCode: string; rawCode: string; isReship: boolean; cost: number; cancelled: boolean };
  const byKey = new Map<string, CostEntry>();
  const unmatched: string[] = [];

  for (const o of orders) {
    const rawOrderId = String(o.orderId ?? "").trim();
    if (!rawOrderId) continue;
    const parsed = parseCostCode(rawOrderId);
    if (!parsed) {
      const stripped = rawOrderId.replace(/^#/, "").toLowerCase();
      if (prefixes.some((p) => stripped.startsWith(p))) unmatched.push(rawOrderId);
      continue;
    }
    const prefix = parsed.orderCode.replace(/-?\d+$/, "");
    const store = storeByPrefix.get(prefix);
    if (!store) continue;

    const cancelled = o.orderStatus === -2;
    const netPrice = Number(o.totalPrice ?? 0) - Number(o.cancelRefundFee ?? 0);
    if (!cancelled && (!Number.isFinite(netPrice) || netPrice < 0)) continue;

    byKey.set(`${store.id}|${parsed.rawCode}`, {
      storeId: store.id,
      orderCode: parsed.orderCode,
      rawCode: parsed.rawCode,
      isReship: parsed.isReship,
      cost: Math.max(0, Math.round(netPrice * 100) / 100),
      cancelled,
    });
  }

  const sql = await getDatabaseClient();
  let saved = 0;
  let cancelledCount = 0;
  let skippedManual = 0;

  const byStore = new Map<number, CostEntry[]>();
  for (const entry of byKey.values()) {
    const list = byStore.get(entry.storeId) ?? [];
    list.push(entry);
    byStore.set(entry.storeId, list);
  }

  for (const [storeId, entries] of byStore) {
    await sql.begin(async (transaction) => {
      const tx = transaction as unknown as typeof sql;
      await tx`SELECT pg_advisory_xact_lock(hashtext('printbelle-sync'), ${storeId})`;
      const allRawCodes = entries.map((e) => e.rawCode);
      const manualRows = await tx<{ raw_code: string }[]>`
        SELECT raw_code FROM shopify_base_costs
        WHERE store_id = ${storeId} AND raw_code = ANY(${allRawCodes}::text[]) AND updated_by IS DISTINCT FROM ${BY}
      `;
      const manualSet = new Set(manualRows.map((r) => r.raw_code));

      const toDeleteCancelled = entries.filter((e) => e.cancelled && !manualSet.has(e.rawCode)).map((e) => e.rawCode);
      if (toDeleteCancelled.length > 0) {
        const deleted = await tx<{ id: string }[]>`
          DELETE FROM shopify_base_costs
          WHERE store_id = ${storeId} AND raw_code = ANY(${toDeleteCancelled}::text[]) AND updated_by = ${BY}
          RETURNING id::text
        `;
        cancelledCount += deleted.length;
      }

      const active = entries.filter((e) => !e.cancelled && !manualSet.has(e.rawCode));
      skippedManual += entries.filter((e) => manualSet.has(e.rawCode)).length;
      if (active.length > 0) {
        const activeCodes = active.map((e) => e.rawCode);
        await tx`
          DELETE FROM shopify_base_costs
          WHERE store_id = ${storeId} AND raw_code = ANY(${activeCodes}::text[]) AND updated_by = ${BY}
        `;
        for (const part of chunkArray(active)) {
          await tx`INSERT INTO shopify_base_costs ${tx(
            part.map((e) => ({
              store_id: e.storeId,
              order_code: e.orderCode,
              raw_code: e.rawCode,
              is_reship: e.isReship,
              cost: e.cost,
              updated_by: BY,
            })),
          )}`;
        }
        saved += active.length;
      }
    });
  }

  return {
    account: account.label,
    fetched: orders.length,
    saved,
    cancelled: cancelledCount,
    skippedManual,
    unmatched: [...new Set(unmatched)],
  };
}

/** Đồng bộ base cost từ mọi tài khoản Printbelle cấu hình trong PRINTBELLE_ACCOUNTS. */
export async function syncPrintbelleCosts({ full = false } = {}) {
  const results: PrintbelleSyncResult[] = [];
  const errors: string[] = [];
  let accounts: PrintbelleAccount[];
  try {
    accounts = loadPrintbelleAccounts();
  } catch (error) {
    return { results, errors: [`Printbelle config: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (accounts.length === 0) return { results, errors };

  const baseUrl = (process.env.PRINTBELLE_API_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  for (const account of accounts) {
    try {
      results.push(await syncAccount(baseUrl, account, full));
    } catch (error) {
      errors.push(`Printbelle (${account.label}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { results, errors };
}
