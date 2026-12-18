import "server-only";

import type postgres from "postgres";
import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { getServiceAccountEmail, parseSpreadsheetId, readSpreadsheetTab } from "@/lib/google/sheets";
import { getStoreById } from "@/lib/accounting/accounting-db";
import { syncBaseCostOpeningFromSheet } from "@/lib/accounting/base-cost-opening-sheet";
import { storeHasFbaTeam, storeHasTeam } from "@/lib/accounting/store-teams";
import { isDecidedStatus } from "@/lib/accounting/sku-win-criteria";
import { FULFILL_LOT_DELETED, hasShipmentEvidence, inboundSheetLockKey, lotNameOf } from "@/lib/fulfill/lot-state";
import {
  INBOUND_HEADER_MAP,
  SKU_HEADER_MAP,
  cleanDateOnly,
  cleanMonthOnly,
  isOffSkuStatus,
  parseFbmSkuRows,
  sheetSerialToIsoDate,
  skuExtraFields,
  skuMasterTable,
  syncCheckShipmentsToInbound,
  type SheetRows,
  type SkuChannel,
} from "@/lib/accounting/inventory-db";

// Đồng bộ BẢNG MÃ / BẢNG MÃ FBM / CHI TIẾT ĐI HÀNG / ĐẦU VÀO FBM PW từ link Google Sheet đã lưu theo store.
// Google Sheet là bản gốc: ô có giá trị trên sheet ghi đè DB. Ô trống: BẢNG MÃ FBA xóa trống theo sheet (trừ ASIN,
// mockup); các tab khác giữ nguyên giá trị đang có. BẢNG MÃ FBA còn xóa mềm SKU không còn trên sheet.
// Chống trùng: SKU khớp không phân biệt hoa/thường + UNIQUE(store_id, sku); đi hàng khớp theo
// SKU+Shipment ID → SKU+Tên lô → SKU+Ngày request+Số lượng (theo thứ tự xuất hiện), dòng web
// không còn trên sheet bị xóa mềm (khôi phục được qua Lịch sử). Mỗi store+sheet chạy trong
// 1 transaction có khóa, lỗi giữa chừng thì không ghi gì.

export type SheetType = "sku" | "sku_fbm" | "inbound" | "fbm_pw";
export type SyncTrigger = "link_saved" | "manual" | "reload" | "schedule";

export const SHEET_TYPES: SheetType[] = ["sku", "sku_fbm", "inbound", "fbm_pw"];
export const SHEET_TYPE_LABELS: Record<SheetType, string> = {
  sku: "Bảng Mã",
  sku_fbm: "Bảng Mã FBM",
  inbound: "Chi Tiết Đi Hàng",
  fbm_pw: "Basecost FBM (Đầu vào FBM PW)",
};

export interface SheetSyncResult {
  spreadsheetTitle: string;
  tabTitle: string;
  sheetRows: number;
  inserted: number;
  updated: number;
  unchanged: number;
  restored: number;
  deleted: number;
  /** SKU có trên web nhưng không còn trên sheet (Bảng Mã: xóa mềm, trừ khi thiếu quá nửa). */
  missingOnSheet: number;
  /** Bảng Mã: các SKU vừa bị xóa mềm vì không còn trên sheet */
  deletedSkus?: string[];
  /** Chi Tiết Đi Hàng: dòng tạo từ web Đi hàng chưa có trên sheet, được giữ lại (không xóa) */
  keptFulfillRows?: number;
  /** Bảng Mã FBA: SKU tạo từ thẻ Trello — đồng bộ sheet không ghi đè, không xóa */
  keptTrelloSkus?: number;
  /** BẢNG MÃ FBA: SKU web đã chốt đánh giá mà sheet còn để Test / trống → giữ kết quả web */
  keptWebEvaluations?: number;
  /** Số dòng thay đổi theo từng cột (để biết lần đồng bộ sửa những gì). */
  changedFields: Record<string, number>;
  duplicatesInSheet: string[];
  warnings: string[];
  dryRun: boolean;
}

/**
 * Link lưu theo FILE: 'inventory' = BẢNG MÃ FBA + CHI TIẾT ĐI HÀNG, 'fbm' = BẢNG MÃ FBM,
 * 'fbm_accounting' = KẾ TOÁN TỔNG HỢP FBM (tab ĐẦU VÀO FBM PW → Basecost Tháng FBM).
 */
export type LinkType = "inventory" | "fbm" | "fbm_accounting";
export const LINK_TYPES: LinkType[] = ["inventory", "fbm", "fbm_accounting"];
export const LINK_PARTS: Record<LinkType, SheetType[]> = {
  inventory: ["sku", "inbound"],
  fbm: ["sku_fbm"],
  fbm_accounting: ["fbm_pw"],
};
export const LINK_TYPE_LABELS: Record<LinkType, string> = {
  inventory: "File INVENTORY (Bảng Mã FBA + Chi Tiết Đi Hàng)",
  fbm: "File Bảng Mã FBM",
  fbm_accounting: "File Kế Toán Tổng Hợp FBM",
};

/**
 * Link tạm dừng đồng bộ: Basecost FBM giờ nhập file đơn xưởng / dán tay (accounting_fbm_order_costs, dùng chung
 * mọi store), không đọc tab ĐẦU VÀO FBM PW nữa. Link đã lưu giữ nguyên nhưng lịch và nút đồng bộ bỏ qua.
 */
export const PAUSED_LINK_TYPES: ReadonlySet<LinkType> = new Set<LinkType>(["fbm_accounting"]);
const PAUSED_MESSAGE = "Basecost FBM tạm dừng đồng bộ Google Sheet — nhập file đơn hoặc dán tay ở tab Basecost FBM.";

export function linkTypeOfPart(part: SheetType): LinkType {
  return part === "sku_fbm" ? "fbm" : part === "fbm_pw" ? "fbm_accounting" : "inventory";
}

export interface SheetPartOutcome {
  ok: boolean;
  at: string;
  trigger: SyncTrigger;
  tabTitle?: string;
  result?: SheetSyncResult;
  error?: string;
  /** Bị chặn bởi giới hạn an toàn xóa hàng loạt — có thể chạy lại với force để bỏ qua. */
  blocked?: boolean;
}

export interface SheetLink {
  id: string;
  store_id: string;
  link_type: LinkType;
  sheet_url: string;
  spreadsheet_title: string | null;
  last_synced_at: string | null;
  last_status: "success" | "error" | null;
  last_error: string | null;
  last_result: { parts?: Partial<Record<SheetType, SheetPartOutcome>> } | null;
  updated_by: string | null;
  updated_at: string;
}

type Row = Record<string, string | number | null>;
type Tx = postgres.TransactionSql;

// ----------------- Chuẩn hóa giá trị -----------------

function norm(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function text(value: unknown): string | null {
  if (value == null || typeof value === "object") return null;
  const s = String(value).replace(/\r/g, "").trim();
  if (!s || s === "[object Object]" || s === "—" || s === "-") return null;
  // Ô lỗi công thức: "#N/A", "#REF!"… và cả dạng kèm lời giải thích của Google Sheets
  // ("#N/A (Did not find value 'ODL0406WD06' in XLOOKUP evaluation.)" — từng lọt vào FNSKU WARMSTOREY)
  if (SHEET_ERROR_RE.test(s)) return null;
  return s;
}

const SHEET_ERROR_RE = /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!|ERROR!)/i;

/** FNSKU hợp lệ: X0 + 8 ký tự, hoặc ASIN B0… (hàng dán mã nhà sản xuất). Khác dạng (vd sheet điền nhầm SKU) → coi như trống. */
export const FNSKU_RE = /^(X0|B0)[0-9A-Z]{8}$/i;

/**
 * Bỏ xuống dòng / tab lẫn trong ô SKU (sheet có ô "\nWCPL220955A01") nhưng GIỮ dấu cách ở giữa:
 * SKU Amazon có thể chứa dấu cách ("F-L-150622-HK-N -3", "Resin doll_gardening") — xóa đi sẽ ra SKU khác
 * với đơn hàng / giao dịch / Base Cost.
 */
