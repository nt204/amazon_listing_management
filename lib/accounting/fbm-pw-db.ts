import "server-only";

import { getDatabaseClient } from "@/lib/db";
import { isFbmCostExcluded, type FbmOrderCost } from "@/lib/accounting/fbm-order-cost-parse";

// BASECOST FBM: bảng dùng chung mọi store FBM (accounting_fbm_order_costs, 1 dòng / Order ID = tổng basecost đơn),
// nhập từ file đơn xưởng hoặc dán tay. Mỗi store chỉ thấy Order ID khớp đơn của store (Ngày / SKU / Số lượng nối từ
// Orders); Order ID chưa khớp đơn của store nào xem chung ở mục "Chưa khớp đơn".

export interface FbmPwCostRow {
  order_id: string;
  total_fee: number;
  source: string;
  file_name: string | null;
  updated_at: string | null;
  order_date: string | null;
  skus: string | null;
  quantity: number | null;
  sup: string | null;
  cost_status: "imported" | "provisional";
  /** Status theo từng dòng file đơn xưởng của đơn (gồm đơn gửi lại RS-); excluded = hủy / hoàn 100%, không tính basecost */
  statuses: { order_id: string; status: string; excluded: boolean }[] | null;
  /** Đơn đã hủy trên Amazon (order-status Cancelled): không tính basecost / doanh thu, basecost = 0 */
  amz_cancelled: boolean;
}

export interface FbmPwMonth {
  /** 'YYYY-MM', hoặc null = Order ID chưa khớp đơn của store nào */
  month: string | null;
  rows: number;
  net_price: number;
}

export interface FbmPwSup {
  sup: string | null;
  rows: number;
  net_price: number;
}

export interface FbmPwFactoryStatus {
  /** Nhãn Status file đơn xưởng đã bỏ đuôi "- $số tiền"; null = chưa có Status */
  status: string | null;
  rows: number;
  net_price: number;
  excluded: boolean;
}

export interface FbmPwStatusCounts {
  all: number;
  imported: number;
  provisional: number;
}

export interface FbmPwFilter {
  search?: string;
  /** 'YYYY-MM' hoặc 'none' (chưa khớp đơn) */
  month?: string;
  /** Tên Sup hoặc 'none' (chưa có Sup) */
  sup?: string;
  /** 'imported' (đã import chuẩn từ file Sup) | 'provisional' (basecost tạm tính) */
  costStatus?: "imported" | "provisional";
  /** Nhãn Status file đơn xưởng (FbmPwFactoryStatus.status) hoặc 'none' (chưa có Status) */
  status?: string;
  /** Khoảng ngày đặt hàng 'YYYY-MM-DD' (một hoặc cả hai đầu) */
  from?: string;
  to?: string;
}

type Sql = Awaited<ReturnType<typeof getDatabaseClient>>;

// Gộp đơn gửi lại RS-/RS-RS- vào Order ID gốc. total_fee chỉ cộng dòng được tính (bỏ đơn xưởng hủy / hoàn 100%);
// has_excluded: có dòng hủy / hoàn → đơn đã có basecost từ file (kể cả = 0), không tạm tính theo Bảng mã.
// Nhãn Status để lọc: bỏ đuôi "- $8.6999…" (CANCELED - Cancel-Full - $8.69 → CANCELED - Cancel-Full)
const STATUS_LABEL = (sql: Sql) => sql`regexp_replace(TRIM(c.factory_status), '\\s*-\\s*\\$[0-9.,]+\\s*$', '')`;

const COST_AGG = (sql: Sql) => sql`
  COALESCE(SUM(c.total_fee) FILTER (WHERE NOT accounting_fbm_cost_excluded(c.factory_status)), 0)::float AS total_fee,
  bool_or(accounting_fbm_cost_excluded(c.factory_status)) AS has_excluded,
  json_agg(json_build_object(
    'order_id', c.order_id, 'status', c.factory_status, 'excluded', accounting_fbm_cost_excluded(c.factory_status)
  ) ORDER BY c.order_id) FILTER (WHERE COALESCE(c.factory_status, '') <> '') AS statuses,
  array_agg(DISTINCT ${STATUS_LABEL(sql)}) FILTER (WHERE COALESCE(c.factory_status, '') <> '') AS status_labels,
  string_agg(DISTINCT c.source, ', ' ORDER BY c.source) AS source,
  string_agg(DISTINCT NULLIF(c.file_name, ''), ', ' ORDER BY NULLIF(c.file_name, '')) AS file_name,
  string_agg(DISTINCT c.factory_sup, ', ' ORDER BY c.factory_sup) AS factory_sup,
  MAX(c.updated_at) AS updated_at
`;

