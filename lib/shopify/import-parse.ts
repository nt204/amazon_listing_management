// Đọc file export của Shopify (orders, payment transactions) và các tab nhập tay của sheet kế toán.
// Thuần, không truy cập DB. Không đọc cột tên / email / địa chỉ khách.

export type Cell = string | number | boolean | Date | null | undefined;
export type Table = Cell[][];
export type TableKind = "orders" | "transactions" | "ads" | "basecost" | "skumap";

export interface ParsedOrder {
  orderCode: string;
  orderedAt: string;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  currency: string | null;
  subtotal: number | null;
  shipping: number | null;
  taxes: number | null;
  discount: number | null;
  total: number | null;
  refunded: number | null;
  cancelledAt: string | null;
  lines: { sku: string | null; title: string; vendor: string | null; quantity: number; unitPrice: number; isTip: boolean }[];
}
export interface ParsedTransaction {
  key: string;
  at: string;
  type: string;
  orderCode: string | null;
  amount: number;
  fee: number;
  net: number;
  currency: string | null;
  presentmentAmount: number | null;
  presentmentCurrency: string | null;
  cardBrand: string | null;
  payoutStatus: string | null;
  payoutDate: string | null;
}
export interface ParsedAds { storeName: string; day: string; campaign: string; spend: number }
export interface ParsedCost { orderCode: string; rawCode: string; isReship: boolean; cost: number }
export interface ParsedSku { storeName: string; sku: string; mockup: string; picMkt: string; picIdea: string }
export interface Parsed<T> { rows: T[]; errors: string[] }

const text = (v: Cell) => (v == null ? "" : v instanceof Date ? v.toISOString() : String(v)).trim();
const orNull = (v: Cell) => text(v) || null;
const headerKey = (v: Cell) => text(v).toLowerCase().replace(/\s+/g, " ");

/** "35,9" · "35.90" · "$1,234.50" · "1.234,50" · -12.5 → số; ô trống / không phải số → null. */
export function parseMoney(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = text(v).replace(/[$\s\u00a0]/g, "").replace(/^\((.+)\)$/, "-$1").replace(/−/g, "-");
  if (!s) return null;
  const comma = s.lastIndexOf(",");
  const dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

/** → "YYYY-MM-DD HH:MM" theo giờ ghi trong file (giờ store). Dạng có gạch chéo hiểu là ngày/tháng/năm. */
export function parseDateTime(v: Cell): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 16).replace("T", " ");
  const s = text(v);
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/);
  const vn = iso ? null : s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  const m = iso ? [iso[1], iso[2], iso[3], iso[4], iso[5]] : vn ? [vn[3], vn[2], vn[1], vn[4], vn[5]] : null;
  if (!m) return null;
  const [y, mo, d, h, mi] = m.map((x) => Number(x ?? 0));
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return date.toISOString().slice(0, 16).replace("T", " ");
}
const parseDay = (v: Cell) => parseDateTime(v)?.slice(0, 10) ?? null;

