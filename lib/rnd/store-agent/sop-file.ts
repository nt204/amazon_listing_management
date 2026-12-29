// Điền file SOP R&D từ khung sop-template.xlsx (tab 1 và 2 của "QUY_TRINH_RD_PRODUCT_2026_CHUAN_SOP", đã xoá số của phôi mẫu).
import "server-only";

import path from "node:path";
import ExcelJS from "exceljs";
import { iqScore, nicheTotal, volumeScore, type SopData } from "./sop-data";

const TEMPLATE = path.join(process.cwd(), "lib/rnd/store-agent/sop-template.xlsx");
const NONE = "chưa có";
const TOP: Partial<ExcelJS.Alignment> = { horizontal: "left", vertical: "top", wrapText: true };
const MID: Partial<ExcelJS.Alignment> = { horizontal: "center", vertical: "middle", wrapText: true };
/** Số dòng chữ khi ô rộng chừng `wide` ký tự. */
const rowsOf = (text: string, wide: number) => text.split("\n").reduce((s, l) => s + Math.max(1, Math.ceil(l.length / wide)), 0);

function fillPhoi(ws: ExcelJS.Worksheet, d: SopData) {
  const { base: b } = d;
  const set = (ref: string, value: ExcelJS.CellValue) => { ws.getCell(ref).value = value; };
  // result đi kèm để chỗ xem trước không tự tính vẫn thấy số; Excel tính lại khi mở
  const calc = (ref: string, formula: string, result: number | string | null) => set(ref, { formula, result: result ?? undefined } as ExcelJS.CellFormulaValue);
  set("A14", `${d.store}: ${b.name}`);
  set("B15", b.name);
  const profit: Array<number | null> = [];
  for (const [c, m, tacos] of [["C", b.test, 0.3], ["D", b.win, 0.25]] as const) {
    set(`${c}20`, m.base ?? NONE);
    set(`${c}21`, m.fba ?? NONE);
    set(`${c}25`, m.price ?? NONE);
    for (const r of [20, 21, 22, 23, 24, 25, 26, 28]) ws.getCell(`${c}${r}`).numFmt = "0.00";
    const { price, base, fba } = m;
    if (price != null) {
      const ref = price * 0.15, ads = price * tacos, tax = ads * 0.1 + price * 0.01 + ref * 0.1, other = price * 0.03;
      calc(`${c}22`, `${c}25*0.15`, ref); calc(`${c}23`, `${c}28*0.1+${c}25*0.01+${c}22*0.1`, tax); calc(`${c}24`, `${c}25*0.03`, other); calc(`${c}28`, `${c}27*${c}25`, ads);
      const before = base == null || fba == null ? null : price - base - fba - ref - tax - other;
      profit.push(before == null || !base ? null : (before - ads) / base);
    } else profit.push(null);
    // Thiếu số thì để chữ "chưa có"; điền đủ là công thức tự chạy
    const ready = `COUNT(${c}20,${c}21,${c}25)=3`;
    const roi = profit.at(-1)!;
    const sum = roi == null ? NONE : roi * base! + price! * tacos;
    calc(`${c}26`, `IF(${ready},${c}25-(${c}20+${c}21+${c}22+${c}23+${c}24),"${NONE}")`, sum);
    calc(`${c}29`, `IF(${ready},(${c}26-${c}28)/${c}20,"${NONE}")`, roi ?? NONE);
    if (price == null) for (const r of [22, 23, 24, 28]) set(`${c}${r}`, null);
  }
  const roi = profit[0];
  const roiPoint = roi == null ? "" : roi > 1.5 ? 5 : roi > 1 ? 4 : 3;
  calc("C30", 'IF(ISNUMBER(C29),IF(C29>1.5,5,IF(C29>1,4,3)),"")', roiPoint);
  const points = [["F", b.score.demand, 0.25], ["G", b.score.make, 0.15], ["H", b.score.fba, 0.1], ["I", b.score.unique, 0.15], ["J", b.score.scale, 0.1]] as const;
  for (const [c, score, w] of points) {
    set(`${c}30`, score);
    calc(`${c}31`, `IF(ISNUMBER(${c}30),${c}30*${c}17,"")`, score == null ? "" : score * w);
  }
  calc("C31", 'IF(ISNUMBER(C30),C30*C17,"")', roiPoint === "" ? "" : roiPoint * 0.25);
  const full = roiPoint !== "" && points.every(([, s]) => s != null);
  const total = full ? Math.round((Number(roiPoint) * 0.25 + points.reduce((s, [, p, w]) => s + p! * w, 0)) * 100) / 100 : "";
  const filled = "COUNT(C30,F30,G30,H30,I30,J30)=6";
  calc("C32", `IF(${filled},ROUND(SUM(C31:J31),2),"")`, total);
  calc("D32", `IF(${filled},IF(C29<=0,"LỖ KHI TEST, CHƯA NÊN LÀM",IF(C32>4.2,"TRIỂN KHAI",IF(C32>=3.5,"TÌM THÊM PHƯƠNG ÁN CẢI TIẾN","BỎ"))&IF(C29<1," (ROI dưới 100%, xem lại)","")),"Chưa đủ mục để kết luận")`,
    total === "" ? "Chưa đủ mục để kết luận" : roi! <= 0 ? "LỖ KHI TEST, CHƯA NÊN LÀM" : `${total > 4.2 ? "TRIỂN KHAI" : total >= 3.5 ? "TÌM THÊM PHƯƠNG ÁN CẢI TIẾN" : "BỎ"}${roi! < 1 ? " (ROI dưới 100%, xem lại)" : ""}`);
  ws.getCell("D32").style = { ...ws.getCell("C32").style };
  ws.getCell("C32").numFmt = "0.00";
  for (let r = 18; r <= 30; r++) ws.getCell(`A${r}`).numFmt = "0";
  for (const c of "CFGHIJ") { ws.getCell(`${c}30`).numFmt = "0"; ws.getCell(`${c}31`).numFmt = "0.00"; }

  // SOP không ghi điểm cho ROI dưới 100%; lấy 3 như phôi mẫu trong file và nói rõ ở kết luận
  // Bảng tóm tắt đầu trang lấy điểm từ bảng dưới
  set("D2", b.name); set("E2", null);
  const summary = [roiPoint, ...points.map(([, s]) => s ?? "")];
  ["C30", "F30", "G30", "H30", "I30", "J30"].forEach((c, i) => calc(`D${3 + i}`, `IF(ISNUMBER(${c}),${c},"")`, summary[i]));
  calc("C9", "SUM(C3:C8)", 1);
  calc("D9", "C32", total);

  // Chữ từng mục: một ô chạy dọc cạnh bảng tiền
  const notes = [["E", b.notes.money, 36], ["F", b.notes.demand, 26], ["G", b.notes.make, 28], ["H", b.notes.fba, 24], ["I", b.notes.unique, 28], ["J", b.notes.scale, 24]] as const;
  for (const [c, text] of notes) {
    ws.mergeCells(`${c}18:${c}29`);
    set(`${c}18`, text);
    ws.getCell(`${c}18`).style = { ...ws.getCell(`${c}18`).style, numFmt: "General", font: { size: 11, name: "Calibri" }, alignment: TOP };
  }
  const height = Math.max(20, Math.ceil((Math.max(...notes.map(([, t, w]) => rowsOf(t, w))) * 16) / 12));
  for (let r = 18; r <= 29; r++) ws.getRow(r).height = height;
}