/** Câu SELECT con (fragment, chưa chạy) để nhúng vào truy vấn phân trang / thống kê / xuất file. */
function filteredRows(sql: Sql, storeId: string, filter: FbmPwFilter) {
  const search = filter.search?.trim() ? `%${filter.search.trim()}%` : null;
  const month = filter.month && /^(\d{4}-\d{2}|none)$/.test(filter.month) ? filter.month : null;
  const sup = filter.sup?.trim() || null;
  const costStatus = filter.costStatus === "imported" || filter.costStatus === "provisional" ? filter.costStatus : null;
  const status = filter.status?.trim() || null;
  const isDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = isDate(filter.from);
  const to = isDate(filter.to);
  const statusCond =
    status === "none" ? sql`AND status_labels IS NULL` : status ? sql`AND ${status} = ANY(status_labels)` : sql``;

  if (month === "none") {
    return sql`
      WITH agg AS (
        SELECT
          regexp_replace(c.order_id, '^(RS-)+', '', 'i') AS order_id,
          ${COST_AGG(sql)}
        FROM accounting_fbm_order_costs c
        GROUP BY 1
      )
      SELECT
        c.order_id,
        c.total_fee,
        c.source,
        c.file_name,
        to_char(c.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS updated_at,
        NULL::text AS order_date,
        NULL::text AS skus,
        NULL::int AS quantity,
        c.factory_sup AS sup,
        CASE WHEN COALESCE(c.total_fee, 0) > 0 OR c.has_excluded THEN 'imported' ELSE 'provisional' END AS cost_status,
        c.statuses,
        c.status_labels,
        false AS amz_cancelled
      FROM agg c
      WHERE NOT EXISTS (
        SELECT 1 FROM accounting_orders ao
        WHERE ao.store_id = ANY(ARRAY(SELECT id FROM stores)) AND ao.amazon_order_id = c.order_id
      )
      ${(sup && sup !== "none") || from || to ? sql`AND false` : sql``}
      ${costStatus === "imported" ? sql`AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded)` : costStatus === "provisional" ? sql`AND COALESCE(c.total_fee, 0) = 0 AND NOT c.has_excluded` : sql``}
      ${search ? sql`AND (c.order_id ILIKE ${search} OR c.file_name ILIKE ${search})` : sql``}
      ${status === "none" ? sql`AND c.status_labels IS NULL` : status ? sql`AND ${status} = ANY(c.status_labels)` : sql``}
    `;
  }
  return sql`
    WITH fbm_master AS (
      SELECT DISTINCT ON (UPPER(TRIM(sku)), UPPER(TRIM(COALESCE(asin, ''))))
        UPPER(TRIM(sku)) AS sku_key,
        UPPER(TRIM(COALESCE(asin, ''))) AS asin_key,
        NULLIF(TRIM(sup), '') AS sup,
        COALESCE(total_cost, 0)::float AS total_cost,
        UPPER(TRIM(COALESCE(status, ''))) = 'OFF' AS is_off,
        row_order,
        created_at
      FROM accounting_sku_master_fbm
      WHERE store_id = ${storeId} AND deleted_at IS NULL AND COALESCE(TRIM(sku), '') <> ''
      ORDER BY UPPER(TRIM(sku)), UPPER(TRIM(COALESCE(asin, ''))), is_off, row_order NULLS LAST, created_at
    ),
    fbm_master_sku AS (
      SELECT DISTINCT ON (sku_key) *
      FROM fbm_master
      ORDER BY sku_key, is_off, row_order NULLS LAST, created_at
    ),
    o AS (
      SELECT
        ao.amazon_order_id,
        MIN(ao.date) AS order_date,
        string_agg(DISTINCT ao.sku, ', ' ORDER BY ao.sku) AS skus,
        SUM(ao.quantity)::int AS quantity,
        string_agg(DISTINCT COALESCE(me.sup, ms.sup), ', ' ORDER BY COALESCE(me.sup, ms.sup))
          FILTER (WHERE COALESCE(me.sup, ms.sup) IS NOT NULL) AS sup,
        SUM(COALESCE(ao.quantity, 0) * COALESCE(me.total_cost, ms.total_cost, 0))::float AS est_cost,
        bool_and(LOWER(COALESCE(ao.order_status, '')) IN ('cancelled', 'canceled')) AS amz_cancelled
      FROM accounting_orders ao
      LEFT JOIN fbm_master me
        ON me.sku_key = UPPER(TRIM(COALESCE(ao.sku, ''))) AND me.asin_key = UPPER(TRIM(COALESCE(ao.asin, '')))
      LEFT JOIN fbm_master_sku ms
        ON ms.sku_key = UPPER(TRIM(COALESCE(ao.sku, '')))
      WHERE ao.store_id = ${storeId}
        AND ao.fulfillment_channel = 'Merchant'
      GROUP BY ao.amazon_order_id
    ),
    -- Gộp đơn gửi lại RS-/RS-RS- vào Order ID gốc (1 đơn gửi lại mất thêm 1 lần basecost)
    fbm_costs_matched AS (
      SELECT
        regexp_replace(c.order_id, '^(RS-)+', '', 'i') AS base_order_id,
        c.order_id,
        c.total_fee,
        c.factory_status,
        c.source,
        c.file_name,
        c.factory_sup,
        c.updated_at,
        accounting_fbm_cost_excluded(c.factory_status) AS excluded
      FROM accounting_fbm_order_costs c
    ),
    fbm_costs AS (
      SELECT
        c.base_order_id AS order_id,
        COALESCE(SUM(c.total_fee) FILTER (WHERE NOT c.excluded), 0)::float AS total_fee,
        bool_or(c.excluded) AS has_excluded,
        json_agg(json_build_object(
          'order_id', c.order_id, 'status', c.factory_status, 'excluded', c.excluded
        ) ORDER BY c.order_id) FILTER (WHERE COALESCE(c.factory_status, '') <> '') AS statuses,
        array_agg(DISTINCT ${STATUS_LABEL(sql)}) FILTER (WHERE COALESCE(c.factory_status, '') <> '') AS status_labels,
        string_agg(DISTINCT c.source, ', ' ORDER BY c.source) AS source,
        string_agg(DISTINCT NULLIF(c.file_name, ''), ', ' ORDER BY NULLIF(c.file_name, '')) AS file_name,
        string_agg(DISTINCT c.factory_sup, ', ' ORDER BY c.factory_sup) AS factory_sup,
        MAX(c.updated_at) AS updated_at
      FROM fbm_costs_matched c
      GROUP BY 1
    ),
    base AS (
      SELECT
        o.amazon_order_id AS order_id,
        -- Đơn hủy trên Amazon: basecost = 0 dù file xưởng có phí (như FBM theo ngày / báo cáo tháng)
        CASE
          WHEN o.amz_cancelled THEN 0::float
          WHEN c.order_id IS NOT NULL AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded) THEN c.total_fee::float
          ELSE COALESCE(o.est_cost, 0)::float
        END AS total_fee,
        CASE
          WHEN c.order_id IS NOT NULL AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded) THEN c.source
          ELSE 'provisional'
        END AS source,
        CASE
          WHEN c.order_id IS NOT NULL AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded) THEN c.file_name
          ELSE NULL
        END AS file_name,
        CASE
          WHEN c.order_id IS NOT NULL THEN to_char(c.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI')
          ELSE NULL
        END AS updated_at,
        o.order_date::text AS order_date,
        o.skus,
        o.quantity,
        -- Đơn đã có file xưởng nhận ra xưởng (Dreamship, Printway…): Sup = xưởng của file; còn lại theo Bảng mã FBM
        CASE
          WHEN c.order_id IS NOT NULL AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded) AND c.factory_sup IS NOT NULL
            THEN c.factory_sup
          ELSE o.sup
        END AS sup,
        CASE
          WHEN c.order_id IS NOT NULL AND (COALESCE(c.total_fee, 0) > 0 OR c.has_excluded) THEN 'imported'
          ELSE 'provisional'
        END AS cost_status,
        c.statuses,
        c.status_labels,
        o.amz_cancelled
      FROM o
      LEFT JOIN fbm_costs c ON c.order_id = o.amazon_order_id
    )
    SELECT * FROM base
    WHERE true
      ${month ? sql`AND to_char(order_date::date, 'YYYY-MM') = ${month}` : sql``}
      ${from ? sql`AND order_date::date >= ${from}::date` : sql``}
      ${to ? sql`AND order_date::date <= ${to}::date` : sql``}
      ${sup === "none" ? sql`AND sup IS NULL` : sup ? sql`AND ${sup} = ANY(string_to_array(sup, ', '))` : sql``}
      ${costStatus ? sql`AND cost_status = ${costStatus}` : sql``}
      ${statusCond}
      ${search ? sql`AND (order_id ILIKE ${search} OR file_name ILIKE ${search} OR skus ILIKE ${search} OR sup ILIKE ${search})` : sql``}
  `;
}

