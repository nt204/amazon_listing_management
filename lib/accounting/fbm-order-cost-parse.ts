// Đọc file đơn xưởng FBM thành Basecost theo Order ID (dùng chung mọi store FBM).
// - File Order_*.xlsx (Flashship): "Order ID" + "Total Fee" — Total Fee là tổng của đơn: Order ID trùng chỉ lấy 1 dòng (dòng đầu).
// - File export Printway: "OrderName" (= Amazon Order ID) + "NetPrice" — NetPrice tính theo từng dòng sản phẩm
//   (dòng đầu gồm phí ship, dòng sau rẻ hơn) nên cộng các dòng của đơn; dòng lặp lại (cùng PWOrderId + ItemSku) bỏ.
// - File export_order_info.xlsx (Printbelle): "Order_Id" + "Total_price(USD)" theo từng dòng sản phẩm → cộng các dòng
//   (khóa dòng Printbelle_Item_SKU). Đơn gửi lại ghi "<Order ID>R1" → đổi thành "RS-<Order ID>" như các xưởng khác.
// - File orders_export_*.merchize.store_*.csv (Merchize): "External number" + "Fulfillment cost" (tổng đơn ở dòng đầu,
//   dòng sau = 0) → cộng các dòng (khóa dòng Order Item ID).
// - File Orders.xlsx (Dreamship): 1 dòng / đơn, "reference_id" (= Amazon Order ID) + "total_cost" (tổng đơn sau giảm giá);
//   cột "order_id" là mã đơn Dreamship nên không dùng. Status (cancelled…) + payment_status (Refunded) như các xưởng khác.

export interface FbmOrderCost {
  orderId: string;
  totalFee: number;
  /** Cột Status của file đơn xưởng (vd "CANCELED - Cancel-Full - $8.70"); null = file không có cột Status / dán tay */
  status?: string | null;
}

/**
 * Đơn xưởng đã hủy (CANCELED…) hoặc hoàn 100% (REFUNDED - Refund 100%…) không tính basecost.
 * Giữ khớp với hàm SQL accounting_fbm_cost_excluded (db/migrations/238_fbm_order_cost_status.sql).
 */
export function isFbmCostExcluded(status: string | null | undefined): boolean {
  if (!status) return false;
  return /^\s*CANCEL/i.test(status) || /^\s*REFUNDED\b.*\b100\s*%/i.test(status) || /^\s*REFUNDED\s*$/i.test(status);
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
  /** Đơn hủy / hoàn 100% theo cột Status (vẫn lưu, không tính basecost) */
  excluded: number;
  /** Xưởng nhận ra theo mẫu file (Dreamship / Printway / Printbelle / Merchize / Flashship); null = không chắc */
  sup: string | null;
}

const norm = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

// Tên cột chấp nhận (so sau khi bỏ dấu, khoảng trắng, gạch): khớp đúng tên theo thứ tự ưu tiên trước,
// không có thì khớp gần đúng (ORDER_FUZZY / FEE_FUZZY).
export const ORDER_HEADER_LABELS = [
  "Order ID", "Amazon Order ID", "Order Number", "Order No", "OrderName", "Order", "External Order ID",
  "Marketplace Order ID", "Reference ID", "External number", "Mã đơn", "Mã đơn hàng", "Số đơn",
];
export const FEE_HEADER_LABELS = [
  "Total Fee", "NetPrice", "Total Cost", "Base Cost", "Total Base Cost", "Production Cost", "Fulfillment Cost",
  "Total Price", "Grand Total", "Total Amount", "Tổng phí", "Tổng tiền", "Chi phí", "Basecost", "Cost", "Fee", "Total",
];
const ORDER_HEADERS = ORDER_HEADER_LABELS.map(norm);
const FEE_HEADERS = FEE_HEADER_LABELS.map(norm);
// Mã đơn của xưởng (PWOrderId, Order Code…) không phải Order ID Amazon
const ORDER_FUZZY = (k: string) => /order(id|number|no)|madon/.test(k) && !/^pw|code|item|line/.test(k);
// Phí từng phần (ship, handle, thuế…) không phải tổng basecost
const FEE_FUZZY = (k: string) =>
  /total.*(fee|cost|price|amount)|(fee|cost)total|basecost|tongphi/.test(k) && !/ship|handl|tax|discount|refund|item/.test(k);
