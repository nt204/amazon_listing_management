// Công thức kế toán Shopify (thuần, không truy cập DB để test được). Theo sheet "SHOPIFY - KẾ TOÁN TỔNG HỢP":
//   Profit = Revenue − Ads − Base cost − Shopify fee + Refund (refund mang dấu âm), theo ngày giao dịch.
// Khác sheet ở base cost: ghép theo mã đơn (sheet ghép nhầm SKU với mã đơn nên luôn ra 0).
import type { ShopifyDay, ShopifyFeeRow, ShopifySkuRow } from "./types";

export interface TxnInput {
  id: string;
  storeId: number;
  date: string;
  type: string;
  orderCode: string;
  amount: number;
  fee: number;
  net: number;
  /** Lần thu tiền đầu tiên của đơn: chỉ dòng này gánh base cost và số lượng, để đơn thu nhiều lần không bị trừ lặp. */
  isFirstCharge: boolean;
}
export interface LineInput {
  storeId: number;
  orderCode: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  isTip: boolean;
}
export interface CostInput {
  storeId: number;
  orderCode: string;
  cost: number;
  factory?: string | null;
}
export interface AdsInput {
  storeId: number;
  date: string;
  campaign: string;
  spend: number;
  /** Doanh thu Meta ghi nhận cho quảng cáo; ads nhập từ file = 0. */
  revenue: number;
}
export interface SkuMapInput {
  storeId: number;
  sku: string;
  mockup: string;
  picMkt: string;
}

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const orderKey = (storeId: number, code: string) => `${storeId}|${code}`;
const skuKey = (storeId: number, sku: string) => `${storeId}|${sku.toUpperCase()}`;

function groupBy<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const list = map.get(keyOf(item));
    if (list) list.push(item);
    else map.set(keyOf(item), [item]);
  }
  return map;
}

/** Tiền Shopify chuyển về ngân hàng không phải thu / chi. */
const isTransfer = (type: string) => /^(payout|transfer)/.test(type);

export function buildFeeRows(txns: TxnInput[], lines: LineInput[], costs: CostInput[], skuMap: SkuMapInput[]): ShopifyFeeRow[] {
  const linesByOrder = groupBy(lines, (l) => orderKey(l.storeId, l.orderCode));
  const costsByOrder = groupBy(costs, (c) => orderKey(c.storeId, c.orderCode));
  const mapBySku = new Map(skuMap.map((m) => [skuKey(m.storeId, m.sku), m]));
  return txns.map((t) => {
    const key = orderKey(t.storeId, t.orderCode);
    const products = (linesByOrder.get(key) ?? []).filter((l) => !l.isTip);
    const skus = [...new Set(products.map((l) => l.sku).filter(Boolean))];
    const orderCosts = costsByOrder.get(key);
    const isCharge = t.type === "charge";
    return {
      id: t.id,
      storeId: t.storeId,
      date: t.date,
      type: t.type,
      orderCode: t.orderCode,
      skus,
      amount: t.amount,
      fee: t.fee,
      net: t.net,
      revenue: isCharge ? t.amount : 0,
      // Dùng Amount chứ không phải Net: phí (nếu có) đã cộng ở cột Fee
      refund: t.type === "refund" ? t.amount : 0,
      other: isCharge || t.type === "refund" || isTransfer(t.type) ? 0 : t.amount,
      baseCost: t.isFirstCharge && orderCosts ? round2(orderCosts.reduce((s, c) => s + c.cost, 0)) : null,
      missingCost: t.isFirstCharge && !orderCosts,
      isFirstCharge: t.isFirstCharge,
      units: t.isFirstCharge ? products.reduce((s, l) => s + l.quantity, 0) : 0,
      sup: t.isFirstCharge && orderCosts ? [...new Set(orderCosts.map((c) => c.factory ?? "").filter(Boolean))] : [],
      picMkt: [...new Set(skus.map((sku) => mapBySku.get(skuKey(t.storeId, sku))?.picMkt ?? "").filter(Boolean))],
    };
  });
}

