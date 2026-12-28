// Tab TỒN của Inventory — xem lib/accounting/inventory-ton-db.ts. ?format=xlsx để tải file Excel.
import ExcelJS from "exceljs";
import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { requireStoreAccess } from "@/lib/accounting/access";
import { ageLines, feeLines, projectedFeeLines, volumeLines, type InfoLine } from "@/lib/accounting/ton-info-lines";
import { queryInventoryTon } from "@/lib/accounting/inventory-ton-db";
import { getDatabaseClient } from "@/lib/db";

function vnYear(): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric" }).format(new Date()));
}

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id");
    if (!storeId) return Response.json({ error: "store_id is required" }, { status: 400 });
    await requireStoreAccess(actor, storeId, "FBA");

    const yearParam = Number(searchParams.get("year"));
    const year = Number.isInteger(yearParam) && yearParam >= 2024 && yearParam <= 2100 ? yearParam : vnYear();
    // ?date=YYYY-MM-DD: cột tồn Amazon của ngày đó (bỏ trống = mới nhất)
    const result = await queryInventoryTon(storeId, year, searchParams.get("date"));

    if (searchParams.get("format") !== "xlsx") return Response.json(result);

    const sql = await getDatabaseClient();
    const [store] = await sql<{ name: string }[]>`SELECT name FROM stores WHERE id = ${storeId}`;
    const buffer = await buildWorkbook(result.rows, year, result.hasFbaStock ? result.stockDate : null);
    const fileName = `TON_${(store?.name || "store").replace(/[^\w-]+/g, "_")}_${year}.xlsx`;
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được tab TỒN.", 500);
  }
}

type Row = Awaited<ReturnType<typeof queryInventoryTon>>["rows"][number];

async function buildWorkbook(rows: Row[], year: number, stockDate: string | null): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("TỒN", { views: [{ state: "frozen", xSplit: 4, ySplit: 1 }] });
  const money = '"$"#,##0.00';
  // Nhãn tháng của cột phí lưu kho: tháng của ngày tồn (như trên màn hình)
  const m = (() => {
    const d = stockDate ?? new Date().toISOString().slice(0, 10);
    const y = Number(d.slice(0, 4));
    const mo = Number(d.slice(5, 7));
    return { cur: `T${mo}`, next: mo === 12 ? `T1/${y + 1}` : `T${mo + 1}` };
  })();
  const cols: { header: string; key: string; width: number; fmt?: string; fill: string; lines?: (r: Row) => InfoLine[] }[] = [
    { header: "Product Type", key: "product_type", width: 18, fill: "FFFF9900" },
    { header: "Mockup", key: "mockup_url", width: 12, fill: "FFFF9900" },
    { header: "SKU", key: "sku", width: 22, fill: "FFFF9900" },
    { header: "ASIN", key: "asin", width: 15, fill: "FFFF9900" },
    { header: `Hàng tồn 1/1/${year}`, key: "ton_dau_nam", width: 12, fmt: "#,##0", fill: "FFFF9900" },
    { header: "Tổng giá trị tồn đầu năm", key: "gtri_dau_nam", width: 14, fmt: money, fill: "FFFF9900" },
    { header: "SL ĐI HÀNG /NĂM", key: "sl_di_hang", width: 12, fmt: "#,##0", fill: "FFFF9900" },
    { header: "TIỀN HÀNG/NĂM", key: "tien_hang", width: 15, fmt: money, fill: "FFFF9900" },
    { header: "BASECOST", key: "basecost", width: 12, fmt: money, fill: "FFFF9900" },
    { header: "LƯỢNG BÁN /NĂM", key: "luong_ban", width: 11, fmt: "#,##0", fill: "FFFF9900" },
    { header: "TỒN", key: "ton", width: 10, fmt: "#,##0", fill: "FFFF9900" },
    { header: "Inventory (FBA)", key: "fba_total", width: 12, fmt: "#,##0", fill: "FFFFFF00" },
    { header: "AWD", key: "awd_total", width: 10, fmt: "#,##0", fill: "FFFFFF00" },
    { header: "Total (AMAZON)", key: "total_amazon", width: 13, fmt: "#,##0", fill: "FFFFFF00" },
    { header: "Tổng giá trị tồn", key: "gtri_ton", width: 14, fmt: money, fill: "FFFFFF00" },
    { header: "Volume 1 cái / tổng (cu.ft), cân nặng 1 cái (lb)", key: "volume_info", width: 18, fill: "FFFFFF00", lines: volumeLines },
    { header: "Số ngày lưu kho (cái)", key: "age_info", width: 17, fill: "FFFFFF00", lines: ageLines },
    { header: "Phí lưu kho tháng (hàng >180 ngày)", key: "aged_fee_info", width: 18, fill: "FFFFFF00", lines: feeLines },
    { header: "Phí lưu kho quá hạn dự kiến", key: "projected_fee_info", width: 18, fill: "FFFFFF00", lines: projectedFeeLines },
    { header: "Removal fee 1 cái", key: "removal_fee_unit", width: 12, fmt: money, fill: "FFFFFF00" },
    { header: "Removal fee tổng", key: "removal_fee_total", width: 14, fmt: money, fill: "FFFFFF00" },
    { header: "Tiền thanh lý nhận về 1 cái", key: "liquidation_fee_unit", width: 13, fmt: money, fill: "FFFFFF00" },
    { header: "Tiền thanh lý nhận về tổng", key: "liquidation_fee_total", width: 14, fmt: money, fill: "FFFFFF00" },
    { header: `Tổng phí lưu kho ${m.cur}`, key: "storage_total_usd", width: 14, fmt: money, fill: "FFFFFF00" },
    { header: `Phí lưu kho ${m.next}`, key: "storage_next_month_usd", width: 13, fmt: money, fill: "FFFFFF00" },
  ];
  ws.columns = cols.map((c) => ({ header: c.header, key: c.key as string, width: c.width }));
  const infoCols = cols.flatMap((c, i) => (c.lines ? [{ index: i + 1, key: c.key, lines: c.lines }] : []));
  for (const r of rows) {
    const info = infoCols.map((c) => ({ ...c, text: c.lines(r).map((l) => (l.label ? `${l.label}: ${l.value}` : l.value)) }));
    const row = ws.addRow({ ...r, ...Object.fromEntries(info.map((c) => [c.key, c.text.join("\n") || null])) });
    for (const c of info) row.getCell(c.index).alignment = { wrapText: true, vertical: "top" };
    const lineCount = Math.max(1, ...info.map((c) => c.text.length));
    if (lineCount > 1) row.height = lineCount * 15;
  }
  const header = ws.getRow(1);
  header.height = 60;
  cols.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.fill } };
    cell.font = { bold: true };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
    if (c.fmt) ws.getColumn(i + 1).numFmt = c.fmt;
  });
  if (stockDate) ws.getCell(1, cols.length + 1).value = `Tồn Amazon mới nhất: cuối ngày ${stockDate.split("-").reverse().join("/")}`;
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
