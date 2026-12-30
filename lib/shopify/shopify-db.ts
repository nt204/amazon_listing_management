import "server-only";

import ExcelJS from "exceljs";
import { ApiError } from "@/lib/api-guard";
import { parseCsv } from "@/lib/csv";
import { getDatabaseClient } from "@/lib/db";
import { buildDays, buildFeeRows, buildSkuRows, type AdsInput, type CostInput, type LineInput, type SkuMapInput, type TxnInput } from "./calc";
import {
  detectTable, parseAds, parseBaseCosts, parseOrders, parseSkuMap, parseTransactions,
  type ParsedAds, type ParsedCost, type ParsedOrder, type ParsedSku, type ParsedTransaction, type Table, type TableKind,
} from "./import-parse";
import type { ShopifyDailyData, ShopifyFeeRow, ShopifySkuRow, ShopifyStore } from "./types";

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;

export async function listShopifyStores(): Promise<ShopifyStore[]> {
  const sql = await getDatabaseClient();
  return sql<ShopifyStore[]>`SELECT id, name, order_prefix AS "orderPrefix", shop_domain AS "shopDomain",
    last_synced_at IS NOT NULL AS synced, cardinality(meta_ad_accounts) > 0 AS "adsSynced" FROM shopify_stores ORDER BY id`;
}

async function requireStore(storeId: number) {
  const store = (await listShopifyStores()).find((s) => s.id === storeId);
  if (!store) throw new ApiError("Không tìm thấy store Shopify.", 400);
  return store;
}

// ----------------- ĐỌC + TÍNH -----------------

export interface RangeFilter {
  storeId?: number;
  startDate?: string;
  endDate?: string;
}

/**
 * Base cost nhập ở Shopify + giá xưởng đã nhập bên Accounting FBM (đọc thẳng, không chép). Mã đơn FBM nhận theo order_prefix của store.
 * Hàng gốc và hàng gửi lại xét riêng: phần nào Shopify đã nhập thì bỏ dòng FBM cùng phần đó để không trừ hai lần.
 * Đơn xưởng hủy / hoàn 100% tính 0 đồng như bên FBM.
 */
const allBaseCosts = (sql: Sql) => sql`(
  SELECT b.id::text AS id, b.store_id, b.order_code, b.raw_code, b.is_reship, b.cost, 'Shopify' AS source,
    CASE WHEN b.updated_by = 'printbelle-api' THEN 'Printbelle' ELSE NULL END AS factory, FALSE AS cancelled
  FROM shopify_base_costs b
  UNION ALL
  SELECT 'fbm-' || f.order_id, f.store_id, f.order_code, f.order_id, f.is_reship,
    CASE WHEN f.cancelled THEN 0 ELSE f.total_fee END, 'FBM', f.factory_sup, f.cancelled
  FROM (
    SELECT s.id AS store_id, c.order_id, c.total_fee, c.factory_sup, c.order_code, lower(c.order_id) <> c.order_code AS is_reship,
      accounting_fbm_cost_excluded(c.factory_status) AS cancelled
    FROM (
      SELECT order_id, total_fee, factory_sup, factory_status,
        lower(regexp_replace(regexp_replace(order_id, '^(RS-)+', '', 'i'), '([0-9])R[0-9]+$', '\\1', 'i')) AS order_code
      FROM accounting_fbm_order_costs WHERE order_id ~* '^(RS-)*[a-z]+-?[0-9]+(R[0-9]+)?$'
    ) c
    JOIN shopify_stores s ON s.order_prefix <> '' AND regexp_replace(c.order_code, '-?[0-9]+$', '') = s.order_prefix
  ) f
  WHERE NOT EXISTS (
    SELECT 1 FROM shopify_base_costs b WHERE b.store_id = f.store_id AND b.order_code = f.order_code AND b.is_reship = f.is_reship
  )
)`;