export function buildDays(rows: ShopifyFeeRow[], ads: AdsInput[]): ShopifyDay[] {
  const days = new Map<string, ShopifyDay>();
  const dayOf = (storeId: number, date: string) => {
    const key = `${storeId}|${date}`;
    let day = days.get(key);
    if (!day) {
      day = {
        storeId, date, revenue: 0, adsFee: 0, adsRevenue: 0, baseCost: 0, shopifyFee: 0, refund: 0, other: 0,
        profit: 0, orders: 0, units: 0, missingCost: 0,
      };
      days.set(key, day);
    }
    return day;
  };
  for (const r of rows) {
    const d = dayOf(r.storeId, r.date);
    d.revenue += r.revenue;
    d.shopifyFee += r.fee;
    d.refund += r.refund;
    d.other += r.other;
    d.baseCost += r.baseCost ?? 0;
    d.units += r.units;
    if (r.isFirstCharge) d.orders += 1;
    if (r.missingCost) d.missingCost += 1;
  }
  for (const a of ads) {
    const d = dayOf(a.storeId, a.date);
    d.adsFee += a.spend;
    d.adsRevenue += a.revenue;
  }
  return [...days.values()]
    .map((d) => ({
      ...d,
      revenue: round2(d.revenue),
      adsFee: round2(d.adsFee),
      adsRevenue: round2(d.adsRevenue),
      baseCost: round2(d.baseCost),
      shopifyFee: round2(d.shopifyFee),
      refund: round2(d.refund),
      other: round2(d.other),
      profit: round2(d.revenue - d.adsFee - d.baseCost - d.shopifyFee + d.refund),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.storeId - b.storeId);
}

/**
 * Kết quả theo SKU. Đơn nhiều SKU: chia tiền, phí, base cost theo tỷ lệ giá × số lượng của từng dòng
 * (sheet dồn cả đơn vào SKU đầu tiên). Ads gắn vào SKU nằm trong tên campaign; không dò được thì vào dòng "".
 */
export function buildSkuRows(rows: ShopifyFeeRow[], lines: LineInput[], ads: AdsInput[], skuMap: SkuMapInput[]): ShopifySkuRow[] {
  const linesByOrder = groupBy(lines.filter((l) => !l.isTip), (l) => orderKey(l.storeId, l.orderCode));
  const mapBySku = new Map(skuMap.map((m) => [skuKey(m.storeId, m.sku), m]));
  const out = new Map<string, ShopifySkuRow>();
  const rowOf = (storeId: number, sku: string) => {
    const key = skuKey(storeId, sku);
    let row = out.get(key);
    if (!row) {
      const m = mapBySku.get(key);
      row = {
        storeId, sku, mockup: m?.mockup ?? "", picMkt: m?.picMkt ?? "",
        revenue: 0, units: 0, adsFee: 0, adsRevenue: 0, baseCost: 0, shopifyFee: 0, refund: 0, profit: 0,
      };
      out.set(key, row);
    }
    return row;
  };
  for (const r of rows) {
    const products = linesByOrder.get(orderKey(r.storeId, r.orderCode)) ?? [];
    const value = products.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    const parts = products.length
      ? products.map((l) => ({
          sku: l.sku,
          quantity: l.quantity,
          share: value > 0 ? (l.unitPrice * l.quantity) / value : 1 / products.length,
        }))
      : [{ sku: "", quantity: 0, share: 1 }];
    for (const p of parts) {
      const row = rowOf(r.storeId, p.sku);
      row.revenue += r.revenue * p.share;
      row.shopifyFee += r.fee * p.share;
      row.refund += r.refund * p.share;
      row.baseCost += (r.baseCost ?? 0) * p.share;
      if (r.isFirstCharge) row.units += p.quantity;
    }
  }
  // Dò SKU dài trước để "ABC-10" không bị nhận nhầm là "ABC-1"
  const known = [...new Map([
    ...skuMap.map((m) => [skuKey(m.storeId, m.sku), { storeId: m.storeId, sku: m.sku }] as const),
    ...lines.filter((l) => l.sku).map((l) => [skuKey(l.storeId, l.sku), { storeId: l.storeId, sku: l.sku }] as const),
  ]).values()].sort((a, b) => b.sku.length - a.sku.length);
  for (const a of ads) {
    const campaign = a.campaign.toUpperCase();
    const hit = campaign ? known.find((k) => k.storeId === a.storeId && campaign.includes(k.sku.toUpperCase())) : undefined;
    const row = rowOf(a.storeId, hit?.sku ?? "");
    row.adsFee += a.spend;
    row.adsRevenue += a.revenue;
  }
  // Không làm tròn từng dòng: cộng các SKU phải ra đúng tổng của kỳ
  return [...out.values()]
    .map((r) => ({ ...r, profit: r.revenue - r.adsFee - r.baseCost - r.shopifyFee + r.refund }))
    .sort((a, b) => b.revenue - a.revenue || a.sku.localeCompare(b.sku));
}
