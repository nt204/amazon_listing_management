import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import type { AppIdea, AppReport } from "../lib/rnd/store-agent/app-report";
import { plPlan } from "../lib/rnd/store-agent/phoi-facts";
import { makeDays, nicheTotal, sopData } from "../lib/rnd/store-agent/sop-data";
import { sopFile, sopFileName } from "../lib/rnd/store-agent/sop-file";

const word = (keyword: string, volume: number, products = 1000) => ({ keyword, volume, products, date: "2026-12-28", iq: null });
function idea(o: { niche: string; phoi?: string; base?: number | null; words?: number; volume?: number } & Omit<Partial<AppIdea>, "base">): AppIdea {
  const { niche, phoi = "glass ornament", base = 1.32, words = 3, volume = 1200, ...rest } = o;
  const plan = plPlan({ year: 2026, running: false, pair: null, phoi: null, ownPrice: null, marketPrice: 15.99, fba: 3.91, quote: base == null ? null : { price: base, bulk: null, from: "giá Ella báo trong file" } });
  return {
    direction: "ngach_moi", niche, phoi, decision: "Nên làm", reason: "Khách hay mua làm quà.", keywords: [], season: { usual: 0, peak: 3057, peakMonth: 12, seasonal: true }, seasonKeyword: `${niche} ornament`,
    phoiPrice: { mid: 12.95, scope: "phoi" }, ownPrice: null, marketPrice: null, crowd: 27, edge: { seen: "Gỗ cắt hình", gap: "Chữ nhỏ", ours: "Chữ to", worth: "Kính nặng tay", quotes: [{ asin: "B0", text: "flat" }] },
    demand: { from: "2026-12-22", to: "2026-12-28", item: { list: Array.from({ length: words }, (_, i) => word(`${niche} ornament ${i}`, volume)) }, gift: { list: [word(`${niche} gifts`, 500, 5000)] }, other: [] },
    cost: {
      sups: base == null ? [] : [{ sup: "Ella", name: "Glass Ornament", price: base, moq: 50, lead: "SX 10 ngày - đi hàng 20-30 ngày", size: null, weight: "115-120g" }], lots: [], trial: null,
      facts: {
        plan, fee: { fba: 3.91, lo: 3.91, hi: 3.91, skus: 49, lb: 0.65, from: null }, lead: null, order: null,
        words: { kind: "ornament", exact: null, top: [40_000, 30_000, 20_000].map((v, i) => ({ keyword: `ornament ${i}`, volume: v, date: null })) },
        scale: { kind: "ornament kính", niches: 253, strong: 500, personal: 1, sets: 1, boxed: 1, tried: 78, won: 36 }, options: { personal: "Được", pack: "Hộp quà", bundle: "Chưa nên" },
      },
    },
    ...rest,
  } as unknown as AppIdea;
}
const report = (...ideas: AppIdea[]) => ({ store: "EKASPEEK", year: 2026, ideas }) as unknown as AppReport;
const open = (niche: string, phoi = "glass ornament") => ({ niche, phoi });

/** Tính lại công thức trong file, đủ các hàm file đang dùng. */
function evaluate(ws: ExcelJS.Worksheet, ref: string): unknown {
  const v = ws.getCell(ref).value;
  if (v == null) return null;
  if (typeof v !== "object" || !("formula" in v)) return v;
  const range = (a: string, b: string) => {
    const [p, q] = [ws.getCell(a), ws.getCell(b)], out: unknown[] = [];
    for (let r = +p.row; r <= +q.row; r++) for (let c = +p.col; c <= +q.col; c++) out.push(evaluate(ws, ws.getCell(r, c).address));
    return out;
  };
  const nums = (l: unknown[]) => l.flat().filter((x): x is number => typeof x === "number");
  const fn = {
    R: range, V: (a: string) => evaluate(ws, a), SUM: (...l: unknown[]) => nums(l).reduce((a, b) => a + b, 0), COUNT: (...l: unknown[]) => nums(l).length, AVERAGE: (...l: unknown[]) => nums(l).reduce((a, b) => a + b, 0) / nums(l).length,
    ISNUMBER: (x: unknown) => typeof x === "number", ROUND: (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d, SUMPRODUCT: (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0),
  };
  const js = v.formula!.split(/("[^"]*")/).map((part, i) => (i % 2 ? part : part.replace(/\$/g, "").replace(/([A-Z]+\d+):([A-Z]+\d+)|\b([A-Z]+\d+)\b/g, (_, a, b, c) => (a ? `R('${a}','${b}')` : `V('${c}')`)).replace(/&/g, "+").replace(/(?<![<>])=/g, "==="))).join("");
  // IF phải tính lười, không thì nhánh thiếu số cũng chạy
  const lazy = (s: string): string => {
    const at = s.indexOf("IF(");
    if (at < 0) return s;
    let depth = 0, text = false, from = at + 3;
    const args: string[] = [];
    for (let i = at + 3; i < s.length; i++) {
      if (s[i] === '"') text = !text;
      if (text) continue;
      if (s[i] === "(") depth++;
      else if (s[i] === ")" && depth-- === 0) { args.push(s.slice(from, i)); return `${s.slice(0, at)}(${lazy(args[0])}?${lazy(args[1])}:${lazy(args[2])})${lazy(s.slice(i + 1))}`; }
      else if (s[i] === "," && depth === 0) { args.push(s.slice(from, i)); from = i + 1; }
    }
    throw new Error(s);
  };
  return new Function(...Object.keys(fn), `return ${lazy(js.replace(/<===/g, "<=").replace(/>===/g, ">="))}`)(...Object.values(fn));
}
async function open2(r: AppReport, pair: { niche: string; phoi: string }) {
  const data = sopData(r, pair)!;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await sopFile(data)) as never);
  return { data, phoi: wb.worksheets[0], niches: wb.worksheets[1] };
}
/** Số ghi sẵn cạnh công thức phải đúng bằng số Excel sẽ tính ra. */
function sameAsFormula(ws: ExcelJS.Worksheet) {
  let count = 0;
  ws.eachRow((row) => row.eachCell((cell) => {
    const v = cell.value;
    if (!v || typeof v !== "object" || !("formula" in v)) return;
    count++;
    const got = evaluate(ws, cell.address), want = v.result ?? "";
    if (typeof got === "number") assert.ok(Math.abs(got - Number(want)) < 0.006, `${ws.name} ${cell.address}: ${got} khác ${String(want)}`);
    else assert.equal(want, got ?? "", `${ws.name} ${cell.address}`);
  }));
  return count;
}

