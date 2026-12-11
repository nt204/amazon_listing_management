import "server-only";

import { getDatabaseClient } from "@/lib/db";
import type { FbmOrderCost } from "@/lib/accounting/fbm-order-cost-parse";

// BASECOST FBM: bảng dùng chung mọi store FBM (accounting_fbm_order_costs, 1 dòng / Order ID = tổng basecost đơn),
// nhập từ file đơn xưởng hoặc dán tay. Mỗi store chỉ thấy Order ID khớp đơn của store (Ngày / SKU / Số lượng nối từ
// Orders); Order ID chưa khớp đơn của store nào xem chung ở mục "Chưa khớp đơn".

export interface FbmPwCostRow {
  order_id: string;
  total_fee: number;
  source: string;
  file_name: string | null;
  updated_at: string;
  order_date: string | null;
  skus: string | null;
  quantity: number | null;
}

export interface FbmPwMonth {
  /** 'YYYY-MM', hoặc null = Order ID chưa khớp đơn của store nào */
  month: string | null;
  rows: number;
  net_price: number;
}

export interface FbmPwFilter {
  search?: string;
  /** 'YYYY-MM' hoặc 'none' (chưa khớp đơn) */
  month?: string;
}

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;

/** Câu SELECT con (fragment, chưa chạy) để nhúng vào truy vấn phân trang / thống kê / xuất file. */
function filteredRows(sql: Sql, storeId: string, filter: FbmPwFilter) {
  const search = filter.search?.trim() ? `%${filter.search.trim()}%` : null;
  const month = filter.month && /^(\d{4}-\d{2}|none)$/.test(filter.month) ? filter.month : null;

  if (month === "none") {
    return sql`
      SELECT c.order_id, c.total_fee::float AS total_fee, c.source, c.file_name, to_char(c.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS updated_at,
        NULL::text AS order_date, NULL::text AS skus, NULL::int AS quantity
      FROM accounting_fbm_order_costs c
      WHERE NOT EXISTS (
        SELECT 1 FROM accounting_orders ao
        WHERE ao.store_id = ANY(ARRAY(SELECT id FROM stores)) AND ao.amazon_order_id = c.order_id
      )
      ${search ? sql`AND (c.order_id ILIKE ${search} OR c.file_name ILIKE ${search})` : sql``}
    `;
  }
  return sql`
    WITH o AS (
      SELECT amazon_order_id, MIN(date) AS order_date,
        string_agg(DISTINCT sku, ', ' ORDER BY sku) AS skus, SUM(quantity)::int AS quantity
      FROM accounting_orders
      WHERE store_id = ${storeId}
        AND amazon_order_id IN (SELECT order_id FROM accounting_fbm_order_costs)
      GROUP BY amazon_order_id
    )
    SELECT c.order_id, c.total_fee::float AS total_fee, c.source, c.file_name, to_char(c.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS updated_at,
      o.order_date::text AS order_date, o.skus, o.quantity
    FROM accounting_fbm_order_costs c
    JOIN o ON o.amazon_order_id = c.order_id
    WHERE true
      ${month ? sql`AND to_char(o.order_date, 'YYYY-MM') = ${month}` : sql``}
      ${search ? sql`AND (c.order_id ILIKE ${search} OR c.file_name ILIKE ${search} OR o.skus ILIKE ${search})` : sql``}
  `;
}

const ORDER_BY = (sql: Sql) => sql`ORDER BY f.updated_at DESC, f.order_date DESC NULLS LAST, f.order_id`;

