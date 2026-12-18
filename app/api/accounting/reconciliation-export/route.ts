import { z } from "zod";
import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { filterAccessibleStores, getAccountingAccess, storeChannelsFor } from "@/lib/accounting/access";
import { listStores } from "@/lib/accounting/accounting-db";
import { monthlyBasecostJoin } from "@/lib/accounting/workbook-parity-sql";
import { withAgentReadOnly } from "@/lib/agent-core/db-guard";

export const runtime = "nodejs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FX_SQL = `CASE o.currency WHEN 'USD' THEN 1.0 WHEN 'CAD' THEN 0.738 WHEN 'MXN' THEN 0.056 ELSE 0 END`;

const querySchema = z.object({
  type: z.enum(["fee_discrepancy", "missing_cost", "missing_fee", "sku_monthly"]),
  store: z.string().trim().max(100).optional(),
  startDate: z.string().regex(DATE_RE).optional(),
  endDate: z.string().regex(DATE_RE).optional(),
  year: z.coerce.number().int().min(2020).max(2035).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
});

function csvCell(value: unknown): string {
  if (value == null) return "";
  const str = String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      type: url.searchParams.get("type") ?? "",
      store: url.searchParams.get("store") ?? undefined,
      startDate: url.searchParams.get("startDate") ?? undefined,
      endDate: url.searchParams.get("endDate") ?? undefined,
      year: url.searchParams.get("year") ?? undefined,
      month: url.searchParams.get("month") ?? undefined,
    });

    const allStores = await listStores();
    const access = await getAccountingAccess(actor, allStores);
    const accessible = filterAccessibleStores(access, allStores);
    if (!accessible.length) {
      throw new ApiError("Bạn không có quyền xem dữ liệu kế toán của store nào.", 403);
    }

    let targets = accessible;
    if (parsed.store) {
      const match = accessible.find((s) => s.name.toLowerCase() === parsed.store!.toLowerCase());
      if (!match) {
        throw new ApiError(`Không có quyền hoặc không tìm thấy store "${parsed.store}".`, 403);
      }
      targets = [match];
    }

    const fbaStoreIds = targets
      .filter((s) => access.full || storeChannelsFor(access, s.id).includes("FBA"))
      .map((s) => s.id);
    const targetIds = targets.map((s) => s.id);
    const storeNameMap = new Map(targets.map((s) => [s.id, s.name]));

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
    const defaultStart = `${today.slice(0, 7)}-01`;
    const startDate = parsed.startDate ?? defaultStart;
    const endDate = parsed.endDate ?? today;

    let headers: string[] = [];
    let csvRows: unknown[][] = [];

    await withAgentReadOnly(async (tx) => {
      if (parsed.type === "missing_cost") {
        headers = ["Store", "SKU", "Units", "Revenue (USD)", "Ghi chú"];
        if (!fbaStoreIds.length) return;
        const rows = await tx<Record<string, unknown>[]>`
          SELECT o.store_id, o.sku,
            SUM(COALESCE(o.quantity, 1))::int AS units,
            ROUND(SUM(COALESCE(o.item_price, 0) * ${tx.unsafe(FX_SQL)})::numeric, 2)::float AS revenue
          FROM accounting_orders o
          LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
          ${monthlyBasecostJoin(tx as never)}
          WHERE o.store_id = ANY(${fbaStoreIds})
            AND o.fulfillment_channel = 'Amazon'
            AND o.date >= ${startDate}::date AND o.date <= ${endDate}::date AND o.date < CURRENT_DATE
            AND o.currency IN ('USD', 'CAD', 'MXN')
            AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
            AND COALESCE(o.amazon_order_id, '') NOT LIKE 'S0%'
            AND COALESCE(mbc.basecost_thang, sm.basecost_tb, 0) = 0
          GROUP BY o.store_id, o.sku
          ORDER BY revenue DESC NULLS LAST
          LIMIT 2000
        `;
        csvRows = rows.map((r) => [
          storeNameMap.get(String(r.store_id)) ?? r.store_id,
          r.sku,
          r.units,
          r.revenue,
          "Thiếu giá vốn (Basecost tháng & Bảng mã = 0)",
        ]);
      } else if (parsed.type === "missing_fee") {
        headers = ["Store", "SKU", "Units", "Revenue (USD)", "Ghi chú"];
        if (!fbaStoreIds.length) return;
        const rows = await tx<Record<string, unknown>[]>`
          WITH asin_fees AS (
            SELECT store_id, asin, MAX(amazon_fee) AS amazon_fee
            FROM accounting_sku_master
            WHERE store_id = ANY(${fbaStoreIds}) AND asin IS NOT NULL AND asin <> ''
            GROUP BY store_id, asin
          )
          SELECT o.store_id, o.sku,
            SUM(COALESCE(o.quantity, 1))::int AS units,
            ROUND(SUM(COALESCE(o.item_price, 0) * ${tx.unsafe(FX_SQL)})::numeric, 2)::float AS revenue
          FROM accounting_orders o
          LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
          LEFT JOIN asin_fees af ON af.store_id = o.store_id AND af.asin = o.asin
          WHERE o.store_id = ANY(${fbaStoreIds})
            AND o.fulfillment_channel = 'Amazon'
            AND o.date >= ${startDate}::date AND o.date <= ${endDate}::date AND o.date < CURRENT_DATE
            AND o.currency IN ('USD', 'CAD', 'MXN')
            AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
            AND COALESCE(o.item_price, 0) <> 0
            AND COALESCE(sm.amazon_fee, af.amazon_fee) IS NULL
          GROUP BY o.store_id, o.sku
          ORDER BY revenue DESC NULLS LAST
          LIMIT 2000
        `;
        csvRows = rows.map((r) => [
          storeNameMap.get(String(r.store_id)) ?? r.store_id,
          r.sku,
          r.units,
          r.revenue,
          "Thiếu phí FBA (amazon_fee) trong Bảng mã",
        ]);
      } else if (parsed.type === "fee_discrepancy") {
        headers = [
          "Store",
          "SKU",
          "Tháng đối chiếu",
          "Units kỳ chọn",
          "Phí Amazon ước tính / unit (USD)",
          "Phí Amazon thật / unit (USD)",
          "Chênh lệch / unit (USD)",
          "Tổng lệch ước tính (USD)",
        ];
        if (!fbaStoreIds.length) return;
        const rows = await tx<Record<string, unknown>[]>`
          WITH latest_m AS (
            SELECT DISTINCT ON (store_id) store_id, year, month
            FROM accounting_sku_monthly
            WHERE store_id = ANY(${fbaStoreIds})
              ${parsed.year ? tx`AND year = ${parsed.year}` : tx``}
              ${parsed.month ? tx`AND month = ${parsed.month}` : tx``}
            ORDER BY store_id, year DESC, month DESC
          ),
          asin_fees AS (
            SELECT store_id, asin, MAX(amazon_fee) AS amazon_fee, MAX(referral_fee_pct) AS referral_fee_pct
            FROM accounting_sku_master
            WHERE store_id = ANY(${fbaStoreIds}) AND asin IS NOT NULL AND asin <> ''
            GROUP BY store_id, asin
          ),
          cur AS (
            SELECT o.store_id, o.sku,
              SUM(CASE WHEN COALESCE(o.item_price, 0) = 0 THEN 0
                ELSE COALESCE(sm.amazon_fee, af.amazon_fee, 0) * COALESCE(o.quantity, 1)
                   + COALESCE(sm.referral_fee_pct, af.referral_fee_pct, 0) * COALESCE(o.item_price, 0) * ${tx.unsafe(FX_SQL)} END)::float AS est_fee,
              SUM(CASE WHEN COALESCE(o.amazon_order_id, '') NOT LIKE 'S0%' AND COALESCE(o.item_price, 0) <> 0 THEN COALESCE(o.quantity, 1) ELSE 0 END)::int AS units
            FROM accounting_orders o
            LEFT JOIN asin_fees af ON af.store_id = o.store_id AND af.asin = o.asin
            LEFT JOIN accounting_sku_master sm ON sm.store_id = o.store_id AND sm.sku = o.sku
            WHERE o.store_id = ANY(${fbaStoreIds})
              AND o.fulfillment_channel = 'Amazon'
              AND o.date >= ${startDate}::date AND o.date <= ${endDate}::date AND o.date < CURRENT_DATE
              AND o.currency IN ('USD', 'CAD', 'MXN')
              AND LOWER(COALESCE(o.order_status, '')) NOT IN ('cancelled', 'canceled')
            GROUP BY o.store_id, o.sku
          )
          SELECT c.store_id, c.sku,
            to_char(make_date(lm.year, lm.month, 1), 'YYYY-MM') AS ref_ym,
            c.units,
            ROUND((c.est_fee / NULLIF(c.units, 0))::numeric, 2)::float AS est_unit,
            ROUND((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0))::numeric, 2)::float AS actual_unit,
            ROUND(((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0)))::numeric, 2)::float AS diff_per_unit,
            ROUND((((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)::numeric, 2)::float AS total_diff
          FROM cur c
          JOIN latest_m lm ON lm.store_id = c.store_id
          JOIN accounting_sku_monthly sk ON sk.store_id = c.store_id AND sk.sku = c.sku
            AND sk.year = lm.year AND sk.month = lm.month AND sk.quantity > 0
          WHERE c.units > 0
            AND ABS((((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)) >= 1
          ORDER BY ABS((((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)) DESC
          LIMIT 2000
        `;
        csvRows = rows.map((r) => [
          storeNameMap.get(String(r.store_id)) ?? r.store_id,
          r.sku,
          r.ref_ym,
          r.units,
          r.est_unit,
          r.actual_unit,
          r.diff_per_unit,
          r.total_diff,
        ]);
      } else {
        headers = [
          "Store",
          "Năm",
          "Tháng",
          "SKU",
          "Status",
          "Quantity",
          "Revenue (USD)",
          "Amazon Fee Trans (USD)",
          "Amazon Fee Unrecognized (USD)",
          "Return Amount (USD)",
          "Ads Fee (USD)",
          "Basecost (USD)",
          "Storage Fee (USD)",
          "Placement Fee (USD)",
          "Long Term Fee (USD)",
          "Removal (USD)",
          "Adjustment (USD)",
          "Profit (USD)",
        ];
        const targetYear = parsed.year ?? Number(startDate.slice(0, 4));
        const rows = await tx<Record<string, unknown>[]>`
          SELECT store_id, year, month, sku, status,
            COALESCE(quantity, 0)::int AS quantity,
            ROUND(COALESCE(revenue, 0)::numeric, 2)::float AS revenue,
            ROUND(COALESCE(amazon_fee_trans, 0)::numeric, 2)::float AS amazon_fee_trans,
            ROUND(COALESCE(amazon_fee_unrecognized, 0)::numeric, 2)::float AS amazon_fee_unrecognized,
            ROUND(COALESCE(return_amount, 0)::numeric, 2)::float AS return_amount,
            ROUND(COALESCE(ads_fee, 0)::numeric, 2)::float AS ads_fee,
            ROUND(COALESCE(basecost, 0)::numeric, 2)::float AS basecost,
            ROUND(COALESCE(storage_fee, 0)::numeric, 2)::float AS storage_fee,
            ROUND(COALESCE(placement_fee, 0)::numeric, 2)::float AS placement_fee,
            ROUND(COALESCE(long_term_fee, 0)::numeric, 2)::float AS long_term_fee,
            ROUND(COALESCE(removal, 0)::numeric, 2)::float AS removal,
            ROUND(COALESCE(adjustment, 0)::numeric, 2)::float AS adjustment,
            ROUND(COALESCE(profit, 0)::numeric, 2)::float AS profit
          FROM accounting_sku_monthly
          WHERE store_id = ANY(${targetIds})
            AND year = ${targetYear}
            ${parsed.month ? tx`AND month = ${parsed.month}` : tx``}
          ORDER BY month DESC, revenue DESC NULLS LAST
          LIMIT 5000
        `;
        csvRows = rows.map((r) => [
          storeNameMap.get(String(r.store_id)) ?? r.store_id,
          r.year,
          r.month,
          r.sku,
          r.status ?? "",
          r.quantity,
          r.revenue,
          r.amazon_fee_trans,
          r.amazon_fee_unrecognized,
          r.return_amount,
          r.ads_fee,
          r.basecost,
          r.storage_fee,
          r.placement_fee,
          r.long_term_fee,
          r.removal,
          r.adjustment,
          r.profit,
        ]);
      }
    });

    const csv = buildCsv(headers, csvRows);
    const storeSlug = targets.length === 1 ? targets[0].name.replace(/[^A-Za-z0-9_-]+/g, "_") : "all_stores";
    const filename = `reconciliation_${parsed.type}_${storeSlug}_${today}.csv`;

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không xuất được file đối soát.", 500);
  }
}
