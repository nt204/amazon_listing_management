import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { ApiError, authorize, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { requireStoreAccess } from "@/lib/accounting/access";
import { getStoreById } from "@/lib/accounting/accounting-db";
import { exportFbmPwCosts, listFbmPwCosts, saveFbmOrderCosts } from "@/lib/accounting/fbm-pw-db";
import {
  cellText,
  FEE_HEADER_LABELS,
  normalizeManualCosts,
  ORDER_HEADER_LABELS,
  parseFbmCostTable,
  type FbmCostParseResult,
} from "@/lib/accounting/fbm-order-cost-parse";

/** BASECOST FBM: danh sách Order ID + Total Fee khớp đơn của store (format=xlsx để xuất Excel theo bộ lọc hiện tại). */
export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id");
    if (!storeId) return Response.json({ error: "store_id is required" }, { status: 400 });
    await requireStoreAccess(actor, storeId, "FBM");
    const filter = {
      search: searchParams.get("search") || undefined,
      month: searchParams.get("month") || undefined,
    };

    if (searchParams.get("format") === "xlsx") {
      const store = await getStoreById(storeId);
      const rows = await exportFbmPwCosts(storeId, filter);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("BASECOST FBM");
      ws.columns = [
        { header: "Order ID", key: "order_id", width: 22 },
        { header: "Total Fee", key: "total_fee", width: 11 },
        { header: "Ngày đặt", key: "order_date", width: 12 },
        { header: "SKU", key: "skus", width: 26 },
        { header: "Số lượng", key: "quantity", width: 10 },
        { header: "Nguồn", key: "file_name", width: 30 },
      ];
      ws.views = [{ state: "frozen", ySplit: 1 }];
      const header = ws.getRow(1);
      header.font = { bold: true };
      header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF9900" } };
      ws.addRows(rows.map((r) => ({ ...r, file_name: r.source === "manual" ? "Nhập tay" : r.file_name })));
      ws.getColumn("total_fee").numFmt = "#,##0.00";
      const buffer = await wb.xlsx.writeBuffer();
      const storeName = (store?.name || "STORE").replace(/\s+/g, "_");
      const suffix = filter.month ? `_${filter.month}` : "";
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${storeName}_BASECOST_THANG_FBM${suffix}_${new Date().toISOString().slice(0, 10)}.xlsx"`,
        },
      });
    }

    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    const limit = Math.min(500, Math.max(1, Number(searchParams.get("limit")) || 100));
    return Response.json(await listFbmPwCosts(storeId, { ...filter, page, limit }));
  } catch (error) {
    return routeErrorResponse(error, "Không tải được Basecost FBM.", 500);
  }
}

async function parseUpload(file: File): Promise<FbmCostParseResult> {
  const wb = new ExcelJS.Workbook();
  const buffer = Buffer.from(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name)) await wb.csv.read(Readable.from(buffer));
  else await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  for (const ws of wb.worksheets) {
    const table: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      table.push((row.values as unknown[]).slice(1));
    });
    const parsed = parseFbmCostTable(table);
    if (parsed) return parsed;
  }
  throw new ApiError(
    `File "${file.name}" thiếu cột mã đơn hoặc cột phí. Mã đơn: ${ORDER_HEADER_LABELS.slice(0, 6).join(" / ")}…; ` +
      `phí: ${FEE_HEADER_LABELS.slice(0, 6).join(" / ")}…`,
    400,
  );
}

/**
 * Nhập Basecost FBM (dùng chung mọi store FBM, khớp store theo Order ID):
 * multipart "file" (Order_*.xlsx / export Printway) hoặc JSON { rows: [{ orderId, totalFee }] } dán tay.
 */
export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write", "accounting");
    const actorName = actor.email || actor.displayName || actor.userId || "system";
    const isJson = (request.headers.get("content-type") || "").includes("application/json");

    if (isJson) {
      const body = (await request.json()) as { store_id?: string; rows?: { orderId?: unknown; totalFee?: unknown }[] };
      if (!body.store_id) return Response.json({ error: "store_id is required" }, { status: 400 });
      await requireStoreAccess(actor, body.store_id, "FBM", "write");
      const { rows, invalid } = normalizeManualCosts(Array.isArray(body.rows) ? body.rows.slice(0, 50_000) : []);
      if (invalid.length) {
        return Response.json({ error: `Dòng thiếu Order ID hoặc Total Fee không phải số: ${invalid.slice(0, 5).join(", ")}` }, { status: 400 });
      }
      if (!rows.length) return Response.json({ error: "Chưa có dòng nào." }, { status: 400 });
      const saved = await saveFbmOrderCosts(rows, { source: "manual", actor: actorName });
      return Response.json({ ...saved, orders: rows.length });
    }

    enforceRequestSize(request, 50_000_000);
    const form = await request.formData();
    const storeId = cellText(form.get("store_id"));
    const file = form.get("file");
    if (!storeId) return Response.json({ error: "store_id is required" }, { status: 400 });
    if (!(file instanceof File)) return Response.json({ error: "Chưa chọn file." }, { status: 400 });
    await requireStoreAccess(actor, storeId, "FBM", "write");
    const parsed = await parseUpload(file);
    if (!parsed.rows.length) throw new ApiError(`File "${file.name}" không có dòng Order ID nào có phí.`, 400);
    const saved = await saveFbmOrderCosts(parsed.rows, { source: "file", fileName: file.name, actor: actorName });
    return Response.json({
      ...saved,
      orders: parsed.rows.length,
      file: file.name,
      columns: `${parsed.orderColumn} · ${parsed.feeColumn}`,
      mode: parsed.mode,
      sourceRows: parsed.sourceRows,
      duplicates: parsed.duplicates,
      skipped: parsed.skipped,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không nhập được Basecost FBM.", 500);
  }
}