// Đơn mới đặt lên đầu (kể cả đơn chưa có file xưởng, đang tạm tính) — xếp theo lúc nạp file thì đơn tạm tính
// (updated_at NULL) bị đẩy xuống cuối hàng chục nghìn dòng, tưởng như chưa có.
const ORDER_BY = (sql: Sql) => sql`ORDER BY f.order_date DESC NULLS LAST, f.updated_at DESC NULLS LAST, f.order_id`;

// ---- Danh sách đơn của store giữ trong bộ nhớ server ----
// Chỉ phụ thuộc 3 bảng của FBM/store (accounting_fbm_order_costs, accounting_orders Merchant của store,
// accounting_sku_master_fbm của store) thay vì accounting_dashboard_data_version toàn cục (vốn bị FBA/Ads của store khác làm miss).
type PreparedRow = {
  row: FbmPwCostRow;
  searchHaystack: string;
  dateStr: string;
  monthStr: string;
  supList: (string | null)[];
  statusLabelList: (string | null)[];
  statusLabels: string[] | null;
  feeNum: number;
};

type BaseEntry = { version: string; at: number; prepared: Promise<PreparedRow[]> };
const BASE_CACHE = new Map<string, BaseEntry>();
const BASE_MAX_AGE_MS = 30 * 60_000;
const BASE_MAX_STORES = 6;