// Phí theo dòng sản phẩm → cộng các dòng của đơn: Printway NetPrice, Printbelle Total_price(USD), Merchize Fulfillment cost
const LINE_FEE_HEADERS = new Set(["netprice", "totalpriceusd", "fulfillmentcost"]);
// Chỉ đúng tên cột (không lấy "Tracking Status", "Item fulfillment status"). Merchize: Fulfillment status.
const STATUS_HEADERS = ["status", "orderstatus", "fulfillmentstatus", "trangthai"];
// Merchize / Printway: Payment status = "refunded" (hoàn toàn bộ) thì ghi Status "refunded"
const PAYMENT_STATUS_HEADERS = ["paymentstatus"];
// Dreamship: có "reference_id" + "total_cost" thì mã đơn Amazon nằm ở reference_id (order_id là mã đơn Dreamship)
const DREAMSHIP_ORDER = "referenceid";
const DREAMSHIP_FEE = "totalcost";
/**
 * Xưởng của file theo các cột đặc trưng của mẫu export. File chỉ có Order ID + Total Fee chung chung thì không đoán → null
 * (cột Sup của bảng Basecost FBM lấy theo Bảng mã FBM).
 */
export function detectFactorySup(keys: string[]): string | null {
  const has = (k: string) => keys.includes(k);
  if (has(DREAMSHIP_ORDER) && has(DREAMSHIP_FEE)) return "Dreamship";
  if (has("printbelleitemsku") || has("totalpriceusd")) return "Printbelle";
  if (has("pworderid") || has("netprice")) return "Printway";
  if (has("externalnumber") && has("fulfillmentcost")) return "Merchize";
  if (has("ordercode") && has("shipmentmethod") && has("totalfee")) return "Flashship";
  return null;
}

const LINE_KEY_HEADERS = ["pworderid", "itemsku", "lineitemid", "itemid", "printbelleitemsku", "orderitemid"];

// Printbelle ghi đơn gửi lại "111-2222222-3333333R1" → "RS-111-2222222-3333333" (R2 → RS-RS-…), để gộp vào đơn gốc.
export function normalizeFactoryOrderId(orderId: string): string {
  const m = /^(\d{3}-\d{7}-\d{7})R(\d{1,2})$/i.exec(orderId);
  return m ? `${"RS-".repeat(Math.max(1, Number(m[2])))}${m[1]}` : orderId;
}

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

function statusIndex(keys: string[], headers = STATUS_HEADERS) {
  for (const k of headers) {
    const i = keys.indexOf(k);
    if (i >= 0) return i;
  }
  return -1;
}

/** Tìm dòng tiêu đề (trong 10 dòng đầu) có cột Order ID và cột phí. */
function findHeader(table: unknown[][]) {
  for (let r = 0; r < Math.min(10, table.length); r++) {
    const keys = (table[r] ?? []).map(norm);
    const dreamship = keys.includes(DREAMSHIP_ORDER) && keys.includes(DREAMSHIP_FEE);
    const orderKey = dreamship ? DREAMSHIP_ORDER : (ORDER_HEADERS.find((k) => keys.includes(k)) ?? keys.find(ORDER_FUZZY));
    const feeKey = FEE_HEADERS.find((k) => keys.includes(k)) ?? keys.find(FEE_FUZZY);
    if (orderKey && feeKey) {
      return {
        row: r,
        order: keys.indexOf(orderKey),
        fee: keys.indexOf(feeKey),
        feeKey,
        lineKeys: LINE_KEY_HEADERS.map((k) => keys.indexOf(k)).filter((i) => i >= 0),
        status: statusIndex(keys),
        payment: statusIndex(keys, PAYMENT_STATUS_HEADERS),
        labels: (table[r] ?? []).map(cellText),
      };
    }
  }
  return null;
}

