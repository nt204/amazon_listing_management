import "server-only";

import ExcelJS from "exceljs";

export interface UploadedAgentFile {
  name: string;
  mimeType: string;
  dataBase64: string;
}

const MAX_ROWS_PER_SHEET = 60;
const MAX_COLS_PER_ROW = 20;
const MAX_TEXT_CHARS = 16_000;

function formatCellValue(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return String(v.result ?? "");
    if ("text" in v && typeof v.text === "string") return v.text;
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return JSON.stringify(v);
  }
  return String(v).replace(/\r?\n/g, " ").trim();
}

function parseCsvLines(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

function formatTablePreview(sheetName: string, rows: string[][]): string {
  const totalRows = rows.length;
  const shown = rows.slice(0, MAX_ROWS_PER_SHEET).map((r) => r.slice(0, MAX_COLS_PER_ROW));
  const lines = shown.map((r, idx) => `${idx === 0 ? "HEADER" : `R${idx}`}: ${r.join(" | ")}`);
  if (totalRows > MAX_ROWS_PER_SHEET) {
    lines.push(`... (còn ${totalRows - MAX_ROWS_PER_SHEET} dòng nữa, tổng ${totalRows} dòng)`);
  }
  return `[Sheet: ${sheetName} — ${totalRows} dòng]\n${lines.join("\n")}`;
}

export async function parseUploadedFileToText(file: UploadedAgentFile): Promise<string> {
  const buf = Buffer.from(file.dataBase64, "base64");
  const lower = file.name.toLowerCase();

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    try {
      const wb = new ExcelJS.Workbook();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await wb.xlsx.load(buf as any);
      const parts: string[] = [];
      for (const ws of wb.worksheets.slice(0, 4)) {
        const rows: string[][] = [];
        ws.eachRow({ includeEmpty: false }, (row) => {
          const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(formatCellValue);
          if (vals.some((v) => v !== "")) rows.push(vals);
        });
        if (rows.length) parts.push(formatTablePreview(ws.name, rows));
      }
      const body = parts.join("\n\n").slice(0, MAX_TEXT_CHARS);
      return `=== FILE ĐÍNH KÈM: ${file.name} ===\n${body || "(File Excel trống)"}`;
    } catch (err) {
      return `=== FILE ĐÍNH KÈM: ${file.name} ===\n(Không đọc được định dạng Excel này: ${err instanceof Error ? err.message : "lỗi parse"}. Nếu là .xls cũ, hãy lưu lại dạng .xlsx hoặc .csv.)`;
    }
  }

  const text = buf.toString("utf8").replace(/^\uFEFF/, "");
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const delimiter = lower.endsWith(".tsv") ? "\t" : text.includes("\t") && !text.includes(",") ? "\t" : ",";
    const rows = parseCsvLines(text, delimiter);
    return `=== FILE ĐÍNH KÈM: ${file.name} ===\n${formatTablePreview(file.name, rows).slice(0, MAX_TEXT_CHARS)}`;
  }

  return `=== FILE ĐÍNH KÈM: ${file.name} ===\n${text.slice(0, MAX_TEXT_CHARS)}`;
}