async function loadRange(filter: RangeFilter) {
  const sql = await getDatabaseClient();
  const storeId = filter.storeId ?? null;
  const start = filter.startDate || "1900-01-01";
  const end = filter.endDate || "2999-12-31";
  // Đơn đầu tiên được xét trên toàn bộ giao dịch, không chỉ trong khoảng ngày đang xem
  const txns = await sql<TxnInput[]>`
    SELECT * FROM (
      SELECT id::text AS id, store_id AS "storeId", to_char(txn_at, 'YYYY-MM-DD') AS date, type,
        COALESCE(order_code, '') AS "orderCode", amount::float8 AS amount, fee::float8 AS fee, net::float8 AS net,
        (type = 'charge' AND order_code IS NOT NULL
          AND ROW_NUMBER() OVER (PARTITION BY store_id, order_code, type ORDER BY txn_at, id) = 1) AS "isFirstCharge"
      FROM shopify_transactions
      WHERE (${storeId}::int IS NULL OR store_id = ${storeId}::int)
    ) t
    WHERE date BETWEEN ${start} AND ${end}
    ORDER BY date DESC, id::bigint DESC
  `;
  const codes = [...new Set(txns.map((t) => t.orderCode).filter(Boolean))];
  const [lines, costs, ads, skuMap] = await Promise.all([
    sql<LineInput[]>`
      SELECT store_id AS "storeId", order_code AS "orderCode", COALESCE(sku, '') AS sku, quantity,
        unit_price::float8 AS "unitPrice", is_tip AS "isTip"
      FROM shopify_order_lines WHERE order_code = ANY(${codes}::text[]) ORDER BY store_id, order_code, line_no
    `,
    sql<CostInput[]>`
      SELECT store_id AS "storeId", order_code AS "orderCode", cost::float8 AS cost, factory
      FROM ${allBaseCosts(sql)} c WHERE order_code = ANY(${codes}::text[])
    `,
    sql<AdsInput[]>`
      SELECT store_id AS "storeId", day::text AS date, campaign, spend::float8 AS spend, revenue::float8 AS revenue FROM shopify_ads_daily
      WHERE day BETWEEN ${start}::date AND ${end}::date AND (${storeId}::int IS NULL OR store_id = ${storeId}::int)
    `,
    sql<SkuMapInput[]>`
      SELECT store_id AS "storeId", sku, COALESCE(mockup, '') AS mockup, COALESCE(pic_mkt, '') AS "picMkt" FROM shopify_sku_map
    `,
  ]);
  return { lines, ads, skuMap, rows: buildFeeRows(txns, lines, costs, skuMap) };
}

/** Số liệu từng ngày của mọi store (vài trăm dòng/năm): Dashboard và Tổng hợp tự lọc, cộng ở trình duyệt. */
export async function getShopifyDaily(): Promise<ShopifyDailyData> {
  const [stores, { rows, ads }] = await Promise.all([listShopifyStores(), loadRange({})]);
  return { stores, days: buildDays(rows, ads), latestDate: rows.reduce((max, r) => (r.date > max ? r.date : max), "") };
}

export async function getShopifySkuReport(filter: RangeFilter): Promise<ShopifySkuRow[]> {
  const { rows, lines, ads, skuMap } = await loadRange(filter);
  return buildSkuRows(rows, lines, ads, skuMap);
}

export interface PageFilter extends RangeFilter {
  search?: string;
  page: number;
  limit: number;
}
export interface PageResult<T> {
  rows: T[];
  total: number;
}