type FilterResult = {
  shown: FbmPwCostRow[];
  totalNetPrice: number;
  sups: FbmPwSup[];
  statusCounts: FbmPwStatusCounts;
  factoryStatuses: FbmPwFactoryStatus[];
};
const FILTER_CACHE = new Map<string, FilterResult>();
const FILTER_CACHE_MAX = 24;

function prepareRow(r: FbmPwCostRow & { status_labels?: string[] | null }): PreparedRow {
  const { status_labels: labels = null, ...row } = r;
  return {
    row,
    searchHaystack: `${row.order_id}\0${row.file_name ?? ""}\0${row.skus ?? ""}\0${row.sup ?? ""}`.toLowerCase(),
    dateStr: row.order_date ? row.order_date.slice(0, 10) : "",
    monthStr: row.order_date ? row.order_date.slice(0, 7) : "",
    supList: row.sup ? row.sup.split(", ") : [null],
    statusLabelList: labels ?? [null],
    statusLabels: labels,
    feeNum: Number(row.total_fee) || 0,
  };
}

async function fbmBaseVersion(sql: Sql, storeId: string): Promise<string> {
  try {
    const [row] = await sql<{ v: string }[]>`
      SELECT
        (SELECT COALESCE(MAX(updated_at)::text, '') || ':' || COUNT(*)::text FROM accounting_fbm_order_costs) || '|' ||
        (SELECT COALESCE(MAX(updated_at)::text, '') || ':' || COUNT(*)::text FROM accounting_orders WHERE store_id = ${storeId} AND fulfillment_channel = 'Merchant') || '|' ||
        (SELECT COALESCE(MAX(updated_at)::text, '') || ':' || COUNT(*)::text FROM accounting_sku_master_fbm WHERE store_id = ${storeId} AND deleted_at IS NULL) AS v
    `;
    return row?.v ?? "";
  } catch {
    return String(Math.floor(Date.now() / 60_000));
  }
}

async function storeBaseRows(sql: Sql, storeId: string): Promise<{ version: string; rows: PreparedRow[] }> {
  const version = await fbmBaseVersion(sql, storeId);
  const now = Date.now();
  for (const [key, entry] of BASE_CACHE) if (now - entry.at > BASE_MAX_AGE_MS) BASE_CACHE.delete(key);
  const hit = BASE_CACHE.get(storeId);
  if (hit && hit.version === version) {
    return { version, rows: await hit.prepared };
  }
  const prepared = sql<(FbmPwCostRow & { status_labels?: string[] | null })[]>`
    SELECT f.* FROM (${filteredRows(sql, storeId, {})}) f ${ORDER_BY(sql)}
  `.then((r) => r.map(prepareRow));
  BASE_CACHE.delete(storeId);
  BASE_CACHE.set(storeId, { version, at: now, prepared });
  while (BASE_CACHE.size > BASE_MAX_STORES) BASE_CACHE.delete(BASE_CACHE.keys().next().value!);
  prepared.catch(() => BASE_CACHE.get(storeId)?.prepared === prepared && BASE_CACHE.delete(storeId));
  return { version, rows: await prepared };
}

