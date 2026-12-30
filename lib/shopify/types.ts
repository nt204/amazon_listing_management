export const SHOPIFY_SECTIONS = [
  { key: "dashboard", label: "Dashboard" },
  { key: "daily", label: "Tổng hợp" },
  { key: "orders", label: "Order" },
  { key: "transactions", label: "Transaction" },
  { key: "ads", label: "Ads" },
  { key: "basecost", label: "Basecost" },
  { key: "fees", label: "Basecost-Fee" },
  { key: "skumap", label: "Bảng mã" },
  { key: "skus", label: "Lọc SKU" },
] as const;
export type ShopifySection = (typeof SHOPIFY_SECTIONS)[number]["key"];

/** Mục ở menu trái (gọn như Accounting); mục có nhiều tab thì tab nằm ngang trong trang. */
export const SHOPIFY_GROUPS: { key: "dashboard" | "financials" | "import" | "skumap"; label: string; sections: ShopifySection[] }[] = [
  { key: "dashboard", label: "Dashboard", sections: ["dashboard"] },
  { key: "financials", label: "Financials", sections: ["daily", "skus", "fees"] },
  { key: "import", label: "Import", sections: ["orders", "transactions", "ads", "basecost"] },
  { key: "skumap", label: "Bảng mã", sections: ["skumap"] },
];
export const shopifyGroupOf = (section: ShopifySection) => SHOPIFY_GROUPS.find((g) => g.sections.includes(section))!;

export const isShopifySection = (value: unknown): value is ShopifySection =>
  SHOPIFY_SECTIONS.some((s) => s.key === value);

export interface ShopifyStore {
  id: number;
  name: string;
  orderPrefix: string | null;
  /** Có = đơn và giao dịch lấy tự động từ Shopify. */
  shopDomain: string | null;
  synced: boolean;
  /** Ads lấy tự động từ Meta: không nhận nhập tay. */
  adsSynced: boolean;
}

/** Số liệu 1 store trong 1 ngày. Các khoản chi là số dương; refund / other giữ dấu của Shopify (âm = trừ tiền). */
export interface ShopifyDay {
  storeId: number;
  date: string;
  revenue: number;
  adsFee: number;
  /** Doanh thu Meta ghi nhận cho quảng cáo (chỉ để tính ACOS). */
  adsRevenue: number;
  baseCost: number;
  shopifyFee: number;
  refund: number;
  /** Giao dịch không phải charge / refund (vd marketplace sales tax): chưa tính vào profit, giống sheet. */
  other: number;
  profit: number;
  orders: number;
  units: number;
  /** Số đơn chưa nhập base cost. */
  missingCost: number;
}

export interface ShopifyDailyData {
  stores: ShopifyStore[];
  days: ShopifyDay[];
  /** Ngày giao dịch mới nhất; "" = chưa có dữ liệu. */
  latestDate: string;
}

/** Một giao dịch đã ghép SKU, base cost, người phụ trách (tab Basecost-Fee). */
export interface ShopifyFeeRow {
  id: string;
  storeId: number;
  date: string;
  type: string;
  orderCode: string;
  skus: string[];
  amount: number;
  fee: number;
  net: number;
  revenue: number;
  refund: number;
  other: number;
  /** null = đơn chưa có base cost (hoặc dòng không phải lần thu tiền đầu của đơn). */
  baseCost: number | null;
  missingCost: boolean;
  isFirstCharge: boolean;
  units: number;
  sup: string[];
  picMkt: string[];
}

export interface ShopifySkuRow {
  storeId: number;
  /** "" = phần không gắn được vào SKU nào. */
  sku: string;
  mockup: string;
  picMkt: string;
  revenue: number;
  units: number;
  adsFee: number;
  /** Doanh thu Meta ghi nhận cho quảng cáo (chỉ để tính ACOS). */
  adsRevenue: number;
  baseCost: number;
  shopifyFee: number;
  refund: number;
  profit: number;
}
