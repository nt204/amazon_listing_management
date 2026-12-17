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
  describeFbmCostTable,
  isFbmCostExcluded,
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
    const costStatusParam = searchParams.get("cost_status");
    const filter = {
      search: searchParams.get("search") || undefined,
      month: searchParams.get("month") || undefined,
      sup: searchParams.get("sup") || undefined,
      status: searchParams.get("status") || undefined,
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      costStatus:
        costStatusParam === "imported" || costStatusParam === "provisional"
          ? (costStatusParam as "imported" | "provisional")
          : undefined,
    };

    if (searchParams.get("format") === "xlsx") {
      const store = await getStoreById(storeId);
      const rows = await exportFbmPwCosts(storeId, filter);
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("BASECOST FBM");
      ws.columns = [
        { header: "Order ID", key: "order_id", width: 22 },
        { header: "Total Fee", key: "total_fee", width: 11 },
        { header: "Loại Basecost", key: "cost_status_label", width: 20 },
        { header: "Status", key: "status_text", width: 40 },
        { header: "Sup", key: "sup", width: 16 },
        { header: "Ngày đặt", key: "order_date", width: 12 },
        { header: "SKU", key: "skus", width: 26 },
        { header: "Số lượng", key: "quantity", width: 10 },
        { header: "Nguồn", key: "file_name", width: 30 },
      ];
      ws.views = [{ state: "frozen", ySplit: 1 }];
      const header = ws.getRow(1);
      header.font = { bold: true };
      header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF9900" } };
      ws.addRows(
        rows.map((r) => ({
          ...r,
          sup: r.sup ?? "",
          status_text: [
            ...(r.amz_cancelled ? ["Hủy trên Amazon"] : []),
            ...(r.statuses ?? []).map((x) => (x.order_id === r.order_id ? x.status : `${x.order_id}: ${x.status}`)),
          ].join("; "),
          cost_status_label: r.cost_status === "imported" ? "Basecost chuẩn (Sup)" : "Basecost tạm tính",
          file_name:
            r.cost_status === "provisional"
              ? "Tạm tính (Bảng mã)"
              : r.source === "manual"
                ? "Nhập tay"
                : r.file_name,
        })),
      );
      ws.getColumn("total_fee").numFmt = "#,##0.00";
      // Đơn xưởng hủy / hoàn 100%: chữ đỏ ở cột Status; đơn không tính basecost (basecost = 0) tô đỏ cả dòng
      ws.eachRow((row, n) => {
        const r = n > 1 ? rows[n - 2] : null;
        if (!r?.amz_cancelled && !r?.statuses?.some((x) => x.excluded)) return;
        if (!r.total_fee) {
          row.eachCell({ includeEmpty: true }, (cell) => {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" } };
            cell.font = { color: { argb: "FFB91C1C" } };
          });
        }
        row.getCell("status_text").font = { color: { argb: "FFDC2626" }, bold: true };
      });
      const buffer = await wb.xlsx.writeBuffer();
      const storeName = (store?.name || "STORE").replace(/\s+/g, "_");
      const suffix = (filter.month ? `_${filter.month}` : "") + (filter.from || filter.to ? `_${filter.from ?? ""}_${filter.to ?? ""}` : "");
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

/** Đọc file: sheet đầu tiên nhận ra cột Order ID + Total Fee (không có thì sheet đầu có dữ liệu). */
async function readUpload(file: File) {
  const wb = new ExcelJS.Workbook();
  const buffer = Buffer.from(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name)) await wb.csv.read(Readable.from(buffer));
  else await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheets = wb.worksheets.map((ws) => {
    const table: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      table.push((row.values as unknown[]).slice(1));
    });
    return { name: ws.name, table, info: describeFbmCostTable(table) };
  });
  const sheet =
    sheets.find((s) => s.info.orderCol != null && s.info.feeCol != null) ??
    sheets.find((s) => s.info.headers.some(Boolean));
  if (!sheet) throw new ApiError(`File "${file.name}" không có dữ liệu.`, 400);
  const parsed: FbmCostParseResult | null = parseFbmCostTable(sheet.table);
  return {
    sheet: sheet.name,
    headers: sheet.info.headers,
    orderCol: sheet.info.orderCol,
    feeCol: sheet.info.feeCol,
    parsed,
  };
}

const MISSING_COLUMNS = `File không có cột Order ID / Total Fee (nhận cả tên tương tự: ${ORDER_HEADER_LABELS.slice(1, 5).join(", ")}… / ${FEE_HEADER_LABELS.slice(1, 5).join(", ")}…).`;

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
    const upload = await readUpload(file);
    const { parsed } = upload;
    const summary = parsed && {
      orders: parsed.rows.length,
      // Tổng chỉ gồm đơn được tính (bỏ đơn xưởng hủy / hoàn 100%)
      total: Math.round(parsed.rows.reduce((sum, r) => sum + (isFbmCostExcluded(r.status) ? 0 : r.totalFee), 0) * 100) / 100,
      excluded: parsed.excluded,
      mode: parsed.mode,
      sup: parsed.sup,
      sourceRows: parsed.sourceRows,
      duplicates: parsed.duplicates,
      skipped: parsed.skipped,
    };

    // Bước 1: xem trước (không ghi gì) — cột nhận ra / đã chọn, 3 đơn đầu, tổng
    if (cellText(form.get("preview")) === "1") {
      return Response.json({
        file: file.name,
        sheet: upload.sheet,
        headers: upload.headers,
        orderCol: upload.orderCol,
        feeCol: upload.feeCol,
        sample: parsed?.rows.slice(0, 3) ?? [],
        ...(summary ?? {}),
        error: parsed ? (parsed.rows.length ? null : "Không có dòng nào có Order ID + Total Fee là số.") : MISSING_COLUMNS,
      });
    }

    // Bước 2: lưu
    if (!parsed) throw new ApiError(MISSING_COLUMNS, 400);
    if (!parsed.rows.length) throw new ApiError(`File "${file.name}" không có dòng nào có mã đơn + phí là số.`, 400);
    const saved = await saveFbmOrderCosts(parsed.rows, { source: "file", fileName: file.name, sup: parsed.sup, actor: actorName });
    return Response.json({
      ...saved,
      ...summary,
      file: file.name,
      columns: `${parsed.orderColumn} · ${parsed.feeColumn}`,
    });
  } catch (error) {
    return routeErrorResponse(error, "Không nhập được Basecost FBM.", 500);
  }
}