export async function listShopifyFees(filter: PageFilter & { missingOnly?: boolean }): Promise<PageResult<ShopifyFeeRow>> {
  const { rows } = await loadRange(filter);
  const q = filter.search?.trim().replace(/^#/, "").toLowerCase();
  const matched = rows.filter(
    (r) =>
      (!filter.missingOnly || r.missingCost) &&
      (!q || r.orderCode.includes(q) || r.type.includes(q) || [...r.skus, ...r.picMkt, ...r.sup].some((s) => s.toLowerCase().includes(q))),
  );
  const from = (filter.page - 1) * filter.limit;
  return { rows: matched.slice(from, from + filter.limit), total: matched.length };
}

export type RawTab = "orders" | "transactions" | "ads" | "basecost" | "skumap";
type RawRow = Record<string, string | number | boolean | null>;

export async function listShopifyRaw(tab: RawTab, filter: PageFilter): Promise<PageResult<RawRow>> {
  const sql = await getDatabaseClient();
  const store = filter.storeId ? sql`AND x.store_id = ${filter.storeId}` : sql``;
  const q = filter.search?.trim().replace(/^#/, "");
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const page = sql`LIMIT ${filter.limit} OFFSET ${(filter.page - 1) * filter.limit}`;
  const between = (column: ReturnType<Sql>) =>
    sql`${filter.startDate ? sql`AND ${column} >= ${filter.startDate}::date` : sql``}
        ${filter.endDate ? sql`AND ${column} < ${filter.endDate}::date + 1` : sql``}`;

  let rows: (RawRow & { full_count?: number })[];
  if (tab === "orders") {
    rows = await sql`
      SELECT x.store_id, s.name AS store, x.order_code, to_char(x.ordered_at, 'YYYY-MM-DD HH24:MI') AS at,
        x.financial_status, x.fulfillment_status, x.currency, x.subtotal::float8, x.shipping::float8, x.taxes::float8,
        x.discount::float8, x.total::float8, x.refunded::float8,
        (SELECT string_agg(COALESCE(l.sku, l.title) || CASE WHEN l.quantity > 1 THEN ' ×' || l.quantity ELSE '' END, ', ' ORDER BY l.line_no)
          FROM shopify_order_lines l WHERE l.store_id = x.store_id AND l.order_code = x.order_code) AS items,
        COUNT(*) OVER ()::int AS full_count
      FROM shopify_orders x JOIN shopify_stores s ON s.id = x.store_id
      WHERE TRUE ${store} ${between(sql`x.ordered_at`)}
        ${like ? sql`AND (x.order_code ILIKE ${like} OR EXISTS (
          SELECT 1 FROM shopify_order_lines l WHERE l.store_id = x.store_id AND l.order_code = x.order_code
            AND (l.sku ILIKE ${like} OR l.title ILIKE ${like})))` : sql``}
      ORDER BY x.ordered_at DESC, x.order_code DESC ${page}`;
  } else if (tab === "transactions") {
    rows = await sql`
      SELECT x.id::text, s.name AS store, to_char(x.txn_at, 'YYYY-MM-DD HH24:MI') AS at, x.type, x.order_code, x.card_brand,
        x.payout_status, x.payout_date::text, x.amount::float8, x.fee::float8, x.net::float8, x.currency,
        x.presentment_amount::float8, x.presentment_currency, COUNT(*) OVER ()::int AS full_count
      FROM shopify_transactions x JOIN shopify_stores s ON s.id = x.store_id
      WHERE TRUE ${store} ${between(sql`x.txn_at`)}
        ${like ? sql`AND (x.order_code ILIKE ${like} OR x.type ILIKE ${like})` : sql``}
      ORDER BY x.txn_at DESC, x.id DESC ${page}`;
  } else if (tab === "ads") {
    rows = await sql`
      SELECT x.id::text, s.name AS store, x.day::text AS at, x.campaign, x.spend::float8, x.revenue::float8, x.source, COUNT(*) OVER ()::int AS full_count
      FROM shopify_ads_daily x JOIN shopify_stores s ON s.id = x.store_id
      WHERE TRUE ${store} ${between(sql`x.day`)} ${like ? sql`AND x.campaign ILIKE ${like}` : sql``}
      ORDER BY x.day DESC, x.spend DESC, x.id ${page}`;
  } else if (tab === "basecost") {
    rows = await sql`
      SELECT x.id, s.name AS store, x.source, x.factory, x.cancelled, x.raw_code, x.order_code, x.is_reship, x.cost::float8,
        to_char((SELECT MIN(t.txn_at) FROM shopify_transactions t
          WHERE t.store_id = x.store_id AND t.order_code = x.order_code AND t.type = 'charge'), 'YYYY-MM-DD') AS charged_on,
        COUNT(*) OVER ()::int AS full_count
      FROM ${allBaseCosts(sql)} x JOIN shopify_stores s ON s.id = x.store_id
      WHERE TRUE ${store} ${like ? sql`AND x.raw_code ILIKE ${like}` : sql``}
      ORDER BY x.order_code DESC, x.id ${page}`;
  } else {
    rows = await sql`
      SELECT x.id::text, s.name AS store, x.sku, x.mockup, x.pic_mkt, x.pic_idea, COUNT(*) OVER ()::int AS full_count
      FROM shopify_sku_map x JOIN shopify_stores s ON s.id = x.store_id
      WHERE TRUE ${store} ${like ? sql`AND (x.sku ILIKE ${like} OR x.pic_mkt ILIKE ${like} OR x.mockup ILIKE ${like})` : sql``}
      ORDER BY x.sku ${page}`;
  }
  return { total: rows[0]?.full_count ?? 0, rows: rows.map(({ full_count: _count, ...row }) => row as RawRow) };
}

// ----------------- NẠP DỮ LIỆU -----------------

async function readTables(file: File): Promise<Table[]> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name)) return [parseCsv(buffer.toString("utf8"))];
  if (!/\.xlsx$/i.test(file.name)) throw new ApiError("Chỉ nhận file .csv hoặc .xlsx.", 400);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new ApiError("Không đọc được file Excel này.", 400);
  }
  return workbook.worksheets.map((sheet) => {
    const table: Table = [];
    const plain = (cell: ExcelJS.Cell): Table[number][number] => {
      const v = cell.value;
      if (v == null || typeof v !== "object" || v instanceof Date) return v as Table[number][number];
      if ("result" in v || "formula" in v || "sharedFormula" in v) {
        const result = (v as { result?: unknown }).result;
        return result == null || (typeof result === "object" && !(result instanceof Date)) ? null : (result as string);
      }
      return cell.text;
    };
    // Chỉ đọc hết sheet khi tiêu đề là loại cần nạp (tab tính toán của sheet kế toán có hơn 40.000 dòng)
    const header: Table[number] = [];
    sheet.getRow(1).eachCell((cell, col) => { header[col - 1] = plain(cell); });
    table.push(header);
    if (!detectTable(table)) return table;
    sheet.eachRow((row, n) => {
      if (n === 1) return;
      const cells: Table[number] = [];
      row.eachCell((cell, col) => { if (!cell.isMerged || cell.master === cell) cells[col - 1] = plain(cell); });
      table.push(cells);
    });
    return table;
  });
}