test("SOP tab 1: P/L theo công thức của file, chấm đủ sáu mục và ra kết luận", async () => {
  const { phoi, niches, data } = await open2(report(idea({ niche: "nashville" })), open("nashville"));
  assert.ok(sameAsFormula(phoi) > 20);
  assert.ok(sameAsFormula(niches) >= 5);
  assert.equal(phoi.getCell("C20").value, 1.32);
  assert.equal(phoi.getCell("C21").value, 3.91);
  assert.equal(evaluate(phoi, "D32"), "TRIỂN KHAI");
  assert.equal(evaluate(phoi, "D9"), evaluate(phoi, "C32"));
  assert.equal(phoi.getCell("B15").value, "glass ornament");
  assert.equal(sopFileName(data), "SOP_RD_EKASPEEK_glass-ornament.xlsx");
});

test("SOP tab 1: thiếu giá vốn thì ghi chưa có, không chấm ROI, không kết luận", async () => {
  const { phoi } = await open2(report(idea({ niche: "pizza", phoi: "apron", base: null })), open("pizza", "apron"));
  sameAsFormula(phoi);
  assert.equal(phoi.getCell("C20").value, "chưa có");
  assert.equal(evaluate(phoi, "C29"), "chưa có");
  assert.equal(evaluate(phoi, "C30"), "");
  assert.equal(evaluate(phoi, "D32"), "Chưa đủ mục để kết luận");
  assert.match(String(phoi.getCell("E18").value), /Còn thiếu: giá vốn/);
});

test("SOP tab 1: lỗ khi test thì không ra Triển khai dù các mục khác điểm cao", async () => {
  const { phoi } = await open2(report(idea({ niche: "nashville", base: 6 })), open("nashville"));
  sameAsFormula(phoi);
  assert.equal(evaluate(phoi, "D32"), "LỖ KHI TEST, CHƯA NÊN LÀM");
});

test("SOP tab 1: ROI dưới 100% thì kết luận có nhắc xem lại", async () => {
  const { phoi } = await open2(report(idea({ niche: "nashville", base: 2 })), open("nashville"));
  sameAsFormula(phoi);
  assert.equal(evaluate(phoi, "D32"), "TRIỂN KHAI (ROI dưới 100%, xem lại)");
});

test("SOP tab 2: ngách đang mở đứng đầu, sau đó điểm cao trước; bỏ ngách khác phôi, ngách team đã bỏ, cặp đang bán", () => {
  const r = report(idea({ niche: "low", volume: 100 }), idea({ niche: "opened", volume: 100 }), idea({ niche: "high" }), idea({ niche: "other", phoi: "mug" }), idea({ niche: "dropped" }), idea({ niche: "selling", direction: "hien_co" }), idea({ niche: "weak", decision: "Chưa đủ căn cứ" }));
  const d = sopData(r, open("opened"), [], [{ niche: "dropped", phoi: "glass ornament", status: "rejected" } as never])!;
  assert.deepEqual(d.niches.map((x) => x.niche), ["opened", "high", "low"]);
  assert.equal(sopData(r, open("gone")), null);
  assert.equal(sopData(report(...Array.from({ length: 30 }, (_, i) => idea({ niche: `n${i}` }))), open("n29"))!.niches.length, 20);
});

test("SOP tab 2: chấm theo mốc của file, thiếu số thì để trống", () => {
  const [full] = sopData(report(idea({ niche: "a" })), open("a"))!.niches;
  // 4.100 lượt → 5; IQ (1200×3+100)/4 = 925 → 5; có dịp → 4; giá mình cao hơn 23% → 4; có lời khách → 5
  assert.equal(nicheTotal(full)!.toFixed(2), "4.75");
  assert.match(full.insight, /27 mẫu.*vượt mức 5/);
  assert.match(full.wordsNote, /^Tổng 4 từ khoá, tra 22\/12\/2026–28\/12\/2026 \(SOP cần 10–20\)$/);
  const [bare] = sopData(report(idea({ niche: "a", season: null, edge: undefined, crowd: 9 })), open("a"))!.niches;
  assert.deepEqual([bare.score.trend, bare.score.insight, nicheTotal(bare)], [null, null, null]);
  assert.match(bare.insight, /không đạt/);
  const [many] = sopData(report(idea({ niche: "a", words: 40 })), open("a"))!.niches;
  assert.equal(many.words.length, 20);
  assert.equal(many.words.at(-1)!.keyword, "a gifts");
});

test("đọc ngày sản xuất sup ghi", () => {
  assert.deepEqual(makeDays("SX 10 ngày - đi hàng 20-30 ngày"), { days: 10, split: true });
  assert.deepEqual(makeDays("30-45 ngày"), { days: 30, split: false });
  assert.equal(makeDays(null), null);
});