export async function listFbmPwCosts(
  storeId: string,
  filter: FbmPwFilter & { page: number; limit: number },
): Promise<{ rows: FbmPwCostRow[]; total: number; totalNetPrice: number; months: FbmPwMonth[] }> {
  const sql = await getDatabaseClient();
  const offset = (Math.max(1, filter.page) - 1) * filter.limit;
  const [page, [summary], months, [unmatched]] = await Promise.all([
    sql<FbmPwCostRow[]>`
      SELECT f.* FROM (${filteredRows(sql, storeId, filter)}) f
      ${ORDER_BY(sql)}
      LIMIT ${filter.limit} OFFSET ${offset}
    `,
    sql<{ total: number; total_net: number }[]>`
      SELECT COUNT(*)::int AS total, COALESCE(SUM(f.total_fee), 0)::float AS total_net
      FROM (${filteredRows(sql, storeId, filter)}) f
    `,
    sql<FbmPwMonth[]>`
      SELECT to_char(f.order_date::date, 'YYYY-MM') AS month, COUNT(*)::int AS rows, COALESCE(SUM(f.total_fee), 0)::float AS net_price
      FROM (${filteredRows(sql, storeId, { search: filter.search })}) f
      GROUP BY 1
      ORDER BY 1 DESC
    `,
    sql<FbmPwMonth[]>`
      SELECT NULL AS month, COUNT(*)::int AS rows, COALESCE(SUM(f.total_fee), 0)::float AS net_price
      FROM (${filteredRows(sql, storeId, { search: filter.search, month: "none" })}) f
    `,
  ]);
  return {
    rows: page,
    total: summary?.total ?? 0,
    totalNetPrice: summary?.total_net ?? 0,
    months: unmatched?.rows ? [...months, unmatched] : months,
  };
}

export async function exportFbmPwCosts(storeId: string, filter: FbmPwFilter): Promise<FbmPwCostRow[]> {
  const sql = await getDatabaseClient();
  return sql<FbmPwCostRow[]>`SELECT f.* FROM (${filteredRows(sql, storeId, filter)}) f ${ORDER_BY(sql)}`;
}

export interface FbmCostSaveResult {
  inserted: number;
  updated: number;
  unchanged: number;
  /** Số Order ID khớp đơn theo từng store */
  stores: { store_id: string; name: string; orders: number }[];
  unmatched: number;
}

/** Ghi Basecost theo Order ID: Order ID đã có thì thay Total Fee mới. */
export async function saveFbmOrderCosts(
  rows: FbmOrderCost[],
  meta: { source: "file" | "manual"; fileName?: string | null; actor: string },
): Promise<FbmCostSaveResult> {
  const sql = await getDatabaseClient();
  let inserted = 0;
  let updated = 0;
  await sql.begin(async (tx) => {
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      const written = await tx<{ inserted: boolean }[]>`
        INSERT INTO accounting_fbm_order_costs (order_id, total_fee, source, file_name, updated_by, updated_at)
        SELECT r.order_id, r.total_fee, ${meta.source}, ${meta.fileName ?? null}, ${meta.actor}, NOW()
        FROM unnest(${chunk.map((r) => r.orderId)}::text[], ${chunk.map((r) => r.totalFee)}::numeric[]) AS r(order_id, total_fee)
        ON CONFLICT (order_id) DO UPDATE SET
          total_fee = EXCLUDED.total_fee, source = EXCLUDED.source, file_name = EXCLUDED.file_name,
          updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
        WHERE accounting_fbm_order_costs.total_fee IS DISTINCT FROM EXCLUDED.total_fee
        RETURNING (xmax = 0) AS inserted
      `;
      for (const w of written) {
        if (w.inserted) inserted++;
        else updated++;
      }
    }
  });

  const ids = rows.map((r) => r.orderId);
  const stores = ids.length
    ? await sql<{ store_id: string; name: string; orders: number }[]>`
        SELECT s.id AS store_id, s.name, COUNT(DISTINCT ao.amazon_order_id)::int AS orders
        FROM accounting_orders ao JOIN stores s ON s.id = ao.store_id
        WHERE ao.store_id = ANY(ARRAY(SELECT id FROM stores)) AND ao.amazon_order_id = ANY(${ids}::text[])
        GROUP BY s.id, s.name
        ORDER BY orders DESC
      `
    : [];
  const matched = stores.reduce((n, s) => n + s.orders, 0);
  return {
    inserted,
    updated,
    unchanged: rows.length - inserted - updated,
    stores,
    unmatched: Math.max(0, rows.length - matched),
  };
}