function chunk<T>(items: T[], size = 500): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/**
 * "YYYY-MM-DD HH:MM" (giờ store) → chuỗi UTC để cột TIMESTAMP giữ nguyên giờ đó. Không gắn "Z" thì postgres.js
 * hiểu là giờ của máy chạy server và lùi 7 tiếng trên máy đặt giờ VN → giao dịch sát nửa đêm rơi sang ngày khác.
 */
const wallClock = (v: string) => `${v.replace(" ", "T")}:00Z`;

export async function saveOrders(sql: Sql, storeId: number, orders: ParsedOrder[], by: string) {
  for (const part of chunk(orders)) {
    await sql`
      INSERT INTO shopify_orders ${sql(part.map((o) => ({
        store_id: storeId, order_code: o.orderCode, ordered_at: wallClock(o.orderedAt), financial_status: o.financialStatus,
        fulfillment_status: o.fulfillmentStatus, currency: o.currency, subtotal: o.subtotal, shipping: o.shipping,
        taxes: o.taxes, discount: o.discount, total: o.total, refunded: o.refunded, cancelled_at: o.cancelledAt && wallClock(o.cancelledAt), updated_by: by,
      })))}
      ON CONFLICT (store_id, order_code) DO UPDATE SET
        ordered_at = EXCLUDED.ordered_at, financial_status = EXCLUDED.financial_status,
        fulfillment_status = EXCLUDED.fulfillment_status, currency = EXCLUDED.currency, subtotal = EXCLUDED.subtotal,
        shipping = EXCLUDED.shipping, taxes = EXCLUDED.taxes, discount = EXCLUDED.discount, total = EXCLUDED.total,
        refunded = EXCLUDED.refunded, cancelled_at = EXCLUDED.cancelled_at, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
    await sql`DELETE FROM shopify_order_lines WHERE store_id = ${storeId} AND order_code = ANY(${part.map((o) => o.orderCode)}::text[])`;
    const lines = part.flatMap((o) => o.lines.map((l, i) => ({
      store_id: storeId, order_code: o.orderCode, line_no: i + 1, sku: l.sku, title: l.title, vendor: l.vendor,
      quantity: l.quantity, unit_price: l.unitPrice, is_tip: l.isTip,
    })));
    for (const p of chunk(lines)) await sql`INSERT INTO shopify_order_lines ${sql(p)}`;
  }
}

export async function saveTransactions(sql: Sql, storeId: number, txns: ParsedTransaction[], by: string, source: "file" | "api" = "file") {
  for (const part of chunk(txns)) {
    await sql`
      INSERT INTO shopify_transactions ${sql(part.map((t) => ({
        store_id: storeId, txn_key: t.key, txn_at: wallClock(t.at), type: t.type, order_code: t.orderCode, amount: t.amount, fee: t.fee,
        net: t.net, currency: t.currency, presentment_amount: t.presentmentAmount, presentment_currency: t.presentmentCurrency,
        card_brand: t.cardBrand, payout_status: t.payoutStatus, payout_date: t.payoutDate, source, updated_by: by,
      })))}
      ON CONFLICT (store_id, txn_key) DO UPDATE SET
        fee = EXCLUDED.fee, net = EXCLUDED.net, payout_status = EXCLUDED.payout_status, payout_date = EXCLUDED.payout_date,
        updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
  }
}