/** "#rv1332" → "rv1332"; không đúng dạng mã đơn → null. */
export function normalizeOrderCode(v: Cell): string | null {
  const s = text(v).replace(/^#/, "").toLowerCase();
  return /^[a-z]{0,10}-?\d{1,12}$/.test(s) ? s : null;
}

/** Mã ở tab Basecost: "RS-rv1011" và "rv1046R1" là hàng gửi lại → tính vào đơn gốc. */
export function parseCostCode(v: Cell): { orderCode: string; rawCode: string; isReship: boolean } | null {
  const rawCode = text(v).replace(/^#/, "");
  const stripped = rawCode.replace(/^RS-/i, "").replace(/(\d)R\d+$/i, "$1");
  const orderCode = normalizeOrderCode(stripped);
  return orderCode ? { orderCode, rawCode, isReship: stripped !== rawCode } : null;
}

export function detectTable(table: Table): TableKind | null {
  const h = new Set((table[0] ?? []).map(headerKey));
  const has = (...keys: string[]) => keys.every((k) => h.has(k));
  if (has("transaction date", "type", "order", "amount", "fee", "net")) return "transactions";
  if (has("name", "created at", "lineitem name", "lineitem quantity")) return "orders";
  if (has("order id", "netprice")) return "basecost";
  if (has("store", "sku", "mockup", "pic mkt")) return "skumap";
  if (has("date", "store") && !h.has("sku")) return "ads";
  return null;
}

function reader(table: Table) {
  const index = new Map<string, number>();
  (table[0] ?? []).forEach((c, i) => {
    const k = headerKey(c);
    if (k && !index.has(k)) index.set(k, i);
  });
  return (row: Cell[], name: string): Cell => {
    const i = index.get(name);
    return i == null ? null : row[i];
  };
}

export function parseTransactions(table: Table): Parsed<ParsedTransaction> {
  const get = reader(table);
  const rows: ParsedTransaction[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  table.slice(1).forEach((row, i) => {
    const type = text(get(row, "type")).toLowerCase();
    if (!type && !text(get(row, "transaction date"))) return;
    const at = parseDateTime(get(row, "transaction date"));
    const amount = parseMoney(get(row, "amount"));
    const fee = parseMoney(get(row, "fee"));
    const net = parseMoney(get(row, "net"));
    if (!type || !at || amount == null || fee == null || net == null) {
      errors.push(`Transaction dòng ${i + 2}: thiếu hoặc sai ngày, loại, Amount, Fee hoặc Net`);
      return;
    }
    // Khóa chống trùng khi nạp lại: Checkout có thể trống (điều chỉnh) nên kèm mã đơn, phút, loại, số tiền
    const orderCode = normalizeOrderCode(get(row, "order"));
    const base = [text(get(row, "checkout")).replace(/^#/, ""), orderCode ?? "", type, at, amount.toFixed(2)].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    rows.push({
      key: n > 1 ? `${base}|${n}` : base,
      at, type, orderCode, amount, fee, net,
      currency: orNull(get(row, "currency")),
      presentmentAmount: parseMoney(get(row, "presentment amount")),
      presentmentCurrency: orNull(get(row, "presentment currency")),
      cardBrand: orNull(get(row, "card brand")),
      payoutStatus: orNull(get(row, "payout status")),
      payoutDate: parseDay(get(row, "payout date")),
    });
  });
  return { rows, errors };
}

export function parseOrders(table: Table): Parsed<ParsedOrder> {
  const get = reader(table);
  const orders = new Map<string, ParsedOrder>();
  const errors: string[] = [];
  table.slice(1).forEach((row, i) => {
    const name = text(get(row, "name"));
    const orderCode = normalizeOrderCode(name);
    // Ghi chú đơn có xuống dòng làm file vỡ thành các dòng "omega_…" không phải đơn → bỏ qua
    if (!orderCode) return;
    const orderedAt = parseDateTime(get(row, "created at"));
    if (!orderedAt) {
      errors.push(`Order dòng ${i + 2} (${name}): thiếu hoặc sai Created at`);
      return;
    }
    let order = orders.get(orderCode);
    if (!order) {
      order = {
        orderCode, orderedAt,
        financialStatus: null, fulfillmentStatus: null, currency: null, subtotal: null, shipping: null,
        taxes: null, discount: null, total: null, refunded: null, cancelledAt: null, lines: [],
      };
      orders.set(orderCode, order);
    }
    // Chỉ dòng đầu của đơn có phần tổng; các dòng sau chỉ có sản phẩm
    const total = parseMoney(get(row, "total"));
    if (order.total == null && total != null) {
      Object.assign(order, {
        orderedAt, total,
        financialStatus: orNull(get(row, "financial status")),
        fulfillmentStatus: orNull(get(row, "fulfillment status")),
        currency: orNull(get(row, "currency")),
        subtotal: parseMoney(get(row, "subtotal")),
        shipping: parseMoney(get(row, "shipping")),
        taxes: parseMoney(get(row, "taxes")),
        discount: parseMoney(get(row, "discount amount")),
        refunded: parseMoney(get(row, "refunded amount")),
        cancelledAt: parseDateTime(get(row, "cancelled at")),
      });
    }
    const title = text(get(row, "lineitem name"));
    if (!title) return;
    const sku = orNull(get(row, "lineitem sku"));
    order.lines.push({
      sku, title,
      vendor: orNull(get(row, "vendor")),
      quantity: Math.round(parseMoney(get(row, "lineitem quantity")) ?? 0),
      unitPrice: parseMoney(get(row, "lineitem price")) ?? 0,
      isTip: !sku && /^tip$/i.test(title),
    });
  });
  return { rows: [...orders.values()], errors };
}

export function parseBaseCosts(table: Table): Parsed<ParsedCost> {
  const rows: ParsedCost[] = [];
  const errors: string[] = [];
  table.slice(1).forEach((row, i) => {
    if (!text(row[0]) && !text(row[1])) return;
    const code = parseCostCode(row[0]);
    const cost = parseMoney(row[1]);
    if (!code || cost == null || cost < 0) errors.push(`Basecost dòng ${i + 2} (${text(row[0]) || "trống"}): sai mã đơn hoặc giá`);
    else rows.push({ ...code, cost });
  });
  return { rows, errors };
}

/** Cột: Date, STORE, Spend, Campaign (tùy chọn). Sheet nhập spend số âm → lưu số dương. */
export function parseAds(table: Table): Parsed<ParsedAds> {
  const rows: ParsedAds[] = [];
  const errors: string[] = [];
  table.slice(1).forEach((row, i) => {
    if (!text(row[0]) && !text(row[2])) return; // sheet có dòng chỉ ghi sẵn tên store
    const day = parseDay(row[0]);
    const spend = parseMoney(row[2]);
    if (!day || spend == null) errors.push(`Ads dòng ${i + 2}: sai ngày (ngày/tháng/năm) hoặc số tiền`);
    else rows.push({ day, storeName: text(row[1]), spend: Math.abs(spend), campaign: text(row[3]) });
  });
  return { rows, errors };
}

export function parseSkuMap(table: Table): Parsed<ParsedSku> {
  const get = reader(table);
  const skuColumns = (table[0] ?? []).flatMap((c, i) => (headerKey(c) === "sku" ? [i] : []));
  const rows: ParsedSku[] = [];
  for (const row of table.slice(1)) {
    // Sheet có 2 cột SKU; công thức tra cứu dùng cột sau
    const sku = skuColumns.map((i) => text(row[i])).filter(Boolean).pop();
    if (!sku) continue;
    rows.push({
      sku,
      storeName: text(get(row, "store")),
      mockup: text(get(row, "mockup")),
      picMkt: text(get(row, "pic mkt")),
      picIdea: text(get(row, "pic idea")),
    });
  }
  return { rows, errors: [] };
}
