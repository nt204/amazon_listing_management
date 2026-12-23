import "server-only";
import { getDatabaseClient } from "@/lib/db";
import { connectShopify } from "./api-client";
import { mapOrder, mapTransaction, matchFileTransactions, type FileTransaction } from "./api-map";
import { normalizeOrderCode } from "./import-parse";
import { assertStorePrefix, listShopifyStores, saveOrders, saveTransactions } from "./shopify-db";
import type { ShopifyStore } from "./types";

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;
const BY = "shopify-api";
/** Lấy lùi 1 ngày so với lần trước để không sót đơn đổi đúng lúc đang đồng bộ. */
const DAY_MS = 24 * 60 * 60 * 1000;
const OVERLAP_MS = DAY_MS;
/** Giao dịch lùi 30 ngày: trạng thái chuyển tiền về ngân hàng còn đổi sau ngày thu. */
const TXN_OVERLAP_MS = 30 * DAY_MS;

async function syncStore(store: ShopifyStore, shopDomain: string, full: boolean) {
  const sql = await getDatabaseClient();
  const startedAt = new Date();
  const [{ last }] = await sql<{ last: Date | null }[]>`SELECT last_synced_at AS last FROM shopify_stores WHERE id = ${store.id}`;
  const api = await connectShopify(shopDomain);
  const since = (overlap: number) => (full || !last ? null : new Date(last.getTime() - overlap));
  const txnSince = since(TXN_OVERLAP_MS);
  const timeZone = await api.timeZone();
  // Giao dịch lấy trước đơn: đơn phát sinh giữa chừng vẫn được tra tên ở bước orderNames
  const rawTxns = (await api.transactions(txnSince)).filter((t) => !t.test && t.type !== "payout");
  const payoutDates = new Map((await api.payouts(txnSince && new Date(txnSince.getTime() - DAY_MS))).map((p) => [p.id, p.date]));
  const rawOrders = (await api.orders(since(OVERLAP_MS))).filter((o) => !o.test);

  const names = new Map(rawOrders.map((o) => [o.legacyResourceId, o.name]));
  const unknown = [...new Set(rawTxns.flatMap((t) => (t.source_order_id ? [String(t.source_order_id)] : [])))].filter((id) => !names.has(id));
  for (const o of await api.orderNames(unknown)) names.set(o.legacyResourceId, o.name);
  const codes = new Map([...names].flatMap(([id, name]) => {
    const code = normalizeOrderCode(name);
    return code ? [[id, code] as const] : [];
  }));

  const orders = rawOrders.map((o) => mapOrder(o, timeZone));
  const txns = rawTxns.map((t) => mapTransaction(t, timeZone, codes, payoutDates));
  assertStorePrefix(store, [...orders.map((o) => o.orderCode), ...txns.map((t) => t.orderCode)]);

  return sql.begin(async (transaction) => {
    const tx = transaction as unknown as Sql;
    await tx`SELECT pg_advisory_xact_lock(hashtext('shopify-sync'), ${store.id})`;
    const files = await tx<FileTransaction[]>`
      SELECT id::text AS id, to_char(txn_at, 'YYYY-MM-DD HH24:MI') AS at, order_code AS "orderCode",
        amount::float8 AS amount, fee::float8 AS fee, net::float8 AS net
      FROM shopify_transactions WHERE store_id = ${store.id} AND source = 'file' ORDER BY id`;
    const { matched, unmatched } = matchFileTransactions(files, txns);
    // Đổi khóa thay vì xóa: giữ loại thẻ và tiền gốc mà API không trả về
    for (const m of matched) await tx`UPDATE shopify_transactions SET txn_key = ${m.key}, source = 'api' WHERE id = ${m.id}`;
    await saveOrders(tx, store.id, orders, BY);
    await saveTransactions(tx, store.id, txns, BY, "api");
    await tx`UPDATE shopify_stores SET last_synced_at = ${startedAt} WHERE id = ${store.id}`;
    return { store: store.name, orders: orders.length, transactions: txns.length, matchedFile: matched.length, unmatchedFile: unmatched };
  });
}

/** Đồng bộ mọi store có shop_domain. Một store lỗi không chặn store khác. */
export async function syncShopify({ full = false } = {}) {
  const results: Awaited<ReturnType<typeof syncStore>>[] = [];
  const errors: string[] = [];
  for (const store of await listShopifyStores()) {
    if (!store.shopDomain) continue;
    try {
      results.push(await syncStore(store, store.shopDomain, full));
    } catch (error) {
      errors.push(`${store.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { results, errors };
}