function fillNiches(ws: ExcelJS.Worksheet, d: SopData) {
  const styles = [28, 29, 30].map((r) => Array.from({ length: 8 }, (_, c) => ws.getCell(r, c + 1).style));
  ws.getCell("A22").value = `${d.store}, ${d.phoi}: DANH SÁCH / XẾP HẠNG NGÁCH TIỀM NĂNG`;
  ws.getCell("G27").value = `Target price: ${d.targetPrice == null ? NONE : `${d.targetPrice.toFixed(2)}$`}`;
  ws.getCell("I23").value = "Tổng điểm";
  ws.getCell("I23").style = ws.getCell("G23").style;
  ws.getColumn(8).width = 80;
  ws.getColumn(9).width = 14;
  let at = 28;
  d.niches.forEach((x, k) => {
    const first = at, last = at + Math.max(1, x.words.length) - 1, sum = last + 1, score = last + 2;
    for (let r = first; r <= score; r++) for (let c = 1; c <= 8; c++) ws.getCell(r, c).style = { ...styles[r === sum ? 1 : r === score ? 2 : 0][c - 1], font: { size: 11, name: "Calibri" }, alignment: MID };
    x.words.forEach((w, i) => {
      ws.getCell(first + i, 3).value = w.keyword;
      ws.getCell(first + i, 4).value = w.volume;
      ws.getCell(first + i, 5).value = w.iq;
    });
    const iq = x.words.flatMap((w) => (w.iq == null ? [] : [w.iq]));
    const volume = x.words.reduce((s, w) => s + w.volume, 0), avg = iq.length ? iq.reduce((a, b) => a + b, 0) / iq.length : null;
    const cell = (r: number, c: number, value: ExcelJS.CellValue) => { ws.getCell(r, c).value = value; };
    cell(first, 1, k + 1);
    cell(first, 2, x.niche);
    cell(first, 6, x.trend);
    cell(first, 7, x.price);
    cell(first, 8, x.insight);
    cell(sum, 3, x.wordsNote);
    cell(score, 3, "Điểm");
    if (x.words.length) {
      cell(sum, 4, { formula: `SUM(D${first}:D${last})`, result: volume });
      cell(score, 4, { formula: `IF(D${sum}>3000,5,IF(D${sum}>=1000,4,3))`, result: volumeScore(volume) });
    }
    if (avg != null) {
      cell(sum, 5, { formula: `AVERAGE(E${first}:E${last})`, result: avg });
      cell(score, 5, { formula: `IF(E${sum}>500,5,IF(E${sum}>100,4,3))`, result: iqScore(avg) });
    }
    [x.score.trend, x.score.price, x.score.insight].forEach((s, i) => cell(score, 6 + i, s));
    const total = nicheTotal(x);
    cell(score, 9, { formula: `IF(COUNT(D${score}:H${score})=5,SUMPRODUCT(D${score}:H${score},$D$25:$H$25),"Chưa đủ mục")`, result: total ?? "Chưa đủ mục" });
    for (let r = first; r <= sum; r++) for (const c of [4, 5]) ws.getCell(r, c).numFmt = "#,##0";
    for (let c = 3; c <= 9; c++) ws.getCell(score, c).style = { ...ws.getCell(score, c).style, font: { ...ws.getCell(score, c).style.font, bold: true, size: 12 }, alignment: MID, border: { bottom: { style: "thin", color: { argb: "FF94A3B8" } } } };
    ws.getCell(score, 9).numFmt = "0.00";
    // Tên ngách và phần chữ chạy dọc cả khối từ khoá
    for (const c of [1, 2, 6, 7, 8]) ws.mergeCells(first, c, sum, c);
    ws.getCell(first, 2).font = { ...ws.getCell(first, 2).font, bold: true };
    ws.getCell(first, 8).alignment = TOP;
    const need = Math.max(rowsOf(x.insight, 78), rowsOf(x.trend, 34), rowsOf(x.price, 26)) * 16;
    const height = Math.max(18, Math.ceil(need / (sum - first + 1)));
    for (let r = first; r <= sum; r++) ws.getRow(r).height = height;
    ws.getRow(sum).height = Math.max(height, 34);
    ws.getRow(score).height = 24;
    at = score + 1;
  });
}

export async function sopFile(d: SopData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(TEMPLATE);
  const [phoi, niches] = wb.worksheets;
  fillPhoi(phoi, d);
  fillNiches(niches, d);
  wb.calcProperties = { ...wb.calcProperties, fullCalcOnLoad: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
export const sopFileName = (d: Pick<SopData, "store" | "phoi">) => `SOP_RD_${slug(d.store)}_${slug(d.phoi)}.xlsx`;
