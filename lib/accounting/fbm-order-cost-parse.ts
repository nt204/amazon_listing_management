// Đọc file đơn xưởng FBM thành Basecost theo Order ID (dùng chung mọi store FBM).
// - File Order_*.xlsx: "Order ID" + "Total Fee" — Total Fee là tổng của đơn: Order ID trùng chỉ lấy 1 dòng (dòng đầu).
// - File export Printway: "OrderName" (= Amazon Order ID) + "NetPrice" — NetPrice tính theo từng dòng sản phẩm
//   (dòng đầu gồm phí ship, dòng sau rẻ hơn) nên cộng các dòng của đơn; dòng lặp lại (cùng PWOrderId + ItemSku) bỏ.

export interface FbmOrderCost {
  orderId: string;
  totalFee: number;
}

export interface FbmCostParseResult {
  rows: FbmOrderCost[];
  orderColumn: string;
  feeColumn: string;
  /** dedupe = Total Fee theo đơn; sum_lines = NetPrice theo dòng, cộng lại */
  mode: "dedupe" | "sum_lines";
  sourceRows: number;
  /** Dòng bỏ vì trùng Order ID (dedupe) hoặc trùng dòng sản phẩm (sum_lines) */
  duplicates: number;
  /** Dòng thiếu Order ID hoặc phí không phải số */
  skipped: number;
}

const norm = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const ORDER_HEADERS = ["orderid", "amazonorderid", "orderno", "ordernumber", "madon", "ordername"];
const FEE_HEADERS = ["totalfee", "netprice", "totalcost", "basecost", "tongphi", "total", "fee"];
const LINE_FEE_HEADERS = new Set(["netprice"]);
const LINE_KEY_HEADERS = ["pworderid", "itemsku", "lineitemid", "itemid"];

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

export function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "object") {
    const v = value as { text?: unknown; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(v.richText)) return v.richText.map((p) => p.text).join("");
    if (v.text != null) return cellText(v.text);
    if (v.result != null) return cellText(v.result);
    if (value instanceof Date) return value.toISOString();
    return "";
  }
  return String(value).trim();
}

export function parseFee(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? round4(value) : null;
  if (value && typeof value === "object" && "result" in value) return parseFee((value as { result: unknown }).result);
  const text = cellText(value).replace(/[$,\s]/g, "");
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? round4(n) : null;
}

/** Tìm dòng tiêu đề (trong 10 dòng đầu) có cột Order ID và cột phí. */
function findHeader(table: unknown[][]) {
  for (let r = 0; r < Math.min(10, table.length); r++) {
    const keys = (table[r] ?? []).map(norm);
    const orderKey = ORDER_HEADERS.find((k) => keys.includes(k));
    const feeKey = FEE_HEADERS.find((k) => keys.includes(k));
    if (orderKey && feeKey) {
      return {
        row: r,
        order: keys.indexOf(orderKey),
        fee: keys.indexOf(feeKey),
        feeKey,
        lineKeys: LINE_KEY_HEADERS.map((k) => keys.indexOf(k)).filter((i) => i >= 0),
        labels: (table[r] ?? []).map(cellText),
      };
    }
  }
  return null;
}

/** null = bảng không có cột Order ID + phí. */
export function parseFbmCostTable(table: unknown[][]): FbmCostParseResult | null {
  const header = findHeader(table);
  if (!header) return null;
  const sumLines = LINE_FEE_HEADERS.has(header.feeKey);
  const totals = new Map<string, number>();
  const seenLines = new Set<string>();
  let sourceRows = 0;
  let duplicates = 0;
  let skipped = 0;

  for (const row of table.slice(header.row + 1)) {
    if (!row || row.every((c) => cellText(c) === "")) continue;
    sourceRows++;
    const orderId = cellText(row[header.order]);
    const fee = parseFee(row[header.fee]);
    if (!orderId || fee == null) {
      skipped++;
      continue;
    }
    if (sumLines) {
      if (header.lineKeys.length) {
        const lineKey = [orderId, ...header.lineKeys.map((i) => cellText(row[i]))].join("\u0001");
        if (seenLines.has(lineKey)) {
          duplicates++;
          continue;
        }
        seenLines.add(lineKey);
      }
      totals.set(orderId, round4((totals.get(orderId) ?? 0) + fee));
    } else if (totals.has(orderId)) {
      duplicates++;
    } else {
      totals.set(orderId, fee);
    }
  }

  return {
    rows: [...totals].map(([orderId, totalFee]) => ({ orderId, totalFee })),
    orderColumn: header.labels[header.order],
    feeColumn: header.labels[header.fee],
    mode: sumLines ? "sum_lines" : "dedupe",
    sourceRows,
    duplicates,
    skipped,
  };
}

/** Dòng dán tay: Order ID trùng thì lấy dòng sau cùng. */
export function normalizeManualCosts(input: { orderId?: unknown; totalFee?: unknown }[]) {
  const totals = new Map<string, number>();
  const invalid: string[] = [];
  for (const item of input) {
    const orderId = cellText(item.orderId);
    const fee = parseFee(item.totalFee);
    if (!orderId && fee == null) continue;
    if (!orderId || fee == null) {
      invalid.push(orderId || cellText(item.totalFee));
      continue;
    }
    totals.set(orderId, fee);
  }
  return { rows: [...totals].map(([orderId, totalFee]) => ({ orderId, totalFee })), invalid };
}
