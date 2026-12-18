import { z } from "zod";
import { ApiError, authorize, routeErrorResponse } from "@/lib/api-guard";
import { filterAccessibleStores, getAccountingAccess, storeChannelsFor } from "@/lib/accounting/access";
import { listStores } from "@/lib/accounting/accounting-db";
import { renderHtmlToPng } from "@/lib/accounting/daily-report-image";
import { monthlyBasecostJoin } from "@/lib/accounting/workbook-parity-sql";
import { withAgentReadOnly } from "@/lib/agent-core/db-guard";

export const runtime = "nodejs";
export const maxDuration = 60;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FX_SQL = `CASE o.currency WHEN 'USD' THEN 1.0 WHEN 'CAD' THEN 0.738 WHEN 'MXN' THEN 0.056 ELSE 0 END`;

const querySchema = z.object({
  type: z.enum(["fee_discrepancy", "missing_cost", "missing_fee", "sku_monthly"]),
  store: z.string().trim().max(100).optional(),
  startDate: z.string().regex(DATE_RE).optional(),
  endDate: z.string().regex(DATE_RE).optional(),
  year: z.coerce.number().int().min(2020).max(2035).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  download: z.string().optional(),
});

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const usd = (v: unknown) => {
  const n = Number(v || 0);
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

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
      download: url.searchParams.get("download") ?? undefined,
    });

    const allStores = await listStores();
    const access = await getAccountingAccess(actor, allStores);
    const accessible = filterAccessibleStores(access, allStores);
    if (!accessible.length) throw new ApiError("Bạn không có quyền xem dữ liệu kế toán.", 403);

    let targets = accessible;
    if (parsed.store) {
      const match = accessible.find((s) => s.name.toLowerCase() === parsed.store!.toLowerCase());
      if (!match) throw new ApiError(`Không có quyền hoặc không tìm thấy store "${parsed.store}".`, 403);
      targets = [match];
    }

    const fbaStoreIds = targets
      .filter((s) => access.full || storeChannelsFor(access, s.id).includes("FBA"))
      .map((s) => s.id);
    const targetIds = targets.map((s) => s.id);
    const storeNameMap = new Map(targets.map((s) => [s.id, s.name]));

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
    const startDate = parsed.startDate ?? `${today.slice(0, 7)}-01`;
    const endDate = parsed.endDate ?? today;

    let title = "";
    let subtitle = `${targets.length === 1 ? targets[0].name : `${targets.length} stores`} · ${startDate} → ${endDate}`;
    let cols: string[] = [];
    let bodyRows: string[][] = [];

    await withAgentReadOnly(async (tx) => {
      if (parsed.type === "missing_cost") {
        title = "Đối soát: SKU thiếu giá vốn (FBA)";
        cols = ["Store", "SKU", "Units", "Revenue"];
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
          LIMIT 25
        `;
        bodyRows = rows.map((r) => [String(storeNameMap.get(String(r.store_id)) ?? r.store_id), String(r.sku), String(r.units), usd(r.revenue)]);
      } else if (parsed.type === "missing_fee") {
        title = "Đối soát: SKU thiếu phí FBA trong Bảng mã";
        cols = ["Store", "SKU", "Units", "Revenue"];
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
          LIMIT 25
        `;
        bodyRows = rows.map((r) => [String(storeNameMap.get(String(r.store_id)) ?? r.store_id), String(r.sku), String(r.units), usd(r.revenue)]);
      } else if (parsed.type === "fee_discrepancy") {
        title = "Đối soát: Phí Amazon ước tính vs Phí thật";
        cols = ["Store", "SKU", "Tháng", "Units", "Ước tính/u", "Thật/u", "Tổng lệch"];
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
            (c.est_fee / NULLIF(c.units, 0))::float AS est_unit,
            (-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0))::float AS actual_unit,
            (((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)::float AS total_diff
          FROM cur c
          JOIN latest_m lm ON lm.store_id = c.store_id
          JOIN accounting_sku_monthly sk ON sk.store_id = c.store_id AND sk.sku = c.sku
            AND sk.year = lm.year AND sk.month = lm.month AND sk.quantity > 0
          WHERE c.units > 0
            AND ABS((((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)) >= 1
          ORDER BY ABS((((-(COALESCE(sk.amazon_fee_trans, 0) + COALESCE(sk.amazon_fee_unrecognized, 0)) / NULLIF(sk.quantity, 0)) - (c.est_fee / NULLIF(c.units, 0))) * c.units)) DESC
          LIMIT 25
        `;
        bodyRows = rows.map((r) => [
          String(storeNameMap.get(String(r.store_id)) ?? r.store_id),
          String(r.sku),
          String(r.ref_ym),
          String(r.units),
          usd(r.est_unit),
          usd(r.actual_unit),
          usd(r.total_diff),
        ]);
      } else {
        const targetYear = parsed.year ?? Number(startDate.slice(0, 4));
        title = `Đối soát KQKD tháng (${targetYear}${parsed.month ? `/${String(parsed.month).padStart(2, "0")}` : ""})`;
        subtitle = `${targets.length === 1 ? targets[0].name : `${targets.length} stores`} · Top 25 SKU theo doanh thu`;
        cols = ["Store", "Tháng", "SKU", "Qty", "Revenue", "Ads", "Profit"];
        const rows = await tx<Record<string, unknown>[]>`
          SELECT store_id, month, sku, COALESCE(quantity, 0)::int AS quantity,
            revenue::float, ads_fee::float, profit::float
          FROM accounting_sku_monthly
          WHERE store_id = ANY(${targetIds}) AND year = ${targetYear}
            ${parsed.month ? tx`AND month = ${parsed.month}` : tx``}
          ORDER BY revenue DESC NULLS LAST
          LIMIT 25
        `;
        bodyRows = rows.map((r) => [
          String(storeNameMap.get(String(r.store_id)) ?? r.store_id),
          String(r.month),
          String(r.sku),
          String(r.quantity),
          usd(r.revenue),
          usd(r.ads_fee),
          usd(r.profit),
        ]);
      }
    });

    const ths = cols.map((c) => `<th>${esc(c)}</th>`).join("");
    const trs = bodyRows.length
      ? bodyRows.map((row) => `<tr>${row.map((cell, i) => `<td class="${i >= 2 ? "num" : ""}">${esc(cell)}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${cols.length}" style="text-align:center;color:#64748b;padding:24px;">Không có dòng lệch nào trong phạm vi đã chọn.</td></tr>`;

    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<style>
  body { margin:0; padding:28px; background:#f8fafc; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; color:#0f172a; }
  .card { background:#fff; border:1px solid #e2e8f0; border-radius:16px; overflow:hidden; box-shadow:0 4px 18px rgba(15,23,42,.06); }
  .head { padding:18px 22px; background:linear-gradient(135deg,#312e81,#4338ca); color:#fff; }
  .title { font-size:20px; font-weight:700; margin:0 0 4px; }
  .sub { font-size:13px; opacity:.88; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th { background:#f1f5f9; color:#334155; text-align:left; font-weight:600; padding:10px 14px; border-bottom:1px solid #e2e8f0; }
  td { padding:9px 14px; border-bottom:1px solid #f1f5f9; }
  td.num { font-variant-numeric:tabular-nums; }
  tr:nth-child(even) td { background:#fafafa; }
  .foot { padding:10px 22px; font-size:11px; color:#64748b; background:#f8fafc; border-top:1px solid #e2e8f0; }
</style></head><body>
  <div class="card">
    <div class="head"><div class="title">${esc(title)}</div><div class="sub">${esc(subtitle)}</div></div>
    <table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>
    <div class="foot">NCE Hub · Xuất tự động lúc ${esc(today)} (hiển thị tối đa 25 dòng đầu)</div>
  </div>
</body></html>`;

    const png = await renderHtmlToPng(html);
    const storeSlug = targets.length === 1 ? targets[0].name.replace(/[^A-Za-z0-9_-]+/g, "_") : "all_stores";
    const filename = `reconciliation_${parsed.type}_${storeSlug}_${today}.png`;

    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        ...(parsed.download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không xuất được ảnh đối soát.", 500);
  }
}