const byGroup = <T extends { rows: number }>(key: (x: T) => string | null) => (a: T, b: T) => {
  const ka = key(a);
  const kb = key(b);
  if ((ka == null) !== (kb == null)) return ka == null ? 1 : -1;
  return b.rows - a.rows || (ka ?? "").localeCompare(kb ?? "");
};

function computeFilteredResult(items: PreparedRow[], filter: FbmPwFilter): FilterResult {
  const q = filter.search?.trim().toLowerCase() || "";
  const month = filter.month && /^\d{4}-\d{2}$/.test(filter.month) ? filter.month : null;
  const isDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const from = isDate(filter.from);
  const to = isDate(filter.to);
  const sup = filter.sup?.trim() || null;
  const status = filter.status?.trim() || null;
  const costStatus = filter.costStatus === "imported" || filter.costStatus === "provisional" ? filter.costStatus : null;

  const shown: FbmPwCostRow[] = [];
  let totalNet = 0;
  const supMap = new Map<string | null, FbmPwSup>();
  const statusMap = new Map<string | null, FbmPwFactoryStatus>();
  const counts: FbmPwStatusCounts = { all: 0, imported: 0, provisional: 0 };

  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    if (q && !p.searchHaystack.includes(q)) continue;
    if (month && p.monthStr !== month) continue;
    if (from && (!p.dateStr || p.dateStr < from)) continue;
    if (to && (!p.dateStr || p.dateStr > to)) continue;

    const r = p.row;
    const s = !sup || (sup === "none" ? r.sup == null : p.supList.includes(sup));
    const st = !status || (status === "none" ? p.statusLabels == null : p.statusLabels != null && p.statusLabels.includes(status));
    const c = !costStatus || r.cost_status === costStatus;
    const fee = p.feeNum;

    if (s && st && c) {
      shown.push(r);
      totalNet += fee;
    }
    if (st && c) {
      for (const name of p.supList) {
        let g = supMap.get(name);
        if (!g) {
          g = { sup: name, rows: 0, net_price: 0 };
          supMap.set(name, g);
        }
        g.rows += 1;
        g.net_price += fee;
      }
    }
    if (s && st) {
      counts.all += 1;
      counts[r.cost_status] += 1;
    }
    if (s && c) {
      for (const label of p.statusLabelList) {
        let g = statusMap.get(label);
        if (!g) {
          g = { status: label, rows: 0, net_price: 0, excluded: label != null && isFbmCostExcluded(label) };
          statusMap.set(label, g);
        }
        g.rows += 1;
        g.net_price += fee;
      }
    }
  }

  return {
    shown,
    totalNetPrice: totalNet,
    sups: [...supMap.values()].sort(byGroup((x) => x.sup)),
    statusCounts: counts,
    factoryStatuses: [...statusMap.values()].sort(byGroup((x) => x.status)),
  };
}

export async function listFbmPwCosts(
  storeId: string,
  filter: FbmPwFilter & { page: number; limit: number },
): Promise<{
  rows: FbmPwCostRow[];
  total: number;
  totalNetPrice: number;
  sups: FbmPwSup[];
  statusCounts: FbmPwStatusCounts;
  factoryStatuses: FbmPwFactoryStatus[];
}> {
  const sql = await getDatabaseClient();
  const offset = (Math.max(1, filter.page) - 1) * filter.limit;

  let result: FilterResult;
  if (filter.month === "none") {
    const raw = await sql<(FbmPwCostRow & { status_labels?: string[] | null })[]>`
      SELECT f.* FROM (${filteredRows(sql, storeId, { ...filter, sup: undefined, status: undefined, costStatus: undefined })}) f ${ORDER_BY(sql)}
    `;
    result = computeFilteredResult(raw.map(prepareRow), {
      sup: filter.sup,
      status: filter.status,
      costStatus: filter.costStatus,
    });
  } else {
    const { version, rows: prepared } = await storeBaseRows(sql, storeId);
    const cacheKey = `${storeId}\0${version}\0${filter.search?.trim().toLowerCase() ?? ""}\0${filter.month ?? ""}\0${filter.from ?? ""}\0${filter.to ?? ""}\0${filter.sup ?? ""}\0${filter.status ?? ""}\0${filter.costStatus ?? ""}`;
    const cached = FILTER_CACHE.get(cacheKey);
    if (cached) {
      result = cached;
    } else {
      result = computeFilteredResult(prepared, filter);
      FILTER_CACHE.delete(cacheKey);
      FILTER_CACHE.set(cacheKey, result);
      while (FILTER_CACHE.size > FILTER_CACHE_MAX) FILTER_CACHE.delete(FILTER_CACHE.keys().next().value!);
    }
  }

  return {
    rows: result.shown.slice(offset, offset + filter.limit),
    total: result.shown.length,
    totalNetPrice: result.totalNetPrice,
    sups: result.sups,
    statusCounts: result.statusCounts,
    factoryStatuses: result.factoryStatuses,
  };
}

