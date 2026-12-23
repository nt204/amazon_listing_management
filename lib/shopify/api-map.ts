// Đổi dữ liệu API Shopify sang cùng dạng với file export (thuần, không gọi mạng, không truy cập DB).
import { normalizeOrderCode, type ParsedOrder, type ParsedTransaction } from "./import-parse";

interface Money { shopMoney: { amount: string } }
export interface ApiOrder {
  legacyResourceId: string;
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  currencyCode: string;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  subtotalPriceSet: Money | null;
  totalShippingPriceSet: Money | null;
  totalTaxSet: Money | null;
  totalDiscountsSet: Money | null;
  totalPriceSet: Money | null;
  totalRefundedSet: Money | null;
  lineItems: {
    pageInfo: { hasNextPage: boolean };
    nodes: { sku: string | null; name: string; vendor: string | null; quantity: number; originalUnitPriceSet: Money }[];
  };
}
export interface ApiTransaction {
  id: number;
  type: string;
  test: boolean;
  payout_id: number | null;
  payout_status: string | null;
  currency: string;
  amount: string;
  fee: string;
  net: string;
  source_order_id: number | null;
  processed_at: string;
}

/** Thời điểm ISO → "YYYY-MM-DD HH:MM" theo múi giờ store. */
export function storeTime(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

const money = (m: Money | null) => (m ? Number(m.shopMoney.amount) : null);
const status = (s: string | null, partial: string) => {
  const value = s?.toLowerCase() ?? null;
  return value === "partially_fulfilled" ? partial : value;
};

export function mapOrder(o: ApiOrder, timeZone: string): ParsedOrder {
  const orderCode = normalizeOrderCode(o.name);
  if (!orderCode) throw new Error(`Mã đơn Shopify không đúng dạng: ${o.name}`);
  // Thà dừng còn hơn lưu thiếu sản phẩm
  if (o.lineItems.pageInfo.hasNextPage) throw new Error(`Đơn ${o.name} có quá nhiều dòng sản phẩm, chưa đọc hết được`);
  return {
    orderCode,
    orderedAt: storeTime(o.createdAt, timeZone),
    financialStatus: status(o.displayFinancialStatus, "partial"),
    fulfillmentStatus: status(o.displayFulfillmentStatus, "partial"),
    currency: o.currencyCode,
    subtotal: money(o.subtotalPriceSet),
    shipping: money(o.totalShippingPriceSet),
    taxes: money(o.totalTaxSet),
    discount: money(o.totalDiscountsSet),
    total: money(o.totalPriceSet),
    refunded: money(o.totalRefundedSet),
    cancelledAt: o.cancelledAt && storeTime(o.cancelledAt, timeZone),
    lines: o.lineItems.nodes.map((l) => ({
      sku: l.sku?.trim() || null,
      title: l.name,
      vendor: l.vendor,
      quantity: l.quantity,
      unitPrice: money(l.originalUnitPriceSet) ?? 0,
      isTip: !l.sku?.trim() && /^tip$/i.test(l.name.trim()),
    })),
  };
}

export function mapTransaction(
  t: ApiTransaction, timeZone: string, orderCodes: Map<string, string>, payoutDates: Map<number, string>,
): ParsedTransaction {
  const orderCode = t.source_order_id ? orderCodes.get(String(t.source_order_id)) : null;
  if (orderCode === undefined) throw new Error(`Giao dịch ${t.id} thuộc đơn ${t.source_order_id} nhưng không tìm thấy đơn này`);
  return {
    key: `api|${t.id}`,
    at: storeTime(t.processed_at, timeZone),
    type: t.type,
    orderCode,
    amount: Number(t.amount),
    fee: Number(t.fee),
    net: Number(t.net),
    currency: t.currency,
    presentmentAmount: null,
    presentmentCurrency: null,
    cardBrand: null,
    payoutStatus: t.payout_status,
    payoutDate: (t.payout_id && payoutDates.get(t.payout_id)) || null,
  };
}

export interface FileTransaction { id: string; at: string; orderCode: string | null; amount: number; fee: number; net: number }

/** Ghép giao dịch đã nạp bằng file với bản API (cùng phút, đơn, số tiền) để đổi khóa, không tính tiền hai lần. */
export function matchFileTransactions(files: FileTransaction[], api: ParsedTransaction[]) {
  const keyOf = (t: Omit<FileTransaction, "id">) =>
    [t.at, t.orderCode ?? "", t.amount.toFixed(2), t.fee.toFixed(2), t.net.toFixed(2)].join("|");
  const pool = new Map<string, string[]>();
  for (const t of api) pool.set(keyOf(t), [...(pool.get(keyOf(t)) ?? []), t.key]);
  const matched: { id: string; key: string }[] = [];
  const unmatched: FileTransaction[] = [];
  for (const f of files) {
    const key = pool.get(keyOf(f))?.shift();
    if (key) matched.push({ id: f.id, key });
    else unmatched.push(f);
  }
  return { matched, unmatched };
}