/** Dòng tiêu đề + cột tự nhận ra (null nếu không nhận ra) — để người dùng xem / chọn lại cột. */
export function describeFbmCostTable(table: unknown[][]) {
  const found = findHeader(table);
  // Không nhận ra: dòng tiêu đề = dòng nhiều giá trị khác nhau nhất trong 10 dòng đầu (bỏ qua dòng tên bảng / ô gộp phía trên)
  const filled = (r: unknown[] | undefined) => new Set((r ?? []).map(cellText).filter(Boolean)).size;
  const row = found?.row ?? table.slice(0, 10).reduce((best, r, i) => (filled(r) > filled(table[best]) ? i : best), 0);
  return {
    headerRow: row,
    headers: (table[row] ?? []).map(cellText),
    orderCol: found?.order ?? null,
    feeCol: found?.fee ?? null,
  };
}

/**
 * columns: cột người dùng chọn (chỉ số trong dòng tiêu đề); không truyền thì tự nhận theo tên cột.
 * null = không nhận ra cột mã đơn / cột phí.
 */
export function parseFbmCostTable(table: unknown[][], columns?: { order: number; fee: number }): FbmCostParseResult | null {
  let header = findHeader(table);
  if (columns) {
    const { headerRow } = describeFbmCostTable(table);
    const labels = (table[headerRow] ?? []).map(cellText);
    const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < labels.length;
    if (!valid(columns.order) || !valid(columns.fee) || columns.order === columns.fee) return null;
    const keys = labels.map(norm);
    header = {
      row: headerRow,
      order: columns.order,
      fee: columns.fee,
      feeKey: keys[columns.fee] ?? "",
      lineKeys: LINE_KEY_HEADERS.map((k) => keys.indexOf(k)).filter((i) => i >= 0),
      status: statusIndex(keys),
      payment: statusIndex(keys, PAYMENT_STATUS_HEADERS),
      labels,
    };
  }
  if (!header) return null;
  const sumLines = LINE_FEE_HEADERS.has(header.feeKey);
  const totals = new Map<string, number>();
  const statuses = new Map<string, string>();
  const seenLines = new Set<string>();
  let sourceRows = 0;
  let duplicates = 0;
  let skipped = 0;

  for (const row of table.slice(header.row + 1)) {
    if (!row || row.every((c) => cellText(c) === "")) continue;
    sourceRows++;
    const orderId = normalizeFactoryOrderId(cellText(row[header.order]));
    const fee = parseFee(row[header.fee]);
    if (!orderId || fee == null) {
      skipped++;
      continue;
    }
    const payment = header.payment >= 0 ? cellText(row[header.payment]) : "";
    const status = /^\s*refunded\s*$/i.test(payment) ? payment : header.status >= 0 ? cellText(row[header.status]) : "";
    if (status && !statuses.has(orderId)) statuses.set(orderId, status);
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

  const hasStatus = header.status >= 0 || header.payment >= 0;
  const rows: FbmOrderCost[] = [...totals].map(([orderId, totalFee]) =>
    hasStatus ? { orderId, totalFee, status: statuses.get(orderId) ?? null } : { orderId, totalFee },
  );
  return {
    rows,
    orderColumn: header.labels[header.order],
    feeColumn: header.labels[header.fee],
    mode: sumLines ? "sum_lines" : "dedupe",
    sourceRows,
    duplicates,
    skipped,
    excluded: rows.filter((r) => isFbmCostExcluded(r.status)).length,
    sup: detectFactorySup(header.labels.map(norm)),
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