export async function exportFbmPwCosts(storeId: string, filter: FbmPwFilter): Promise<FbmPwCostRow[]> {
  const sql = await getDatabaseClient();
  if (filter.month === "none") {
    return sql<FbmPwCostRow[]>`SELECT f.* FROM (${filteredRows(sql, storeId, filter)}) f ${ORDER_BY(sql)}`;
  }
  const { rows: prepared } = await storeBaseRows(sql, storeId);
  return computeFilteredResult(prepared, filter).shown;
}

export interface FbmCostSaveResult {
  inserted: number;
  updated: number;
  unchanged: number;
  /** Số Order ID khớp đơn theo từng store */
  stores: { store_id: string; name: string; orders: number }[];
  unmatched: number;
}

/** Ghi Basecost theo Order ID: Order ID đã có thì thay Total Fee + Status mới. */
export async function saveFbmOrderCosts(
  rows: FbmOrderCost[],
  meta: { source: "file" | "manual"; fileName?: string | null; sup?: string | null; actor: string },
): Promise<FbmCostSaveResult> {
  const sql = await getDatabaseClient();
  let inserted = 0;
  let updated = 0;
  await sql.begin(async (tx) => {
    // Nhập file: Sup theo xưởng của file mới. Dán tay chỉ sửa phí nên giữ Sup của file đã nhập trước đó.
    const newSup = meta.source === "manual" ? tx`accounting_fbm_order_costs.factory_sup` : tx`EXCLUDED.factory_sup`;
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      const written = await tx<{ inserted: boolean }[]>`
        INSERT INTO accounting_fbm_order_costs (order_id, total_fee, factory_status, factory_sup, source, file_name, updated_by, updated_at)
        SELECT r.order_id, r.total_fee, NULLIF(r.factory_status, ''), ${meta.sup ?? null}::text, ${meta.source}, ${meta.fileName ?? null}, ${meta.actor}, NOW()
        FROM unnest(
          ${chunk.map((r) => r.orderId)}::text[],
          ${chunk.map((r) => r.totalFee)}::numeric[],
          ${chunk.map((r) => r.status ?? "")}::text[]
        ) AS r(order_id, total_fee, factory_status)
        ON CONFLICT (order_id) DO UPDATE SET
          total_fee = EXCLUDED.total_fee, factory_status = EXCLUDED.factory_status,
          factory_sup = ${newSup},
          source = EXCLUDED.source, file_name = EXCLUDED.file_name, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
        WHERE accounting_fbm_order_costs.total_fee IS DISTINCT FROM EXCLUDED.total_fee
           OR accounting_fbm_order_costs.factory_status IS DISTINCT FROM EXCLUDED.factory_status
           OR accounting_fbm_order_costs.factory_sup IS DISTINCT FROM ${newSup}
        RETURNING (xmax = 0) AS inserted
      `;
      for (const w of written) {
        if (w.inserted) inserted++;
        else updated++;
      }
    }
  });

  const ids = [...new Set(rows.map((r) => r.orderId.replace(/^(RS-)+/i, "")))];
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
  if (inserted > 0 || updated > 0) {
    FILTER_CACHE.clear();
    for (const s of stores.slice(0, BASE_MAX_STORES)) {
      void storeBaseRows(sql, s.store_id).catch(() => {});
    }
  }
  return {
    inserted,
    updated,
    unchanged: rows.length - inserted - updated,
    stores,
    unmatched: Math.max(0, rows.length - matched),
  };
}