function skuText(value: unknown): string | null {
  const s = text(value)?.replace(/[\n\t\v\f]+/g, "").trim();
  return s && s.toLowerCase() !== "sku" ? s : null;
}

/** Khóa so khớp SKU giữa sheet và DB: bỏ mọi khoảng trắng để dòng cũ (lưu SKU đã bị xóa dấu cách) vẫn khớp. */
function skuMatchKey(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, "");
}

function num(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = text(value);
  if (!s) return null;
  const n = parseFloat(s.replace(/[$,%\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function int(value: unknown): number | null {
  const n = num(value);
  return n == null ? null : Math.round(n);
}

/** Ngày: serial của Google → ISO; chữ "d/m/y" (đổi sang m/d/y khi số giữa > 12). */
function sheetDate(value: unknown): string | null {
  const serial = sheetSerialToIsoDate(value);
  if (serial) return serial;
  const s = text(value);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) {
    let [day, month] = [Number(m[1]), Number(m[2])];
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return cleanDateOnly(s);
}

function sheetMonth(value: unknown): string | null {
  return cleanMonthOnly(sheetSerialToIsoDate(value) ?? text(value));
}

function urlText(value: unknown): string | null {
  const s = text(value);
  return s && /^(https?:\/\/|\/)/.test(s) ? s : null;
}

// ----------------- Đọc sheet -----------------

function buildHeaderMap(base: Record<string, string>, extra: Record<string, string | null>) {
  const map = new Map<string, string | null>();
  for (const [key, field] of Object.entries(base)) map.set(norm(key), field);
  for (const [key, field] of Object.entries(extra)) map.set(norm(key), field);
  return map;
}

const FBA_SKU_HEADERS = buildHeaderMap(SKU_HEADER_MAP, {
  "ngách": "niche",
  "kích thước": "kich_thuoc",
  "phân loại kích thước": "phan_loai_kich_thuoc",
  "file design": "file_design",
  // Cột đánh giá event theo mùa của từng store ("Event Christmas", "Event Halloween"...) dùng chung ô Event 250th
  "event christmas": "event_250th",
  "event halloween": "event_250th",
  "mockup": null, // =IMAGE(Mockup url)
});

const INBOUND_HEADERS = buildHeaderMap(INBOUND_HEADER_MAP, {
  "final basecose": "final_basecost",
  "quantity/add": "quantity",
  "mockup": null,
});

function mapColumns(header: (string | number | null)[], map: Map<string, string | null>) {
  return header.map((h) => {
    const key = norm(h);
    if (map.has(key)) return map.get(key) ?? null;
    if (key.startsWith("event ") && map === FBA_SKU_HEADERS) return "event_250th";
    return null;
  });
}

function findHeaderRow(rows: SheetRows, sheetLabel: string): number {
  const index = rows.slice(0, 5).findIndex((r) => r.some((v) => norm(v) === "sku"));
  if (index === -1) throw new ApiError(`Không tìm thấy dòng tiêu đề có cột "SKU" trong tab ${sheetLabel}.`, 400);
  return index;
}

const FBA_TEXT_FIELDS = new Set([
  "brand", "product_type", "asin", "fnsku", "pic_mkt", "loai", "niche", "pic_idea", "status", "event",
  "tinh_trang", "design_pic", "event_250th", "brand_entity_id", "creative_asins_video",
  "creative_asins_collection", "video_media_ids", "creative_headline", "brand_logo_asset_id",
  "landing_page_url", "kich_thuoc", "phan_loai_kich_thuoc", "file_design",
]);
const FBA_NUMBER_FIELDS = new Set(["amazon_fee", "amazon_fba_fee_thay_doi", "basecost_tb"]);

function parseFbaSkuRows(rows: SheetRows): Row[] {
  const headerIndex = findHeaderRow(rows, "BẢNG MÃ");
  const columns = mapColumns(rows[headerIndex], FBA_SKU_HEADERS);
  const out: Row[] = [];
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    const raw: Record<string, unknown> = {};
    columns.forEach((field, i) => {
      // Cột trùng tên: giữ ô đầu tiên có giá trị
      if (field && (raw[field] == null || raw[field] === "")) raw[field] = row[i];
    });
    const sku = skuText(raw.sku);
    if (!sku) continue;
    const item: Row = { sku, _row: headerIndex + offset + 2 };
    for (const [field, value] of Object.entries(raw)) {
      if (field === "sku" || field === "mockup") continue;
      if (field === "fnsku") {
        // FNSKU sai dạng (sheet điền nhầm mã SKU…) → null: giữ FNSKU đang có, báo cáo tồn Amazon điền bù
        const v = text(value);
        item[field] = v && FNSKU_RE.test(v) ? v.toUpperCase() : null;
      } else if (FBA_TEXT_FIELDS.has(field)) item[field] = text(value);
      else if (FBA_NUMBER_FIELDS.has(field)) item[field] = num(value);
      else if (field === "referral_fee_pct") {
        const pct = num(value);
        item[field] = pct != null && pct > 1 ? pct / 100 : pct;
      } else if (field === "thang_listing" || field === "thang_danh_gia") item[field] = sheetMonth(value);
      else if (field === "ngay_danh_gia_sku_event") item[field] = sheetDate(value);
      else if (field === "mockup_url") item[field] = urlText(value);
    }
    item.mockup = item.mockup_url ?? null;
    out.push(item);
  }
  return out;
}

const INBOUND_TEXT_FIELDS = new Set([
  "brand", "sup", "product_type", "line_ship", "ten_lo_hang", "shipment_id",
  "tinh_trang_hang_den_kho", "status", "note", "trang_thai",
]);
const INBOUND_MONEY_FIELDS = ["base_cost_per_unit", "card", "tag", "shipping_fee", "hop_tui", "final_basecost", "total_basecost"];
const INBOUND_INT_FIELDS = ["quantity", "amazon_received", "so_luong_amazon_nhan", "discrepancy"];
const INBOUND_DATE_FIELDS = ["ngay_request", "ngay_thanh_toan", "ngay_di", "ngay_den"];

function parseInboundRows(rows: SheetRows): Row[] {
  const headerIndex = findHeaderRow(rows, "CHI TIẾT ĐI HÀNG");
  const columns = mapColumns(rows[headerIndex], INBOUND_HEADERS);
  for (const required of ["quantity", "shipment_id"]) {
    if (!columns.includes(required)) {
      throw new ApiError(`Tab CHI TIẾT ĐI HÀNG thiếu cột "${required === "quantity" ? "Quantity" : "Shipment ID"}".`, 400);
    }
  }
  const out: Row[] = [];
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    const raw: Record<string, unknown> = {};
    columns.forEach((field, i) => {
      if (field && (raw[field] == null || raw[field] === "")) raw[field] = row[i];
    });
    const sku = skuText(raw.sku);
    if (!sku) continue;
    const item: Row = { sku, _row: headerIndex + offset + 2 };
    for (const [field, value] of Object.entries(raw)) {
      if (INBOUND_TEXT_FIELDS.has(field)) item[field] = text(value);
      else if (INBOUND_MONEY_FIELDS.includes(field)) item[field] = num(value);
      else if (INBOUND_INT_FIELDS.includes(field)) item[field] = int(value);
      else if (INBOUND_DATE_FIELDS.includes(field)) item[field] = sheetDate(value);
      else if (field === "mockup") item[field] = urlText(value);
    }
    const quantity = Number(item.quantity ?? 0);
    item.quantity = quantity;
    // Dòng nháp chưa có số lượng và chưa có Shipment ID thì bỏ qua (giống import file)
    if (quantity <= 0 && !item.shipment_id) continue;

    const parts = ["base_cost_per_unit", "card", "tag", "shipping_fee", "hop_tui"].map((f) => item[f] as number | null);
    if (item.final_basecost == null && parts.some((p) => p != null)) {
      item.final_basecost = parts.reduce<number>((sum, p) => sum + (p ?? 0), 0);
    }
    if (item.total_basecost == null && item.final_basecost != null) {
      item.total_basecost = Number(item.final_basecost) * quantity;
    }
    // "Tình trạng hàng đến kho" và "Status" giữ đúng ô của sheet — không chép cột này sang cột kia
    if (String(item.shipment_id ?? "").toLowerCase().startsWith("star")) {
      item.so_luong_amazon_nhan = quantity;
      item.discrepancy = 0;
    }
    out.push(item);
  }
  return out;
}

// ĐẦU VÀO FBM PW: chép nguyên văn (không có khóa, giữ cả dòng trùng). NetPrice "8,94" (dấu phẩy thập phân) đọc thành 8.94.
const PW_HEADERS = new Map<string, string>([
  ["order id", "order_id"],
  ["pworderid", "pw_order_id"],
  ["ordername", "order_name"],
  ["netprice", "net_price"],
]);

function rawText(value: unknown): string | null {
  if (value == null || typeof value === "object") return null;
  const s = String(value).replace(/\r/g, "").trim();
  return s || null;
}

function pwPrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = rawText(value)?.replace(/[$\s]/g, "");
  if (!s) return null;
  const n = Number(/^-?\d+,\d+$/.test(s) ? s.replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function parsePwRows(rows: SheetRows): Row[] {
  const headerIndex = rows.slice(0, 5).findIndex((r) => r.some((v) => norm(v) === "netprice"));
  if (headerIndex === -1) throw new ApiError(`Không tìm thấy dòng tiêu đề có cột "NetPrice" trong tab ĐẦU VÀO FBM PW.`, 400);
  const columns = rows[headerIndex].map((h) => PW_HEADERS.get(norm(h)) ?? null);
  for (const field of PW_HEADERS.values()) {
    if (!columns.includes(field)) {
      throw new ApiError(`Tab ĐẦU VÀO FBM PW thiếu cột "${[...PW_HEADERS].find(([, f]) => f === field)![0]}".`, 400);
    }
  }
  const out: Row[] = [];
  for (const [offset, row] of rows.slice(headerIndex + 1).entries()) {
    const item: Row = { _row: headerIndex + offset + 2 };
    columns.forEach((field, i) => {
      if (!field || item[field] != null) return;
      item[field] = field === "net_price" ? pwPrice(row[i]) : rawText(row[i]);
    });
    const rawPrice = row[columns.indexOf("net_price")];
    if (item.net_price == null && rawText(rawPrice)) item._bad_price = rawText(rawPrice);
    if (item.order_id == null && item.pw_order_id == null && item.order_name == null && item.net_price == null && !item._bad_price) continue;
    out.push(item);
  }
  return out;
}

function pickTab(type: SheetType) {
  return (titles: string[]) => {
    if (type === "fbm_pw") return titles.find((t) => norm(t) === "dau vao fbm pw") ?? null;
    // Bảng Mã FBM chỉ nhận tab FBM ("FBM_<Store>" / "BẢNG MÃ FBM"), không lùi về tab BẢNG MÃ của FBA
    // để dán nhầm link file FBA vào ô FBM không ghi bảng mã FBA vào bảng FBM.
    if (type === "sku_fbm") {
      return titles.find((t) => {
        const n = norm(t);
        return n.startsWith("fbm_") || n.startsWith("fbm ") || n === "fbm" || n === "bang ma fbm";
      }) ?? null;
    }
    const wanted = type === "sku" ? ["bang ma", "sku master"] : ["chi tiet di hang", "inbound shipments"];
    for (const w of wanted) {
      const hit = titles.find((t) => norm(t) === w);
      if (hit) return hit;
    }
    return null;
  };
}

async function readSheet(url: string, type: SheetType) {
  const sheet = await readSpreadsheetTab(url, pickTab(type));
  const records =
    type === "inbound"
      ? parseInboundRows(sheet.rows)
      : type === "sku"
      ? parseFbaSkuRows(sheet.rows)
      : type === "fbm_pw"
      ? parsePwRows(sheet.rows)
      : (parseFbmSkuRows(sheet.rows) as unknown as Row[]).map((r) => ({ ...r, sku: skuText(r.sku) ?? String(r.sku) }));
  if (records.length === 0) {
    throw new ApiError(
      `Tab "${sheet.tabTitle}" không có dòng dữ liệu hợp lệ nào${type === "fbm_pw" ? "" : " (cần có SKU)"}.`,
      400,
    );
  }
  return { ...sheet, records };
}

// ----------------- Ghi DB -----------------

class DryRunRollback extends Error {}

/** Sheet thiếu quá nhiều dòng so với web: dừng để không xóa hàng loạt (bỏ qua bằng force). */
class DeleteGuardError extends ApiError {}

/** Số chữ số thập phân của từng cột NUMERIC để so sánh đúng với giá trị đã lưu. */
async function numericScales(tx: Tx, table: string): Promise<Map<string, number>> {
  const rows = await tx<{ column_name: string; numeric_scale: number | null; data_type: string }[]>`
    SELECT column_name, numeric_scale, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
  `;
  const map = new Map<string, number>();
  for (const r of rows) {
    if (r.data_type === "numeric") map.set(r.column_name, r.numeric_scale ?? 6);
    else if (r.data_type === "integer" || r.data_type === "bigint") map.set(r.column_name, 0);
  }
  return map;
}

function sameValue(next: string | number | null, current: unknown, scale: number | undefined): boolean {
  if (scale !== undefined) {
    if (current == null) return next == null;
    if (next == null) return false;
    const factor = 10 ** scale;
    return Math.round(Number(next) * factor) === Math.round(Number(current) * factor);
  }
  return (next ?? null) === (current == null ? null : String(current));
}

function roundTo(value: string | number | null, scale: number | undefined) {
  if (value == null || scale === undefined) return value;
  const factor = 10 ** scale;
  return Math.round(Number(value) * factor) / factor;
}

/**
 * Gộp 2 dòng CHI TIẾT ĐI HÀNG cùng SKU + lô thành 1 dòng:
 * - Quantity, Total Basecost, Amazon Received (SL thực nhận theo SKU, điền khi lô lệch), Discrepancy: cộng các ô có số.
 * - Số lượng Amazon nhận là số của cả lô, chỉ ghi ở dòng đầu (dòng sau để trống) → lấy ô đầu tiên có số, không cộng.
 * - Final Basecost = tổng tiền / tổng số lượng; các cột khác lấy ô đầu tiên có giá trị.
 */
function mergeInboundLines(first: Row, next: Row): Row {
  const merged: Row = { ...next };
  for (const [field, value] of Object.entries(first)) {
    if (value != null && value !== "") merged[field] = value;
  }
  const sum = (field: string) => {
    const values = [first[field], next[field]].filter((v) => v != null && v !== "");
    return values.length ? values.reduce<number>((total, v) => total + Number(v), 0) : null;
  };
  for (const field of ["quantity", "total_basecost", "amazon_received", "discrepancy"]) merged[field] = sum(field);
  const quantity = Number(merged.quantity ?? 0);
  if (quantity > 0 && merged.total_basecost != null) merged.final_basecost = Number(merged.total_basecost) / quantity;
  return merged;
}

async function lockOrFail(tx: Tx, storeId: string, type: SheetType) {
  const lockKey = type === "inbound" ? inboundSheetLockKey(storeId) : `inventory-sheet-sync:${storeId}:${type}`;
  const [{ locked }] = await tx<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS locked
  `;
  if (!locked) throw new ApiError(`${SHEET_TYPE_LABELS[type]} của store này đang được đồng bộ, vui lòng thử lại sau ít phút.`, 409);
}

async function writeSkuRecords(
  tx: Tx,
  storeId: string,
  channel: SkuChannel,
  records: Row[],
  actor: string,
  result: SheetSyncResult,
) {
  const table = skuMasterTable(channel);
  await lockOrFail(tx, storeId, channel === "fbm" ? "sku_fbm" : "sku");
  const scales = await numericScales(tx, table);
  const allowed = new Set([
    "brand", "product_type", "mockup", "asin", "fnsku", "amazon_fee", "referral_fee_pct", "pic_mkt", "loai",
    "niche", "pic_idea", "status", "event", "tinh_trang", "design_pic", "mockup_url", "thang_listing",
    "thang_danh_gia", "event_250th", "ngay_danh_gia_sku_event", "amazon_fba_fee_thay_doi", "basecost_tb",
    "brand_entity_id", "creative_asins_video", "creative_asins_collection", "video_media_ids",
    "creative_headline", "brand_logo_asset_id", "landing_page_url", ...skuExtraFields(channel),
  ]);

  // BẢNG MÃ FBM: cùng SKU khác ASIN là 2 sản phẩm → khóa SKU + ASIN; FBA vẫn khóa theo SKU.
  const keyOf = (sku: unknown, asin: unknown) => {
    const skuKey = String(sku).trim().toLowerCase();
    return channel === "fbm" ? `${skuKey}|${String(asin ?? "").trim().toLowerCase()}` : skuKey;
  };

  // Lớp 1: trùng khóa ngay trong sheet → giữ dòng sau cùng, báo lại số dòng.
  // BẢNG MÃ FBM: dòng OFF không thay dòng đang chạy (xem dedupeFbmSkuRows).
  const bySku = new Map<string, Row>();
  const dupRows = new Map<string, number[]>();
  for (const record of records) {
    const key = keyOf(record.sku, record.asin);
    const previous = bySku.get(key);
    if (previous) dupRows.set(key, [...(dupRows.get(key) ?? [Number(previous._row)]), Number(record._row)]);
    if (previous && channel === "fbm" && isOffSkuStatus(record.status) && !isOffSkuStatus(previous.status)) continue;
    bySku.set(key, record);
  }
  for (const [key, rowsOfKey] of dupRows) {
    result.duplicatesInSheet.push(`${bySku.get(key)!.sku} (dòng ${rowsOfKey.join(", ")})`);
  }

  // Lớp 2: khớp khóa đang có (kể cả đã xóa mềm) không phân biệt hoa/thường.
  const existing = await tx<Record<string, unknown>[]>`
    SELECT * FROM ${tx(table)} WHERE store_id = ${storeId}
  `;
  const existingByKey = new Map<string, Record<string, unknown>>();
  for (const row of existing) {
    const key = keyOf(row.sku, row.asin);
    const prev = existingByKey.get(key);
    if (!prev || (prev.deleted_at && !row.deleted_at)) existingByKey.set(key, row);
  }

  for (const [key, record] of bySku) {
    // BẢNG MÃ FBA: ô trống trên sheet (cột có trên sheet) → xóa trống trên web cho y như sheet; cột sheet không có thì
    // không có trong record nên giữ nguyên. Trừ ASIN (còn bổ sung từ báo cáo Amazon) và ảnh mockup (lấy từ Trello).
    // BẢNG MÃ FBM: ô trống giữ giá trị đang có, TRỪ các cột cấu thành giá vốn (Basecost / Shipping fee / Add shipping fee):
    // Total = tổng 3 cột này (cột tính sẵn trong DB) nên sheet xóa ô nào thì web cũng xóa, không thì giá vốn FBM kẹt số cũ.
    const fields = Object.fromEntries(
      Object.entries(record).filter(
        ([field, value]) =>
          allowed.has(field) &&
          (value != null ||
            (channel === "fba" && !KEEP_WHEN_BLANK.has(field)) ||
            (channel !== "fba" && FBM_CLEAR_WHEN_BLANK.has(field))),
      ),
    ) as Row;
    const current = existingByKey.get(key);
    // SKU tạo từ thẻ Trello: web là bản gốc, sheet không ghi đè (đếm ở keptTrelloSkus bên dưới)
    if (isTrelloSku(current)) continue;
    if (!current) {
      const values: Row = { store_id: storeId, sku: record.sku, ...fields };
      for (const field of Object.keys(values)) values[field] = roundTo(values[field], scales.get(field));
      // Lớp 3: UNIQUE(store_id, sku) / FBM UNIQUE(store_id, sku, asin) — trùng thì không ghi đè dòng khác.
      await tx`
        INSERT INTO ${tx(table)} ${tx({ ...values, last_changed_by: actor } as Record<string, unknown>)}
        ON CONFLICT DO NOTHING
      `;
      result.inserted++;
      continue;
    }
    const changes: Row = {};
    for (const [field, value] of Object.entries(fields)) {
      if (!sameValue(value, current[field], scales.get(field))) changes[field] = roundTo(value, scales.get(field));
    }
    // BẢNG MÃ FBA — kết quả đánh giá SKU: ưu tiên người điền trước. Web (tab SKU Testing) hoặc hệ thống tự đánh giá
    // (lib/accounting/sku-auto-eval.ts) đã chốt Phát triển / Hủy + Tháng đánh giá thì sheet còn để Test / trống
    // không kéo ngược về. Sheet đổi sang một kết quả khác (vd Phát triển → Hủy) vẫn áp dụng như cũ.
    if (channel === "fba") {
      if ("status" in changes && isDecidedStatus(current.status as string | null) && !isDecidedStatus(changes.status as string | null)) {
        delete changes.status;
        result.keptWebEvaluations = (result.keptWebEvaluations ?? 0) + 1;
      }
      if ("thang_danh_gia" in changes && changes.thang_danh_gia == null && current.thang_danh_gia != null && String(current.thang_danh_gia).trim()) {
        delete changes.thang_danh_gia;
      }
    }
    const wasDeleted = current.deleted_at != null;
    for (const field of Object.keys(changes)) result.changedFields[field] = (result.changedFields[field] ?? 0) + 1;
    if (Object.keys(changes).length === 0 && !wasDeleted) {
      result.unchanged++;
      continue;
    }
    // Helper object phải đứng ngay sau SET ở câu lệnh chính (postgres.js nhận dạng theo từ khóa đứng trước).
    if (Object.keys(changes).length) {
      await tx`
        UPDATE ${tx(table)} SET ${tx(changes as Record<string, unknown>)}
        WHERE id = ${current.id as string}
      `;
    }
    await tx`
      UPDATE ${tx(table)}
      SET deleted_at = NULL, last_changed_by = ${actor}, updated_at = NOW()
      WHERE id = ${current.id as string}
    `;
    if (wasDeleted) result.restored++;
    else result.updated++;
  }

  // SKU trên web không còn trong BẢNG MÃ (FBA) của sheet → xóa mềm (sheet là bản gốc). Thêm lại vào sheet thì lần đồng bộ
  // sau tự khôi phục (nhánh wasDeleted ở trên). Chốt an toàn: thiếu quá nửa Bảng mã (đọc nhầm tab / sheet trống)
  // thì không xóa gì, chỉ cảnh báo.
  const trelloRows = existing.filter(isTrelloSku);
  if (trelloRows.length) result.keptTrelloSkus = trelloRows.length;
  const missing = existing.filter((row) => row.deleted_at == null && !isTrelloSku(row) && !isH10SyncSku(row) && !bySku.has(keyOf(row.sku, row.asin)));
  result.missingOnSheet = missing.length;
  const active = existing.filter((row) => row.deleted_at == null && !isTrelloSku(row)).length;
  // Chỉ BẢNG MÃ FBA: BẢNG MÃ FBM khóa SKU + ASIN, một SKU có nhiều ASIN và đơn — vẫn chỉ cảnh báo.
  if (channel === "fba" && missing.length && bySku.size > 0 && missing.length <= active * MAX_MISSING_DELETE_RATIO) {
    await tx`
      UPDATE ${tx(table)}
      SET deleted_at = NOW(), last_changed_by = ${actor}, updated_at = NOW()
      WHERE id = ANY(${missing.map((row) => row.id as string)}::uuid[]) AND deleted_at IS NULL
    `;
    result.deleted += missing.length;
    result.deletedSkus = missing.map((row) => String(row.sku));
  }
}

/** BẢNG MÃ FBA: các cột ô trống trên sheet vẫn giữ giá trị đang có trên web (ASIN / FNSKU bổ sung từ báo cáo Amazon) */
const KEEP_WHEN_BLANK = new Set(["asin", "fnsku", "mockup", "mockup_url"]);

/** Dòng BẢNG MÃ tạo từ thẻ Trello (đang hoạt động): đồng bộ sheet bỏ qua */
const isTrelloSku = (row: Record<string, unknown> | undefined) => row?.source === "trello" && row.deleted_at == null;

/** Dòng BẢNG MÃ đồng bộ từ h10-dashboard: sheet vẫn cập nhật được khi có trên sheet, nhưng không tự xóa khi chưa kịp điền vào sheet */
const isH10SyncSku = (row: Record<string, unknown> | undefined) => row?.source === "h10-sync" && row.deleted_at == null;

/** BẢNG MÃ FBM: các cột giá vốn — ô trống trên sheet thì xóa trống trên web (Total = Basecost + Shipping + Add shipping) */
const FBM_CLEAR_WHEN_BLANK = new Set(["basecost", "shipping_fee", "add_shipping_fee"]);

/** Bảng mã: chỉ tự xóa SKU thiếu trên sheet khi số thiếu ≤ tỷ lệ này so với số SKU đang có */
const MAX_MISSING_DELETE_RATIO = 0.5;

async function writeInboundRecords(
  tx: Tx,
  storeId: string,
  storeName: string,
  records: Row[],
  actor: string,
  result: SheetSyncResult,
  force = false,
) {
  await lockOrFail(tx, storeId, "inbound");
  const scales = await numericScales(tx, "accounting_inbound_shipments");

  const skuRows = await tx<{ id: string; sku: string; mockup: string | null; product_type: string | null }[]>`
    SELECT id, sku, COALESCE(mockup_url, mockup) AS mockup, product_type
    FROM accounting_sku_master WHERE store_id = ${storeId} AND deleted_at IS NULL
  `;
  const skuMeta = new Map(skuRows.map((r) => [r.sku.trim().toLowerCase(), r]));

  const existing = await tx<Record<string, unknown>[]>`
    SELECT * FROM accounting_inbound_shipments
    WHERE store_id = ${storeId} AND deleted_at IS NULL
    ORDER BY created_at ASC, id ASC
  `;
  const key = (...parts: unknown[]) => parts.map((p) => norm(p)).join("|");
  const deletedLots = await tx<{ sku: string; ten_lo_hang: string | null; sup: string | null; ngay_request: string | null }[]>`
    SELECT sku, ten_lo_hang, sup, ngay_request
    FROM accounting_inbound_shipments
    WHERE store_id = ${storeId} AND deleted_at IS NOT NULL
      AND custom_fields @> jsonb_build_object(${FULFILL_LOT_DELETED}::text, true)
  `;
  const deletedSkuLots = new Set(deletedLots.map((row) => key(skuMatchKey(row.sku), lotNameOf(row).name)));
  if (deletedSkuLots.size) {
    const activeSkuLots = new Set(existing.map((row) => key(skuMatchKey(row.sku), lotNameOf(row).name)));
    // Keep explicitly removed drafts out of sync unless recreated on the web or shipped.
    records = records.filter((row) => {
      const identity = key(skuMatchKey(row.sku), lotNameOf(row).name);
      return !deletedSkuLots.has(identity) || activeSkuLots.has(identity) || hasShipmentEvidence(row);
    });
  }
  const index = { ship: new Map<string, string[]>(), lo: new Map<string, string[]>(), loose: new Map<string, string[]>() };
  const push = (map: Map<string, string[]>, k: string, id: string) => map.set(k, [...(map.get(k) ?? []), id]);
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of existing) {
    const id = row.id as string;
    byId.set(id, row);
    const sku = skuMatchKey(row.sku);
    if (text(row.shipment_id)) push(index.ship, key(sku, row.shipment_id), id);
    else if (text(row.ten_lo_hang)) push(index.lo, key(sku, row.ten_lo_hang), id);
    else push(index.loose, key(sku, row.ngay_request, row.quantity), id);
  }
  const used = new Set<string>();
  const take = (map: Map<string, string[]>, k: string) => {
    const id = (map.get(k) ?? []).find((candidate) => !used.has(candidate));
    if (id) used.add(id);
    return id;
  };

  // Lớp 1: cùng SKU + Shipment ID (hoặc SKU + Tên lô) chỉ được 1 dòng — đúng ràng buộc
  // uq_accounting_inbound_active_identity của DB. Sheet ghi 1 SKU thành nhiều dòng trong cùng lô
  // (VD 5 thùng × 36) → cộng dồn thành 1 dòng, báo số dòng.
  const byIdentity = new Map<string, Row>();
  const dupRows = new Map<string, number[]>();
  const keyless: Row[] = [];
  for (const r of records) {
    const identity = r.shipment_id ? key(skuMatchKey(r.sku), r.shipment_id) : r.ten_lo_hang ? key(skuMatchKey(r.sku), "lot:", r.ten_lo_hang) : null;
    if (!identity) {
      keyless.push(r);
      continue;
    }
    const previous = byIdentity.get(identity);
    if (previous) {
      dupRows.set(identity, [...(dupRows.get(identity) ?? [Number(previous._row)]), Number(r._row)]);
      byIdentity.set(identity, mergeInboundLines(previous, r));
    } else {
      byIdentity.set(identity, r);
    }
  }
  for (const [identity, rowsOfKey] of dupRows) {
    const r = byIdentity.get(identity)!;
    result.duplicatesInSheet.push(`${r.sku} · ${r.shipment_id ?? r.ten_lo_hang} (dòng ${rowsOfKey.join(", ")})`);
  }
  records = [...byIdentity.values(), ...keyless];

  // Lớp 2: khớp dòng web theo thứ tự ưu tiên (mỗi dòng web chỉ khớp 1 lần).
  const matches = new Map<Row, string | undefined>();
  for (const r of records) {
    if (r.shipment_id) matches.set(r, take(index.ship, key(skuMatchKey(r.sku), r.shipment_id)));
  }
  for (const r of records) {
    if (matches.get(r)) continue;
    // Lô vừa được điền Shipment ID: kế thừa dòng nháp cùng Tên lô
    const id = r.ten_lo_hang ? take(index.lo, key(skuMatchKey(r.sku), r.ten_lo_hang)) : undefined;
    matches.set(r, id ?? take(index.loose, key(skuMatchKey(r.sku), r.ngay_request, r.quantity)));
  }

  // Dòng tạo từ web Đi hàng (source = 'fulfill') không bị xóa khi sheet chưa có: xưởng / yêu cầu đi hàng nhập trên web
  // trước, sheet cập nhật sau. Khi sheet có dòng khớp (SKU + Shipment ID / Tên lô) thì vẫn ghi đè như thường.
  const toDelete = existing.filter((row) => !used.has(row.id as string) && row.source !== "fulfill");
  result.keptFulfillRows = existing.filter((row) => !used.has(row.id as string) && row.source === "fulfill").length;
  const limit = Math.max(20, Math.ceil(existing.length * 0.2));
  if (toDelete.length > limit) {
    if (!force) throw new DeleteGuardError(
      `Dừng đồng bộ: sheet thiếu ${toDelete.length}/${existing.length} dòng đang có trên web (giới hạn an toàn ${limit}). ` +
        "Kiểm tra lại tab CHI TIẾT ĐI HÀNG (lọc, xóa nhầm, sai link?).",
      400,
    );
    result.warnings.push(`Đã bỏ qua giới hạn an toàn: xóa ${toDelete.length}/${existing.length} dòng không còn trên sheet.`);
  }

  const writable = [
    "brand", "sup", "ngay_request", "product_type", "mockup", "sku", "quantity", "line_ship",
    "base_cost_per_unit", "card", "tag", "shipping_fee", "hop_tui", "final_basecost", "total_basecost",
    "ngay_thanh_toan", "ten_lo_hang", "shipment_id", "ngay_di", "ngay_den", "amazon_received",
    "tinh_trang_hang_den_kho", "status", "so_luong_amazon_nhan", "discrepancy", "note", "trang_thai",
  ];

  for (const record of records) {
    const meta = skuMeta.get(String(record.sku).toLowerCase());
    const fields: Row = {};
    for (const field of writable) {
      if (record[field] != null) fields[field] = roundTo(record[field], scales.get(field));
    }
    const targetId = matches.get(record);
    const hasShipmentId = record.shipment_id != null && String(record.shipment_id).trim() !== "" && String(record.shipment_id).trim().toLowerCase() !== "x";
    if (!targetId) {
      const quantity = Number(record.quantity ?? 0);
      const received = (record.so_luong_amazon_nhan ?? record.amazon_received ?? 0) as number;
      const values: Record<string, unknown> = {
        store_id: storeId,
        sku_id: meta?.id ?? null,
        brand: storeName,
        product_type: meta?.product_type ?? null,
        mockup: meta?.mockup ?? null,
        // Trạng thái không tự gán: lấy đúng sheet / báo cáo Check Shipment của Amazon
        status: null,
        tinh_trang_hang_den_kho: null,
        trang_thai: "Phát triển",
        discrepancy: hasShipmentId ? quantity - Number(received) : null,
        ...fields,
        last_changed_by: actor,
      };
      await tx`INSERT INTO accounting_inbound_shipments ${tx(values)}`;
      result.inserted++;
      continue;
    }
    const current = byId.get(targetId)!;
    const changes: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(fields)) {
      if (!sameValue(value, current[field], scales.get(field))) changes[field] = value;
    }
    if (meta?.id && current.sku_id !== meta.id) changes.sku_id = meta.id;
    if (!current.mockup && meta?.mockup && fields.mockup == null) changes.mockup = meta.mockup;
    for (const field of Object.keys(changes)) result.changedFields[field] = (result.changedFields[field] ?? 0) + 1;
    if (Object.keys(changes).length === 0) {
      result.unchanged++;
      continue;
    }
    await tx`
      UPDATE accounting_inbound_shipments
      SET ${tx(changes)}, last_changed_by = ${actor}, updated_at = NOW()
      WHERE id = ${targetId}
    `;
    result.updated++;
  }

  for (const row of toDelete) {
    await tx`
      UPDATE accounting_inbound_shipments
      SET deleted_at = NOW(), last_changed_by = ${actor}, updated_at = NOW()
      WHERE id = ${row.id as string} AND deleted_at IS NULL
    `;
    result.deleted++;
  }
}

/**
 * ĐẦU VÀO FBM PW: thay toàn bộ dòng của store bằng đúng các dòng trên sheet (giữ thứ tự, giữ dòng trùng).
 * Thêm/xóa đếm theo so khớp từng dòng (đa tập) giữa web và sheet; sheet thiếu nhiều dòng thì dừng như Đi Hàng.
 */
async function writePwRecords(tx: Tx, storeId: string, records: Row[], result: SheetSyncResult, force = false) {
  await lockOrFail(tx, storeId, "fbm_pw");
  const lineKey = (r: Partial<Record<"order_id" | "pw_order_id" | "order_name" | "net_price", string | number | null>>) =>
    JSON.stringify([r.order_id ?? null, r.pw_order_id ?? null, r.order_name ?? null, r.net_price == null ? null : Number(r.net_price).toFixed(4)]);

  const existing = await tx<{ order_id: string | null; pw_order_id: string | null; order_name: string | null; net_price: string | null }[]>`
    SELECT order_id, pw_order_id, order_name, net_price::text FROM accounting_fbm_pw_costs
    WHERE store_id = ${storeId} ORDER BY row_no
  `;
  const pool = new Map<string, number>();
  for (const row of existing) {
    const k = lineKey(row);
    pool.set(k, (pool.get(k) ?? 0) + 1);
  }
  for (const r of records) {
    const k = lineKey(r);
    const left = pool.get(k) ?? 0;
    if (left > 0) {
      pool.set(k, left - 1);
      result.unchanged++;
    } else {
      result.inserted++;
    }
  }
  result.deleted = [...pool.values()].reduce((sum, n) => sum + n, 0);

  const limit = Math.max(20, Math.ceil(existing.length * 0.2));
  if (result.deleted > limit) {
    if (!force) throw new DeleteGuardError(
      `Dừng đồng bộ: sheet thiếu ${result.deleted}/${existing.length} dòng đang có trên web (giới hạn an toàn ${limit}). ` +
        "Kiểm tra lại tab ĐẦU VÀO FBM PW (lọc, xóa nhầm, sai link?).",
      400,
    );
    result.warnings.push(`Đã bỏ qua giới hạn an toàn: xóa ${result.deleted}/${existing.length} dòng không còn trên sheet.`);
  }

  const badPrices = records.filter((r) => r._bad_price != null);
  if (badPrices.length) {
    result.warnings.push(
      `${badPrices.length} dòng NetPrice không phải số (để trống), ví dụ dòng ${badPrices.slice(0, 3).map((r) => `${r._row} "${r._bad_price}"`).join(", ")}.`,
    );
  }

  // Không đổi gì (kể cả thứ tự) thì không ghi lại
  const sameOrder = existing.length === records.length && existing.every((row, i) => lineKey(row) === lineKey(records[i]));
  if (sameOrder) return;

  await tx`DELETE FROM accounting_fbm_pw_costs WHERE store_id = ${storeId}`;
  const values = records.map((r, i) => ({
    store_id: storeId,
    row_no: i + 1,
    order_id: r.order_id ?? null,
    pw_order_id: r.pw_order_id ?? null,
    order_name: r.order_name ?? null,
    net_price: r.net_price ?? null,
  }));
  for (let i = 0; i < values.length; i += 5000) {
    await tx`INSERT INTO accounting_fbm_pw_costs ${tx(values.slice(i, i + 5000))}`;
  }
}

/** Đọc sheet và ghi vào DB cho 1 store + 1 loại sheet. dryRun: chạy thật trong transaction rồi rollback. */
export async function syncSheetToDatabase(
  storeId: string,
  type: SheetType,
  url: string,
  actor: string,
  options: {
    dryRun?: boolean;
    /** Chỉ dùng khi chạy thử: ghi lần 2 ngay trong transaction, lần 2 phải không đổi gì. */
    verifyIdempotent?: boolean;
    preloaded?: Awaited<ReturnType<typeof readSheet>>;
    /** Bỏ qua giới hạn an toàn xóa hàng loạt (người dùng đã xác nhận sheet đúng). */
    force?: boolean;
  } = {},
): Promise<SheetSyncResult & { secondPass?: Pick<SheetSyncResult, "inserted" | "updated" | "restored" | "deleted"> }> {
  const store = await getStoreById(storeId);
  if (!store) throw new ApiError("Không tìm thấy Store.", 404);
  const sheet = options.preloaded ?? (await readSheet(url, type));

  const result: SheetSyncResult & { secondPass?: Pick<SheetSyncResult, "inserted" | "updated" | "restored" | "deleted"> } = {
    spreadsheetTitle: sheet.spreadsheetTitle,
    tabTitle: sheet.tabTitle,
    sheetRows: sheet.records.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    restored: 0,
    deleted: 0,
    missingOnSheet: 0,
    changedFields: {},
    duplicatesInSheet: [],
    warnings: [],
    dryRun: Boolean(options.dryRun),
  };

  const sql = await getDatabaseClient();
  try {
    await sql.begin(async (tx) => {
      const write = (target: SheetSyncResult) =>
        type === "inbound"
          ? writeInboundRecords(tx, storeId, store.name, sheet.records, actor, target, options.force)
          : type === "fbm_pw"
          ? writePwRecords(tx, storeId, sheet.records, target, options.force)
          : writeSkuRecords(tx, storeId, type === "sku_fbm" ? "fbm" : "fba", sheet.records, actor, target);
      await write(result);
      if (options.dryRun && options.verifyIdempotent) {
        const second = { ...result, inserted: 0, updated: 0, unchanged: 0, restored: 0, deleted: 0, changedFields: {}, duplicatesInSheet: [], warnings: [] };
        await write(second);
        result.secondPass = { inserted: second.inserted, updated: second.updated, restored: second.restored, deleted: second.deleted };
      }
      if (options.dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }

  if (result.duplicatesInSheet.length) {
    result.warnings.push(type === "inbound"
      ? `${result.duplicatesInSheet.length} SKU ghi nhiều dòng trong cùng lô (đã cộng dồn số lượng và tiền).`
      : `${result.duplicatesInSheet.length} dòng trùng trong sheet (giữ dòng sau cùng).`);
  }
  if (result.missingOnSheet && type !== "inbound") {
    result.warnings.push(
      result.deletedSkus?.length
        ? `Đã xóa ${result.deletedSkus.length} SKU không còn trong sheet: ${result.deletedSkus.slice(0, 20).join(", ")}${result.deletedSkus.length > 20 ? "…" : ""}.`
        : type === "sku_fbm"
        ? `${result.missingOnSheet} SKU trên web không có trong sheet (Bảng mã FBM không tự xóa).`
        : `${result.missingOnSheet} SKU trên web không có trong sheet — quá nửa Bảng mã nên KHÔNG tự xóa, kiểm tra lại link/tab sheet.`,
    );
  }
  if (type === "sku" && result.keptTrelloSkus) {
    result.warnings.push(`${result.keptTrelloSkus} SKU tạo từ thẻ Trello — sheet không ghi đè, không xóa (sửa trên web).`);
  }
  if (type === "inbound" && result.keptFulfillRows) {
    result.warnings.push(`${result.keptFulfillRows} dòng tạo từ web Đi hàng chưa có trên sheet — giữ lại, không xóa.`);
  }
  if (type === "inbound" && !options.dryRun) {
    // Cập nhật số lượng nhận / trạng thái từ Check Shipment như khi import file
    await syncCheckShipmentsToInbound(storeId, undefined, actor).catch(() => {});
  }
  return result;
}

// ----------------- Link theo store -----------------

export function isLinkType(value: unknown): value is LinkType {
  return typeof value === "string" && (LINK_TYPES as string[]).includes(value);
}

export function isSheetType(value: unknown): value is SheetType {
  return typeof value === "string" && (SHEET_TYPES as string[]).includes(value);
}

const LINK_COLUMNS = (sql: Awaited<ReturnType<typeof getDatabaseClient>>) => sql`
  id, store_id, link_type, sheet_url, spreadsheet_title, last_synced_at::text,
  last_status, last_error, last_result, updated_by, updated_at::text
`;

export async function listSheetLinks(): Promise<SheetLink[]> {
  const sql = await getDatabaseClient();
  return sql<SheetLink[]>`SELECT ${LINK_COLUMNS(sql)} FROM inventory_sheet_links ORDER BY store_id, link_type`;
}

async function getSheetLink(storeId: string, linkType: LinkType): Promise<SheetLink | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<SheetLink[]>`
    SELECT ${LINK_COLUMNS(sql)} FROM inventory_sheet_links WHERE store_id = ${storeId} AND link_type = ${linkType}
  `;
  return rows[0] ?? null;
}

/** Ghi nhật ký 1 phần + gộp kết quả phần đó vào link (khóa dòng link để 2 phần ghi song song không đè nhau). */
async function recordPart(
  link: { id: string; store_id: string },
  part: SheetType,
  trigger: SyncTrigger,
  actor: string,
  startedAt: Date,
  outcome: SheetPartOutcome,
) {
  const sql = await getDatabaseClient();
  await sql`
    INSERT INTO inventory_sheet_sync_runs (link_id, store_id, sheet_type, trigger, status, result, error, triggered_by, started_at, finished_at)
    VALUES (${link.id}, ${link.store_id}, ${part}, ${trigger}, ${outcome.ok ? "success" : "error"},
      ${outcome.result ? sql.json(outcome.result as never) : null}, ${outcome.error ?? null}, ${actor}, ${startedAt}, NOW())
  `;
  await sql.begin(async (tx) => {
    const [row] = await tx<{ last_result: SheetLink["last_result"] }[]>`
      SELECT last_result FROM inventory_sheet_links WHERE id = ${link.id} FOR UPDATE
    `;
    if (!row) return;
    const parts = { ...(row.last_result?.parts ?? {}), [part]: outcome };
    const failed = Object.entries(parts).filter(([, p]) => p && !p.ok);
    await tx`
      UPDATE inventory_sheet_links SET
        last_synced_at = NOW(),
        last_status = ${failed.length ? "error" : "success"},
        last_error = ${failed.length ? failed.map(([name, p]) => `${SHEET_TYPE_LABELS[name as SheetType]}: ${p!.error}`).join(" | ") : null},
        last_result = ${tx.json({ parts } as never)}
      WHERE id = ${link.id}
    `;
  });
}

type Preloaded = Awaited<ReturnType<typeof readSheet>>;

// Lớp khóa trong tiến trình: cùng store + phần chỉ chạy 1 lần tại 1 thời điểm (DB còn khóa advisory).
// Khóa quá IN_FLIGHT_STALE_MS coi như lượt cũ đã treo (03/12 lượt 16h kẹt ở File INVENTORY EKASPEEK, giữ khóa tới khi
// app khởi động lại → bấm Đồng bộ chỉ nhận "đang được đồng bộ"): cho chạy lượt mới, khóa advisory DB vẫn chặn chạy chồng.
const IN_FLIGHT_STALE_MS = 10 * 60_000;
const inFlight = new Map<string, number>();

async function runPart(
  link: { id: string; store_id: string; sheet_url: string },
  part: SheetType,
  trigger: SyncTrigger,
  actor: string,
  preloaded?: Preloaded,
  force = false,
): Promise<SheetPartOutcome> {
  const flightKey = `${link.store_id}:${part}`;
  const startedAt = new Date();
  const heldSince = inFlight.get(flightKey);
  if (heldSince !== undefined) {
    if (Date.now() - heldSince < IN_FLIGHT_STALE_MS) {
      return { ok: false, at: startedAt.toISOString(), trigger, error: `${SHEET_TYPE_LABELS[part]} đang được đồng bộ, thử lại sau ít phút.` };
    }
    console.warn(`[InventorySheetSync] ${flightKey}: lượt trước giữ khóa từ ${new Date(heldSince).toISOString()} (treo?) — chạy lượt mới`);
  }
  const token = startedAt.getTime();
  inFlight.set(flightKey, token);
  let outcome: SheetPartOutcome;
  try {
    const result = await syncSheetToDatabase(link.store_id, part, link.sheet_url, `google-sheet:${trigger}${force ? ":force" : ""}:${actor}`, { preloaded, force });
    outcome = { ok: true, at: new Date().toISOString(), trigger, tabTitle: result.tabTitle, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Bị khóa vì tiến trình khác đang đồng bộ cùng phần: không đè trạng thái, lần chạy kia tự ghi kết quả
    if (error instanceof ApiError && error.status === 409) {
      return { ok: false, at: new Date().toISOString(), trigger, error: message };
    }
    console.error(`[InventorySheetSync] ${link.store_id}/${part} (${trigger}) lỗi:`, message);
    outcome = { ok: false, at: new Date().toISOString(), trigger, error: message, ...(error instanceof DeleteGuardError && { blocked: true }) };
  } finally {
    // Lượt treo cũ có kết thúc muộn cũng không xóa khóa của lượt mới
    if (inFlight.get(flightKey) === token) inFlight.delete(flightKey);
  }
  await recordPart(link, part, trigger, actor, startedAt, outcome).catch((error) =>
    console.error("[InventorySheetSync] Không ghi được nhật ký:", error),
  );
  return outcome;
}

export type LinkSyncOutcome = { ok: boolean; parts: Partial<Record<SheetType, SheetPartOutcome>>; error?: string };

async function runLink(
  link: { id: string; store_id: string; link_type: LinkType; sheet_url: string },
  parts: SheetType[],
  trigger: SyncTrigger,
  actor: string,
  preloaded: Partial<Record<SheetType, Preloaded>> = {},
  force = false,
): Promise<LinkSyncOutcome> {
  const results: Partial<Record<SheetType, SheetPartOutcome>> = {};
  // Bảng mã chạy trước để Chi tiết đi hàng gắn đúng SKU
  for (const part of parts) results[part] = await runPart(link, part, trigger, actor, preloaded[part], force);
  // Base Cost tháng: từ sheet chỉ nạp tồn + giá đầu năm (tab TỒN); các tháng sau app tự tính từ dữ liệu server
  // (không đọc tab BASECOST THÁNG). Không chặn kết quả đồng bộ.
  if (link.link_type === "inventory") {
    await syncBaseCostOpeningFromSheet(link.store_id, link.sheet_url, `google-sheet:${trigger}:${actor}`)
      .then((r) => {
        if (r.updated || r.inserted) {
          console.log(`[InventorySheetSync] ${link.store_id} TỒN 1/1: cập nhật ${r.updated}, thêm ${r.inserted} SKU → tính lại Base Cost từ ${r.resyncFrom}`);
        }
      })
      .catch((error) => console.error(`[InventorySheetSync] ${link.store_id} TỒN 1/1 lỗi:`, error instanceof Error ? error.message : error));
  }
  const errors = parts.filter((p) => !results[p]!.ok).map((p) => `${SHEET_TYPE_LABELS[p]}: ${results[p]!.error}`);
  return { ok: errors.length === 0, parts: results, error: errors.length ? errors.join(" | ") : undefined };
}

/** Lưu link (kiểm tra quyền + đủ tab + cột của MỌI phần trước khi lưu) rồi đồng bộ ngay. */
export async function saveSheetLink(storeId: string, linkType: LinkType, url: string, actor: string) {
  if (PAUSED_LINK_TYPES.has(linkType)) throw new ApiError(PAUSED_MESSAGE, 400);
  const store = await getStoreById(storeId);
  if (!store) throw new ApiError("Không tìm thấy Store.", 404);
  if ((linkType === "fbm" || linkType === "fbm_accounting") && !storeHasTeam(store.team, "FBM")) {
    throw new ApiError(`Store ${store.name} không có team FBM nên không có ${LINK_TYPE_LABELS[linkType]}.`, 400);
  }
  if (linkType === "inventory" && !storeHasFbaTeam(store.team)) {
    throw new ApiError(`Store ${store.name} không có team FBA nên không có file INVENTORY.`, 400);
  }
  const spreadsheetId = parseSpreadsheetId(url);
  if (!spreadsheetId) throw new ApiError("Link không phải Google Sheet hợp lệ (cần dạng docs.google.com/spreadsheets/d/...).", 400);

  // Lỗi link / quyền / thiếu tab / thiếu cột báo ngay, không lưu link hỏng
  const preloaded: Partial<Record<SheetType, Preloaded>> = {};
  for (const part of LINK_PARTS[linkType]) {
    try {
      preloaded[part] = await readSheet(url, part);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ApiError(`${SHEET_TYPE_LABELS[part]}: ${message}`, error instanceof ApiError ? error.status : 400);
    }
  }
  const spreadsheetTitle = Object.values(preloaded)[0]?.spreadsheetTitle ?? null;

  const sql = await getDatabaseClient();
  const [link] = await sql<{ id: string }[]>`
    INSERT INTO inventory_sheet_links (store_id, link_type, sheet_url, spreadsheet_id, spreadsheet_title, updated_by)
    VALUES (${storeId}, ${linkType}, ${url.trim()}, ${spreadsheetId}, ${spreadsheetTitle}, ${actor})
    ON CONFLICT (store_id, link_type) DO UPDATE SET
      sheet_url = EXCLUDED.sheet_url, spreadsheet_id = EXCLUDED.spreadsheet_id,
      spreadsheet_title = EXCLUDED.spreadsheet_title, updated_by = EXCLUDED.updated_by,
      last_result = CASE WHEN inventory_sheet_links.spreadsheet_id = EXCLUDED.spreadsheet_id
        THEN inventory_sheet_links.last_result ELSE NULL END,
      updated_at = NOW()
    RETURNING id
  `;
  return runLink(
    { id: link.id, store_id: storeId, link_type: linkType, sheet_url: url.trim() },
    LINK_PARTS[linkType],
    "link_saved",
    actor,
    preloaded,
  );
}

export async function deleteSheetLink(storeId: string, linkType: LinkType) {
  const sql = await getDatabaseClient();
  const res = await sql`DELETE FROM inventory_sheet_links WHERE store_id = ${storeId} AND link_type = ${linkType}`;
  return res.count > 0;
}

/**
 * Đồng bộ ngay theo link đã lưu. part: chỉ 1 tab (nút tải lại của tab đó); không truyền part: cả file.
 * force: bỏ qua giới hạn an toàn xóa hàng loạt (nút "Vẫn đồng bộ" sau khi bị chặn).
 */
export async function syncStoreLink(
  storeId: string,
  target: { linkType: LinkType; part?: SheetType },
  trigger: SyncTrigger,
  actor: string,
  force = false,
): Promise<LinkSyncOutcome & { skipped?: boolean }> {
  if (PAUSED_LINK_TYPES.has(target.linkType)) return { ok: false, skipped: true, parts: {}, error: PAUSED_MESSAGE };
  const link = await getSheetLink(storeId, target.linkType);
  if (!link) return { ok: false, skipped: true, parts: {}, error: "Chưa lưu link Google Sheet cho store này." };
  return runLink(link, target.part ? [target.part] : LINK_PARTS[link.link_type], trigger, actor, {}, force);
}

/**
 * Đồng bộ mọi link Google Sheet của 1 store (Bảng mã FBA → Bảng mã FBM → Kế toán tổng hợp FBM), dùng trước khi tính
 * lại SKU Monthly để số tháng lấy đúng giá / Printway kế toán vừa sửa. Trả danh sách link lỗi (rỗng = ổn).
 */
export async function syncAllLinksOfStore(storeId: string, actor: string) {
  const links = (await listSheetLinks())
    .filter((link) => link.store_id === storeId && !PAUSED_LINK_TYPES.has(link.link_type))
    .sort((a, b) => LINK_TYPES.indexOf(a.link_type) - LINK_TYPES.indexOf(b.link_type));
  const failed: { link_type: LinkType; error?: string }[] = [];
  for (const link of links) {
    const outcome = await runLink(link, LINK_PARTS[link.link_type], "manual", actor);
    if (!outcome.ok) failed.push({ link_type: link.link_type, error: outcome.error });
  }
  return { links: links.length, failed };
}

/** Đồng bộ tất cả link (lịch hằng ngày). Link vừa đồng bộ thành công gần đây thì bỏ qua. */
export async function syncAllSheetLinks(trigger: SyncTrigger, actor = "system", options: { skipRecentMinutes?: number } = {}) {
  const recentAfter = Date.now() - (options.skipRecentMinutes ?? 0) * 60_000;
  const links = (await listSheetLinks())
    .filter((link) => !PAUSED_LINK_TYPES.has(link.link_type))
    .filter((link) => !(link.last_status === "success" && link.last_synced_at && Date.parse(link.last_synced_at) > recentAfter))
    // File INVENTORY (bảng mã FBA) trước, Bảng Mã FBM sau, Kế Toán Tổng Hợp FBM cuối
    .sort((a, b) => LINK_TYPES.indexOf(a.link_type) - LINK_TYPES.indexOf(b.link_type));
  const summary: { store_id: string; link_type: LinkType; ok: boolean; error?: string }[] = [];
  for (const link of links) {
    const outcome = await runLink(link, LINK_PARTS[link.link_type], trigger, actor);
    summary.push({ store_id: link.store_id, link_type: link.link_type, ok: outcome.ok, error: outcome.error });
  }
  return summary;
}

export { getServiceAccountEmail };