/** Nạp lại một đơn = thay toàn bộ dòng base cost cũ của đơn đó (dán hai lần không bị cộng đôi). */
async function saveBaseCosts(sql: Sql, storeId: number, costs: ParsedCost[], by: string) {
  const codes = [...new Set(costs.map((c) => c.rawCode))];
  await sql`DELETE FROM shopify_base_costs WHERE store_id = ${storeId} AND raw_code = ANY(${codes}::text[])`;
  for (const part of chunk(costs)) {
    await sql`INSERT INTO shopify_base_costs ${sql(part.map((c) => ({
      store_id: storeId, order_code: c.orderCode, raw_code: c.rawCode, is_reship: c.isReship, cost: c.cost, updated_by: by,
    })))}`;
  }
}

type WithStore<T> = T & { storeId: number };

async function saveAds(sql: Sql, ads: WithStore<ParsedAds>[], by: string) {
  const merged = new Map<string, WithStore<ParsedAds>>();
  for (const a of ads) {
    const key = `${a.storeId}|${a.day}|${a.campaign}`;
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, spend: prev.spend + a.spend } : { ...a });
  }
  for (const part of chunk([...merged.values()])) {
    await sql`
      INSERT INTO shopify_ads_daily ${sql(part.map((a) => ({
        store_id: a.storeId, day: a.day, campaign: a.campaign, spend: a.spend, updated_by: by,
      })))}
      ON CONFLICT (store_id, day, campaign, source) DO UPDATE SET
        spend = EXCLUDED.spend, updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
  }
}

async function saveSkuMap(sql: Sql, skus: WithStore<ParsedSku>[], by: string) {
  const unique = [...new Map(skus.map((s) => [`${s.storeId}|${s.sku}`, s])).values()];
  for (const part of chunk(unique)) {
    await sql`
      INSERT INTO shopify_sku_map ${sql(part.map((s) => ({
        store_id: s.storeId, sku: s.sku, mockup: s.mockup || null, pic_mkt: s.picMkt || null, pic_idea: s.picIdea || null, updated_by: by,
      })))}
      ON CONFLICT (store_id, sku) DO UPDATE SET
        mockup = EXCLUDED.mockup, pic_mkt = EXCLUDED.pic_mkt, pic_idea = EXCLUDED.pic_idea,
        updated_by = EXCLUDED.updated_by, updated_at = NOW()`;
  }
}

/** Cột STORE trong file (nếu có) quyết định store; bỏ trống thì dùng store đang chọn. */
function assignStores<T extends { storeName: string }>(rows: T[], stores: ShopifyStore[], fallback: number, errors: string[]): WithStore<T>[] {
  const byName = new Map(stores.map((s) => [s.name.toLowerCase(), s.id]));
  return rows.flatMap((r) => {
    const storeId = r.storeName ? byName.get(r.storeName.toLowerCase()) : fallback;
    if (storeId) return [{ ...r, storeId }];
    errors.push(`Không có store tên "${r.storeName}"`);
    return [];
  });
}

export function assertStorePrefix(store: ShopifyStore, codes: (string | null)[]) {
  if (!store.orderPrefix) return;
  const known = codes.filter((c): c is string => Boolean(c));
  const wrong = known.filter((c) => c.replace(/-?\d+$/, "") !== store.orderPrefix);
  if (wrong.length) {
    throw new ApiError(`Có ${wrong.length} mã đơn không phải của ${store.name} (vd ${wrong[0]}; đơn ${store.name} bắt đầu bằng "${store.orderPrefix}"). Chưa lưu gì.`, 400);
  }
}

export type ImportCounts = Partial<Record<TableKind, number>>;

export async function importShopifyTables(tables: Table[], storeId: number, by: string): Promise<ImportCounts> {
  const store = await requireStore(storeId);
  const stores = await listShopifyStores();
  const errors: string[] = [];
  const counts: ImportCounts = {};
  const jobs: ((sql: Sql) => Promise<void>)[] = [];
  const add = <T>(kind: TableKind, rows: T[], save: (sql: Sql, rows: T[]) => Promise<void>) => {
    if (!rows.length) return;
    counts[kind] = (counts[kind] ?? 0) + rows.length;
    jobs.push((sql) => save(sql, rows));
  };
  let recognized = 0;
  let skippedSynced = false;
  for (const table of tables) {
    const kind = detectTable(table);
    if (!kind) continue;
    recognized += 1;
    // Store đã đồng bộ API: nạp thêm file sẽ tính tiền hai lần (khóa giao dịch khác nhau)
    if (store.synced && (kind === "orders" || kind === "transactions")) {
      skippedSynced = true;
      continue;
    }
    if (kind === "orders") {
      const p = parseOrders(table);
      errors.push(...p.errors);
      assertStorePrefix(store, p.rows.map((r) => r.orderCode));
      add(kind, p.rows, (sql, rows) => saveOrders(sql, storeId, rows, by));
    } else if (kind === "transactions") {
      const p = parseTransactions(table);
      errors.push(...p.errors);
      assertStorePrefix(store, p.rows.map((r) => r.orderCode));
      add(kind, p.rows, (sql, rows) => saveTransactions(sql, storeId, rows, by));
    } else if (kind === "basecost") {
      const p = parseBaseCosts(table);
      errors.push(...p.errors);
      assertStorePrefix(store, p.rows.map((r) => r.orderCode));
      add(kind, p.rows, (sql, rows) => saveBaseCosts(sql, storeId, rows, by));
    } else if (kind === "ads") {
      const p = parseAds(table);
      errors.push(...p.errors);
      const rows = assignStores(p.rows, stores, storeId, errors);
      const synced = stores.find((s) => s.adsSynced && rows.some((r) => r.storeId === s.id));
      if (synced) throw new ApiError(`Ads của ${synced.name} đã lấy tự động từ Meta, nhập thêm sẽ bị tính hai lần. Chưa lưu gì.`, 400);
      add(kind, rows, (sql, list) => saveAds(sql, list, by));
    } else {
      add(kind, assignStores(parseSkuMap(table).rows, stores, storeId, errors), (sql, rows) => saveSkuMap(sql, rows, by));
    }
  }
  if (!recognized) {
    throw new ApiError("Không nhận ra file: cần file export Orders, Payment transactions của Shopify hoặc sheet kế toán.", 400);
  }
  if (errors.length) {
    throw new ApiError(`${errors.slice(0, 5).join("; ")}${errors.length > 5 ? `; và ${errors.length - 5} lỗi khác` : ""}. Chưa lưu gì.`, 400);
  }
  if (!jobs.length && skippedSynced) {
    throw new ApiError(`Đơn và giao dịch của ${store.name} đã lấy tự động từ Shopify, không cần nạp file.`, 400);
  }
  if (!jobs.length) throw new ApiError("Không có dòng dữ liệu nào để lưu.", 400);
  const sql = await getDatabaseClient();
  await sql.begin(async (tx) => {
    for (const job of jobs) await job(tx as unknown as Sql);
  });
  return counts;
}

export async function importShopifyFile(file: File, storeId: number, by: string) {
  return importShopifyTables(await readTables(file), storeId, by);
}

export type EntryKind = "ads" | "basecost" | "skumap";
/** Cột của ô dán, đúng thứ tự người dùng dán từ Excel. */
const PASTE_HEADERS: Record<EntryKind, string[]> = {
  basecost: ["Order ID", "NetPrice"],
  ads: ["Date", "STORE", "Spend", "Campaign"],
  skumap: ["SKU", "Mockup", "PIC MKT", "PIC Idea", "STORE"],
};

export async function importShopifyPaste(kind: EntryKind, text: string, storeId: number, by: string) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("\t").map((c) => c.trim()));
  if (lines.length && /^(order id|date|sku)$/i.test(lines[0][0])) lines.shift();
  // Ads dán 2 cột (ngày, số tiền) hoặc 3 cột (ngày, số tiền, campaign): store = store đang chọn
  const rows = kind === "ads" ? lines.map((l) => [l[0], "", l[1], l[2] ?? ""]) : lines;
  return importShopifyTables([[PASTE_HEADERS[kind], ...rows]], storeId, by);
}

export async function deleteShopifyEntry(kind: EntryKind, id: string) {
  const sql = await getDatabaseClient();
  const rows =
    kind === "ads" ? await sql`DELETE FROM shopify_ads_daily WHERE id = ${id} RETURNING id`
    : kind === "basecost" ? await sql`DELETE FROM shopify_base_costs WHERE id = ${id} RETURNING id`
    : await sql`DELETE FROM shopify_sku_map WHERE id = ${id} RETURNING id`;
  if (!rows.length) throw new ApiError("Dòng này đã được xóa trước đó.", 404);
}
