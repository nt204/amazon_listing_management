"use client";

// Các cột của bảng sản phẩm "Nghiên cứu ngách" + nút chọn cột hiển thị (nhớ theo trình duyệt từng người).
// Cột "Sản phẩm" (ảnh + ASIN + tiêu đề) luôn hiện nên không nằm trong danh sách này.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CaretLeftIcon, CaretRightIcon, DownloadSimpleIcon, ImageSquareIcon, XIcon } from "@phosphor-icons/react";
import type { AsinNoteImage } from "@/lib/niche-research/note-images-store";
import { asinGrowth, asinRevenue, asinSales, isMultiVariant, parentSales, salesBasis, type SalesBasis } from "@/lib/niche-research/sales-basis";
import type { AsinSnapshot } from "@/lib/niche-research/snapshot-store";
import {
  normalizeFulfillment,
  sellerStoreUrl,
  type NicheResearchRow,
} from "@/lib/niche-research/types";

export const MATERIAL_LABELS: Record<string, string> = {
  acrylic: "Acrylic",
  resin: "Resin",
  wooden: "Wooden",
  ceramic: "Ceramic",
  porcelain: "Porcelain",
  glass: "Glass",
  metal: "Metal",
  fabric: "Fabric",
  other: "Other",
  unknown: "Unknown",
};
export const DESIGN_LABELS: Record<string, string> = { quote: "Quote", text: "Text", art: "Art", none: "Không design", unknown: "" };
export const FORM_LABELS: Record<string, string> = { flat_2d: "2D phẳng", layered_2d: "2D nhiều lớp", "3d": "3D", unknown: "" };
/** Mã badge SellerSprite trả về. */
export const BADGE_LABELS: Record<string, string> = {
  AC: "Amazon's Choice",
  BS: "Best Seller",
  NR: "New Release",
  EBC: "A+",
  V: "Video",
};

/** SellerSprite trả tiêu đề còn mã HTML ("Handle &amp; Lid"). */
export function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

// Số âm (SellerSprite -1 = không có số liệu, ở các lượt cũ) cũng hiện "–"
const fmt = (n: number | null | undefined) => (n == null || n < 0 ? "–" : n.toLocaleString("en-US"));

/** Mặc định chỉ lấy POD nên bỏ tiền tố "POD-": "POD-FBA" → "FBA". */
export const modelDisplay = (label: string) => label.replace(/^POD-?/, "") || label;

function modelBadge(label: string) {
  if (label === "POD-FBM") return "bg-violet-50 text-violet-800 ring-violet-200";
  if (label.startsWith("POD")) return "bg-blue-50 text-blue-800 ring-blue-200";
  if (label.startsWith("Hãng")) return "bg-slate-100 text-slate-600 ring-slate-200";
  return "bg-white text-slate-500 ring-slate-200";
}

const LISTING_MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});

export function listingMonth(availableDays: number | null | undefined, scannedAt: string) {
  if (availableDays == null || !Number.isFinite(availableDays) || availableDays < 0) return "–";
  const listedAt = new Date(Date.parse(scannedAt) - availableDays * 86_400_000);
  return Number.isNaN(listedAt.getTime()) ? "–" : LISTING_MONTH_FORMAT.format(listedAt);
}

// Thứ tự cột theo luồng xem một ASIN: Sản phẩm → bán được bao nhiêu → là phôi/ngách gì, đối thủ
// → keyword → ai bán → listing/search → ghi chú. Cột thêm đứng cạnh cột cùng nhóm nên bật lên là liền mạch.
// Ngày làm dữ liệu để cuối: cả lượt quét chung một ngày (đã ghi trên đầu trang).
export const PRODUCT_COLUMNS = [
  // Ảnh minh chứng đứng ngay sau cột Sản phẩm (bảng rộng — để cuối thì bị khuất bên phải)
  { id: "shots", label: "Ảnh chụp", group: "Chung" },
  // Bán hàng
  { id: "sales", label: "Sales hiện tại", group: "Bán hàng", right: true },
  { id: "price", label: "Giá", group: "Bán hàng", right: true },
  { id: "listing", label: "Tháng listing", group: "Listing", right: true },
  { id: "rating", label: "Rating", group: "Bán hàng", right: true },
  { id: "revenue", label: "Doanh thu/tháng", group: "Bán hàng", right: true },
  { id: "growth", label: "Sales Growth (MoM)", group: "Bán hàng", right: true },
  { id: "bsr", label: "BSR", group: "Bán hàng", right: true },
  { id: "reviewsDelta", label: "Review mới/tháng", group: "Bán hàng", right: true },
  // Phân loại & đối thủ
  { id: "material", label: "Phôi (loại · chất liệu)", group: "Phân loại" },
  { id: "design", label: "Design", group: "Phân loại" },
  { id: "model", label: "Mô hình", group: "Phân loại" },
  { id: "niche", label: "Ngách", group: "Phân loại" },
  { id: "nicheGroup", label: "Nhóm ngách", group: "Phân loại" },
  { id: "competitors", label: "Đối thủ cùng ngách khác", group: "Phân loại" },
  // Keyword
  { id: "topKw", label: "Top Ranking Kw", group: "Keyword" },
  { id: "adKw", label: "Keyword QC", group: "Keyword" },
  { id: "kwCount", label: "Số keyword", group: "Keyword", right: true },
  // Seller
  { id: "seller", label: "Link store", group: "Seller" },
  { id: "brand", label: "Brand", group: "Seller" },
  { id: "fulfillment", label: "FBA/FBM", group: "Seller" },
  { id: "sellerCountry", label: "Nước seller", group: "Seller" },
  // Listing & search
  { id: "age", label: "Số ngày lên kệ", group: "Listing", right: true },
  { id: "variations", label: "Biến thể", group: "Listing", right: true },
  { id: "badges", label: "Badge", group: "Listing" },
  { id: "seenAt", label: "Vị trí trên search", group: "Search" },
  { id: "sponsored", label: "Quảng cáo", group: "Search" },
  // Ghi chép
  { id: "note", label: "Note", group: "Chung" },
  { id: "date", label: "Ngày làm dữ liệu", group: "Chung" },
] as const satisfies ReadonlyArray<{ id: string; label: string; group: string; right?: boolean; lead?: boolean }>;

export type ProductColumnId = (typeof PRODUCT_COLUMNS)[number]["id"];

const ALL_IDS = PRODUCT_COLUMNS.map((c) => c.id) as ProductColumnId[];
/** Mặc định: đúng các cột của sheet nghiên cứu team đang làm tay. */
// Bỏ "Ngày làm dữ liệu": cả lượt quét chung một ngày, đã ghi trên đầu trang (vẫn bật lại được trong "Cột").
// 08/12/2026 (R&D thấy bảng lộn xộn): mặc định đọc theo thứ tự Sản phẩm → Sales → Giá → Lên kệ → Rating → Mẫu
// (phôi · chủ đề · design gộp một ô). Bỏ khỏi mặc định: Note, Đối thủ, Top keyword — vẫn bật lại được trong "Cột".
const SHEET_IDS: ProductColumnId[] = ["sales", "price", "listing", "rating", "material", "niche", "design", "seller", "shots"];

// --- Lưu lựa chọn cột trong localStorage (tiện riêng từng người; lỗi/không có thì dùng mặc định) ---
// v2: đổi mặc định sang bộ cột theo sheet team (bỏ lựa chọn cũ của bản "hiện tất cả")
// v3: thêm cột "Ảnh chụp" — ai đã chọn cột ở v2 thì giữ lựa chọn cũ + bật thêm cột này
// v4: tắt cột "Ngày làm dữ liệu" — giữ lựa chọn cũ của v3/v2, chỉ bỏ cột này
// v5: bật Giá / Tháng listing / Rating / Design, tắt Note / Đối thủ / Top keyword — giữ phần còn lại của lựa chọn cũ
const STORAGE_KEY = "niche-research:product-columns:v5";
const V4_KEY = "niche-research:product-columns:v4";
const V3_KEY = "niche-research:product-columns:v3";
const PREVIOUS_KEY = "niche-research:product-columns:v2";
const CHANGE_EVENT = "niche-research-columns-change";

function readStored(): string {
  try {
    const current = window.localStorage.getItem(STORAGE_KEY);
    if (current != null) return current;
  } catch {
    return "";
  }
  const older = readBeforeV5();
  if (!older) return older;
  try {
    const ids = JSON.parse(older) as string[];
    if (!Array.isArray(ids)) return "";
    const next = ids.filter((id) => id !== "note" && id !== "competitors" && id !== "topKw");
    for (const id of ["price", "listing", "rating", "design"]) if (!next.includes(id)) next.push(id);
    return JSON.stringify(next);
  } catch {
    return "";
  }
}

/** Lựa chọn cột của các bản trước v5 (đã chuyển đổi tới mức v4); "" = chưa từng chọn → dùng mặc định. */
function readBeforeV5(): string {
  try {
    const v4 = window.localStorage.getItem(V4_KEY);
    if (v4 != null) return v4;
    const v3 = window.localStorage.getItem(V3_KEY);
    const previous = v3 ?? window.localStorage.getItem(PREVIOUS_KEY);
    if (!previous) return "";
    const ids = JSON.parse(previous) as string[];
    if (!Array.isArray(ids)) return JSON.stringify(SHEET_IDS);
    return JSON.stringify((v3 ? ids : [...ids, "shots"]).filter((id) => id !== "date"));
  } catch {
    return "";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useVisibleColumns(): [ProductColumnId[], (ids: ProductColumnId[]) => void] {
  const stored = useSyncExternalStore(subscribe, readStored, () => "");
  const visible = useMemo(() => {
    if (!stored) return SHEET_IDS;
    try {
      const ids = JSON.parse(stored) as string[];
      return ALL_IDS.filter((id) => ids.includes(id));
    } catch {
      return SHEET_IDS;
    }
  }, [stored]);
  const setVisible = (ids: ProductColumnId[]) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Trình duyệt chặn lưu → vẫn đổi trong phiên này không được; bỏ qua
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };
  return [visible, setVisible];
}

export function ColumnPicker({ visible, onChange }: { visible: ProductColumnId[]; onChange: (ids: ProductColumnId[]) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  const groups = Array.from(new Set(PRODUCT_COLUMNS.map((c) => c.group)));
  const toggle = (id: ProductColumnId) =>
    onChange(visible.includes(id) ? visible.filter((v) => v !== id) : ALL_IDS.filter((v) => v === id || visible.includes(v)));

  return (
    <>
      <button
        type="button"
        aria-label={`Cột hiển thị (${visible.length + 2}/${ALL_IDS.length + 2})`}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-100"
      >
        Cột
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="niche-column-picker-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(92vw,620px)] max-w-none overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/55"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <h2 id="niche-column-picker-title" className="text-[18px]/[24px] font-bold">Cột hiển thị</h2>
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-[40px] rounded-lg bg-blue-700 px-4 font-bold text-white hover:bg-blue-800">
            Xong
          </button>
        </div>
        <div className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-[14px] font-semibold">
            <button type="button" onClick={() => onChange(ALL_IDS)} className="min-h-[36px] rounded-md bg-blue-50 px-2 text-blue-800 hover:bg-blue-100">
              Hiện tất cả
            </button>
            <button type="button" onClick={() => onChange(SHEET_IDS)} className="min-h-[36px] rounded-md bg-blue-50 px-2 text-blue-800 hover:bg-blue-100">
              Mặc định
            </button>
            <button type="button" onClick={() => onChange([])} className="min-h-[36px] rounded-md px-2 text-slate-700 hover:bg-slate-100">
              Bỏ chọn hết
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {groups.map((group) => (
              <fieldset key={group}>
                <legend className="mb-1 text-[14px] font-bold text-slate-900">{group}</legend>
                {PRODUCT_COLUMNS.filter((c) => c.group === group).map((c) => (
                  <label key={c.id} className="flex min-h-[34px] cursor-pointer items-center gap-2 text-[14px] text-slate-700">
                    <input
                      type="checkbox"
                      className="size-[15px] accent-blue-600"
                      checked={visible.includes(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                    {c.label}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}

const sub = (text: ReactNode) => <div className="text-[14px]/[20px] text-slate-700">{text}</div>;

/** Seller (link store) + brand trên một dòng, đặt dưới ASIN trong ô Sản phẩm. */
/** Kiểu nhãn theo loại số sales — dùng chung bảng ASIN và hộp Chi tiết ASIN. */
export const SALES_BASIS_TONE: Record<SalesBasis, string> = {
  asin: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  floor: "bg-sky-50 text-sky-700 ring-sky-200",
  parent_only: "bg-amber-50 text-amber-800 ring-amber-200",
  under_100: "bg-slate-100 text-slate-600 ring-slate-200",
  none: "bg-slate-100 text-slate-500 ring-slate-200",
};

/** Sales/tháng hiển thị cho ASIN: số chính + nhãn loại số + số cả nhóm (nếu nhiều biến thể). */
export function salesDisplay(row: NicheResearchRow): { basis: SalesBasis; value: string; note: string; parentNote: string | null } {
  const m = row.metrics;
  const basis = salesBasis(row);
  const parent = parentSales(row);
  const multi = (m?.variations ?? 0) > 1;
  const parentNote = parent != null && multi ? `cả nhóm ${fmt(parent)} · ${m!.variations} biến thể` : null;
  switch (basis) {
    case "asin":
      return {
        basis,
        value: fmt(m?.monthlySales),
        note: m?.salesSource === "helium10" ? "riêng ASIN · H10" : m?.salesSource === "asin_child" ? "riêng ASIN · tra bù" : "riêng ASIN",
        parentNote,
      };
    case "floor":
      return { basis, value: `≥ ${fmt(m?.monthlySales)}`, note: "tối thiểu · nhãn Amazon", parentNote };
    case "parent_only":
      return { basis, value: "Chờ tra", note: "chưa có số riêng", parentNote };
    case "under_100":
      return { basis, value: "< 100", note: "cả nhóm dưới 100", parentNote };
    default:
      return { basis, value: "–", note: "", parentNote: null };
  }
}

/** Amazon gộp rating / review / BSR cho mọi biến thể cùng ASIN cha — số đúng như Amazon hiện nhưng không riêng ASIN. */
export const GROUP_ONLY_HELP =
  "Số của CẢ NHÓM biến thể (ASIN cha): Amazon gộp rating / review / BSR cho mọi biến thể, không có số riêng từng ASIN. Growth MoM của SellerSprite cũng tính trên cả nhóm nên ẩn.";

export function GroupTag() {
  return (
    <span title={GROUP_ONLY_HELP} className="mt-0.5 inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 text-[11px]/[18px] font-semibold text-slate-600 ring-1 ring-slate-200">
      cả nhóm
    </span>
  );
}

const SALES_HELP = [
  "Sales/tháng của RIÊNG ASIN này.",
  "• Nhãn xanh lá = số riêng ASIN (SellerSprite khi chỉ 1 biến thể, Helium 10, hoặc tra bù)",
  "• ≥ = số tối thiểu theo nhãn \"bought in past month\" của Amazon",
  "• Chờ tra = SellerSprite chỉ có số cả nhóm biến thể, đang chờ tra số riêng",
  "• < 100 = cả nhóm dưới 100 nên riêng ASIN chắc chắn dưới 100",
].join("\n");

function SalesCell({ row }: { row: NicheResearchRow }) {
  const { basis, value, note, parentNote } = salesDisplay(row);
  const pending = basis === "parent_only" || basis === "under_100";
  return (
    <span className="block min-w-[104px] text-slate-950" title={SALES_HELP}>
      <span
        className={`block tracking-tight tabular-nums ${
          pending ? "text-[17px]/[28px] font-semibold text-slate-400" : "text-[22px]/[28px] font-bold text-[#0F172A]"
        }`}
      >
        {value}
      </span>
      {note && (
        <span className={`mt-0.5 inline-block whitespace-nowrap rounded px-1.5 text-[11px]/[18px] font-semibold ring-1 ${SALES_BASIS_TONE[basis]}`}>
          {note}
        </span>
      )}
      {parentNote && <span className="block whitespace-nowrap text-[12px] font-medium text-slate-500">{parentNote}</span>}
      {row.hit.boughtText && basis !== "floor" && (
        <span className="block whitespace-nowrap text-[12px] font-medium text-slate-600">{row.hit.boughtText.replace(/ in past month/i, "")}</span>
      )}
    </span>
  );
}

export function renderSellerInline(row: NicheResearchRow): ReactNode {
  const m = row.metrics;
  if (!m?.sellerName && !m?.brand) return null;
  const store = sellerStoreUrl(m?.sellerId ?? "");
  const brand = m?.brand && m.brand.toLowerCase() !== (m?.sellerName ?? "").toLowerCase() ? m.brand : "";
  return (
    <span className="min-w-0 truncate text-[13px] text-slate-700">
      {m?.sellerName &&
        (store ? (
          <a href={store} target="_blank" rel="noreferrer" className="font-medium hover:text-blue-700 hover:underline">
            {m.sellerName}
          </a>
        ) : (
          <span className="font-medium">{m.sellerName}</span>
        ))}
      {brand && <span className="text-slate-500">{m?.sellerName ? " · " : ""}Brand {brand}</span>}
    </span>
  );
}

/** Ô gộp "Phôi · Ngách" của bảng ASIN: 2 dòng nhãn – giá trị, phần phụ (phôi, dạng, nhóm ngách) nhạt hơn. */
export function renderBlankNiche(
  row: NicheResearchRow,
  ctx: { productType?: string; onNiche?: (niche: string) => void; showDesign?: boolean },
): ReactNode {
  const c = row.classification;
  const productType = c?.productType && c.productType !== ctx.productType ? c.productType : "";
  const blankMeta = [productType, c?.form ? FORM_LABELS[c.form] : ""].filter(Boolean).join(" · ");
  const nicheMeta = [c?.nicheGroup, c?.personalized ? "personalized" : ""].filter(Boolean).join(" · ");
  return (
    <div className="min-w-[180px] space-y-1">
      <div className="whitespace-nowrap">
        <span className="font-semibold">{MATERIAL_LABELS[c?.material ?? "unknown"]}</span>
        {blankMeta && <span className="text-[13px] text-slate-600"> · {blankMeta}</span>}
      </div>
      <div className="min-w-0">
        {c?.niche && ctx.onNiche ? (
          <button type="button" onClick={() => ctx.onNiche?.(c.niche)} className="text-left font-semibold hover:text-blue-700 hover:underline">
            {c.niche}
          </button>
        ) : (
          <span className="font-semibold">{c?.niche || "–"}</span>
        )}
        {nicheMeta && <span className="text-[13px] text-slate-600"> · {nicheMeta}</span>}
      </div>
      {ctx.showDesign && DESIGN_LABELS[c?.designType ?? "unknown"] && (
        <span className="inline-block rounded bg-violet-50 px-1.5 text-[12px] font-semibold text-violet-700">
          Design: {DESIGN_LABELS[c?.designType ?? "unknown"]}
        </span>
      )}
    </div>
  );
}

/** Giá trị để sắp xếp khi bấm tiêu đề cột; null = cột không sắp xếp được / ô trống (luôn xuống cuối). */
const SORT_VALUE: Partial<Record<ProductColumnId, (row: NicheResearchRow) => number | null | undefined>> = {
  // Chỉ số riêng ASIN (chuẩn / tối thiểu); ASIN mới có số cả nhóm biến thể → cuối danh sách
  sales: (r) => asinSales(r),
  revenue: (r) => asinRevenue(r),
  growth: (r) => asinGrowth(r),
  price: (r) => r.metrics?.price,
  bsr: (r) => r.metrics?.bsr,
  rating: (r) => r.metrics?.rating,
  reviewsDelta: (r) => r.metrics?.reviewsDelta,
  listing: (r) => (r.metrics?.availableDays != null ? -r.metrics.availableDays : null),
  age: (r) => r.metrics?.availableDays,
  variations: (r) => r.metrics?.variations,
  topKw: (r) => (r.keywords.length ? r.keywords.length : null),
  kwCount: (r) => (r.keywords.length ? r.keywords.length : null),
  adKw: (r) => (r.keywords.some((k) => "adRank" in k) ? r.keywords.filter((k) => k.adRank != null).length : null),
};
export const isSortableColumn = (id: ProductColumnId) => id in SORT_VALUE;
export function productSortValue(id: ProductColumnId, row: NicheResearchRow): number | null {
  const v = SORT_VALUE[id]?.(row);
  return v == null || !Number.isFinite(v) ? null : v;
}
/** Bấm lần đầu: BSR xếp nhỏ → lớn (hạng tốt trước), còn lại lớn → nhỏ. */
export const defaultSortAsc = (id: ProductColumnId) => id === "bsr";

/** Nội dung một ô (không gồm thẻ td). */
export function renderProductCell(
  id: ProductColumnId,
  row: NicheResearchRow,
  ctx: {
    model: string;
    scannedAt: string;
    productType?: string;
    onNiche?: (niche: string) => void;
    /** ASIN khác cùng ngách trong lượt, sales cao nhất trước. */
    competitors?: Array<{ asin: string; sales: number | null; image?: string; title?: string }>;
    onOpenAsin?: (asin: string) => void;
    note?: string;
    onSaveNote?: (asin: string, note: string) => Promise<void>;
    /** Ảnh chụp đính kèm note (minh chứng bán tốt). */
    noteImages?: AsinNoteImage[];
    /** Ảnh máy quét tự chụp (trang sản phẩm / ô kết quả search). */
    snapshots?: AsinSnapshot[];
    onNoteImagesChange?: (asin: string, images: AsinNoteImage[]) => void;
    /** Mở bảng keyword đầy đủ của ASIN (kiểu Cerebro). */
    onShowKeywords?: (row: NicheResearchRow, adOnly?: boolean) => void;
  },
): ReactNode {
  const m = row.metrics;
  const c = row.classification;
  switch (id) {
    case "date":
      return new Date(ctx.scannedAt).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
    case "brand":
      return m?.brand || "–";
    case "niche":
      return (
        <>
          {c?.niche && ctx.onNiche ? (
            <button
              type="button"
              onClick={() => ctx.onNiche?.(c.niche)}
              className="text-left font-semibold text-slate-800 hover:text-blue-700"
            >
              {c.niche}
            </button>
          ) : c?.niche || "–"}
          {c?.nicheGroup && sub(c.nicheGroup)}
          {c?.personalized && sub("personalized")}
        </>
      );
    case "nicheGroup":
      return c?.nicheGroup || "–";
    case "material": {
      // Dòng 1: chất liệu (đậm) · dòng 2: phôi · dạng — không xuống dòng giữa chừng
      const meta = [c?.productType || ctx.productType, c?.form ? FORM_LABELS[c.form] : ""].filter(Boolean).join(" · ");
      return (
        <div className="whitespace-nowrap">
          <span className="font-semibold">{MATERIAL_LABELS[c?.material ?? "unknown"]}</span>
          {meta && <div className="text-[13px]/[18px] text-slate-700">{meta}</div>}
        </div>
      );
    }
    case "design":
      return DESIGN_LABELS[c?.designType ?? "unknown"] || "–";
    case "model":
      return (
        <span className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[14px]/[20px] font-bold ring-1 ${modelBadge(ctx.model)}`}>
          {modelDisplay(ctx.model)}
        </span>
      );
    case "sales":
      return <SalesCell row={row} />;
    case "revenue": {
      const revenue = asinRevenue(row);
      if (revenue != null) return `$${fmt(revenue)}`;
      return m?.monthlyRevenue != null && salesBasis(row) !== "none" ? (
        <span className="whitespace-nowrap text-[13px] text-slate-400" title="Doanh thu của cả nhóm biến thể — chưa có số riêng ASIN">
          cả nhóm ${fmt(Math.round(m.monthlyRevenue))}
        </span>
      ) : (
        "–"
      );
    }
    case "growth": {
      // SellerSprite tính growth trên số cả nhóm biến thể → ASIN nhiều biến thể không hiện
      const growth = asinGrowth(row);
      if (growth != null) return `${growth > 0 ? "+" : ""}${fmt(Math.round(growth))}%`;
      return isMultiVariant(row) && m?.salesGrowth != null ? (
        <span className="text-slate-400" title={GROUP_ONLY_HELP}>–</span>
      ) : (
        "–"
      );
    }
    case "price":
      return m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–";
    case "bsr":
      return (
        <>
          {m?.bsr != null ? `#${fmt(m.bsr)}` : "–"}
          {m?.bsrCategory && <div className="whitespace-nowrap text-slate-600">{m.bsrCategory}</div>}
          {m?.bsr != null && isMultiVariant(row) && <GroupTag />}
        </>
      );
    case "rating":
      return (
        <>
          {m?.rating != null ? (
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
              {m.rating.toFixed(1)}
              <span aria-hidden="true" className="text-[15px] text-amber-400">★</span>
            </span>
          ) : (
            "–"
          )}
          <div className="whitespace-nowrap text-[14px]/[20px] text-slate-700">{fmt(m?.reviews)} review</div>
          {(m?.rating != null || m?.reviews != null) && isMultiVariant(row) && <GroupTag />}
        </>
      );
    case "reviewsDelta":
      return m?.reviewsDelta != null ? (
        <>
          +{fmt(m.reviewsDelta)}
          {isMultiVariant(row) && <GroupTag />}
        </>
      ) : (
        "–"
      );
    case "listing":
      return listingMonth(m?.availableDays, ctx.scannedAt);
    case "age":
      return m?.availableDays != null ? `${fmt(m.availableDays)} ngày` : "–";
    case "variations":
      return (
        <>
          {fmt(m?.variations)}
          {m?.parentAsin && m.parentAsin !== row.hit.asin && sub(`cha ${m.parentAsin}`)}
        </>
      );
    case "badges":
      return m?.badges?.length ? (
        <span className="block min-w-32">{m.badges.map((b) => BADGE_LABELS[b] ?? b).join(", ")}</span>
      ) : (
        "–"
      );
    case "seller": {
      const store = sellerStoreUrl(m?.sellerId ?? "");
      // Brand làm dòng phụ khi khác tên store (trùng thì khỏi lặp)
      const brand = m?.brand && m.brand.toLowerCase() !== (m?.sellerName ?? "").toLowerCase() ? m.brand : "";
      return (
        <div className="max-w-[160px]">
          {store ? (
            <a href={store} target="_blank" rel="noreferrer" className="block truncate font-semibold hover:text-blue-700">
              {m?.sellerName || "Store"}
            </a>
          ) : (
            <span className="block truncate">{m?.sellerName || "–"}</span>
          )}
          {brand && (
            <div className="truncate text-[13px]/[18px] text-slate-700" title={`Brand: ${brand}`}>
              Brand: {brand}
            </div>
          )}
        </div>
      );
    }
    case "sellerCountry":
      return m?.sellerCountry || "–";
    case "fulfillment":
      return normalizeFulfillment(m?.fulfillment ?? "") || "–";
    case "seenAt":
      return <span className="block min-w-40 max-w-56 text-slate-600">{row.seenAt.join(", ")}</span>;
    case "sponsored":
      return row.hit.sponsored ? "Có (chỉ thấy ở vị trí QC)" : "Không";
    case "topKw": {
      // Chỉ hiện số keyword; bấm mới mở bảng keyword đầy đủ
      if (!row.keywords.length) return <span className="text-slate-500">–</span>;
      if (!ctx.onShowKeywords) return fmt(row.keywords.length);
      return (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Xem ${row.keywords.length} keyword của ${row.hit.asin}`}
          onClick={() => ctx.onShowKeywords!(row)}
          className="inline-flex min-h-[28px] min-w-[44px] items-center justify-center whitespace-nowrap rounded-md bg-[#DBEAFE] px-2.5 text-[13px] font-semibold tabular-nums text-[#1D4ED8] transition-colors duration-150 hover:bg-[#BFDBFE]"
        >
          {fmt(row.keywords.length)}
        </button>
      );
    }
    case "adKw": {
      // Chỉ hiện số keyword đang chạy QC (có SP Rank); bấm mở bảng keyword đã lọc sẵn SP Rank
      if (!row.keywords.length) return <span className="text-slate-500">–</span>;
      // Lượt chạy trước khi lấy SP rank không có trường adRank
      if (!row.keywords.some((k) => "adRank" in k)) return <span className="whitespace-nowrap text-slate-500">chưa lấy</span>;
      const adCount = row.keywords.filter((k) => k.adRank != null).length;
      if (!adCount) return <span className="text-slate-500">0</span>;
      if (!ctx.onShowKeywords) return fmt(adCount);
      return (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Xem ${adCount} keyword chạy QC của ${row.hit.asin}`}
          onClick={() => ctx.onShowKeywords!(row, true)}
          className="inline-flex min-h-[28px] min-w-[44px] items-center justify-center whitespace-nowrap rounded-md bg-[#DBEAFE] px-2.5 text-[13px] font-semibold tabular-nums text-[#1D4ED8] transition-colors duration-150 hover:bg-[#BFDBFE]"
        >
          {fmt(adCount)}
        </button>
      );
    }
    case "competitors":
      if (!ctx.competitors) return "–";
      return ctx.competitors.length ? (
        <div className="flex gap-2">
          {ctx.competitors.map((other) => {
            const thumb = (
              <>
                {other.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={other.image}
                    alt=""
                    loading="lazy"
                    className="mx-auto size-[var(--comp-thumb,3rem)] rounded-md border border-slate-200 bg-white object-contain transition-colors duration-150 group-hover/comp:border-blue-500"
                  />
                ) : (
                  <div className="mx-auto size-[var(--comp-thumb,3rem)] rounded-md bg-slate-100" />
                )}
                <span className="mt-1 block font-semibold tabular-nums">{fmt(other.sales)}</span>
              </>
            );
            const tip = `${other.title}\n${other.asin} · ${fmt(other.sales)}/tháng`;
            const cls = "group/comp block w-[calc(var(--comp-thumb,3rem)+0.5rem)] text-center text-[12px] text-slate-950 hover:text-blue-700";
            return ctx.onOpenAsin ? (
              <button key={other.asin} type="button" aria-haspopup="dialog" aria-label={`Mở ${other.asin}`} title={tip} onClick={() => ctx.onOpenAsin!(other.asin)} className={cls}>
                {thumb}
              </button>
            ) : (
              <a key={other.asin} href={`https://www.amazon.com/dp/${other.asin}`} target="_blank" rel="noreferrer" title={tip} className={cls}>
                {thumb}
              </a>
            );
          })}
        </div>
      ) : (
        <span className="text-slate-500">chỉ mình ASIN này</span>
      );
    case "note":
      return ctx.onSaveNote ? (
        <NoteCell
          key={`${row.hit.asin}:${ctx.note ?? ""}`}
          asin={row.hit.asin}
          initial={ctx.note ?? ""}
          onSave={ctx.onSaveNote}
          images={ctx.noteImages ?? []}
          onImagesChange={ctx.onNoteImagesChange}
        />
      ) : (
        <>
          {ctx.note || (ctx.noteImages?.length ? "" : "–")}
          {!!ctx.noteImages?.length && <NoteImageStrip asin={row.hit.asin} images={ctx.noteImages} />}
        </>
      );
    case "shots":
      return ctx.snapshots?.length ? <SnapshotStrip asin={row.hit.asin} snapshots={ctx.snapshots} /> : <span className="text-slate-400">–</span>;
    case "kwCount": {
      if (!row.keywords.length) return "–";
      const ads = row.keywords.filter((k) => k.adRank != null).length;
      return (
        <>
          {fmt(row.keywords.length)}
          {ads > 0 && sub(`${ads} có QC`)}
        </>
      );
    }
  }
}

const noteImageUrl = (id: string) => `/api/niche-research/notes/images/${id}`;

/** Lấy các tệp ảnh từ clipboard / kéo thả. */
function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const files: File[] = [];
  for (const entry of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const file = entry instanceof File ? entry : entry.kind === "file" ? entry.getAsFile() : null;
    if (file && file.type.startsWith("image/")) files.push(file);
  }
  return files;
}

/**
 * Ô ghi chú sửa tại chỗ: chữ lưu khi rời ô (blur). Note dùng chung cả team, theo ASIN.
 * Ảnh chụp (minh chứng bán tốt): dán Ctrl+V vào ô, kéo thả vào ô, hoặc bấm nút ảnh.
 */
function NoteCell({
  asin,
  initial,
  onSave,
  images,
  onImagesChange,
}: {
  asin: string;
  initial: string;
  onSave: (asin: string, note: string) => Promise<void>;
  images: AsinNoteImage[];
  onImagesChange?: (asin: string, images: AsinNoteImage[]) => void;
}) {
  const [value, setValue] = useState(initial);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [upload, setUpload] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function save() {
    if (value.trim() === initial.trim()) return;
    setState("saving");
    try {
      await onSave(asin, value);
      setState("saved");
    } catch {
      setState("error");
    }
  }

  async function uploadFiles(files: File[]) {
    if (!files.length || !onImagesChange || upload.busy) return;
    setUpload({ busy: true, error: null });
    let current = images;
    try {
      for (const file of files) {
        const form = new FormData();
        form.set("asin", asin);
        form.set("file", file);
        const res = await fetch("/api/niche-research/notes/images", { method: "POST", body: form });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Không lưu được ảnh.");
        current = [...current, body.image as AsinNoteImage];
        onImagesChange(asin, current);
      }
      setUpload({ busy: false, error: null });
    } catch (e) {
      setUpload({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  async function removeImage(id: string) {
    if (!onImagesChange || !window.confirm("Xoá ảnh này khỏi note?")) return;
    const res = await fetch(noteImageUrl(id), { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      setUpload({ busy: false, error: "Không xoá được ảnh." });
      return;
    }
    onImagesChange(
      asin,
      images.filter((img) => img.id !== id),
    );
  }

  return (
    <div
      className={`w-48 rounded-lg 2xl:w-60 ${dragging ? "outline-2 outline-dashed outline-blue-400" : ""}`}
      onDragOver={(e) => {
        if (!onImagesChange || !Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        const files = imageFiles(e.dataTransfer.files);
        if (!files.length) return;
        e.preventDefault();
        void uploadFiles(files);
      }}
    >
      <div className="flex items-start gap-1.5">
        <textarea
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setState("idle");
          }}
          onBlur={save}
          onPaste={(e) => {
            const files = imageFiles(e.clipboardData.items);
            if (!files.length) return;
            e.preventDefault();
            void uploadFiles(files);
          }}
          rows={1}
          maxLength={2000}
          aria-label={`Note cho ${asin}`}
          placeholder="Ghi chú…"
          className="max-h-40 min-h-[36px] min-w-0 flex-1 resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-[7px] text-[13px]/[20px] text-slate-950 [field-sizing:content] placeholder:text-slate-400 hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-blue-500"
        />
        {onImagesChange && images.length < 6 && (
          <>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={upload.busy}
              title="Thêm ảnh (hoặc dán Ctrl+V / kéo thả vào ô note)"
              aria-label={`Thêm ảnh cho ${asin}`}
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 text-slate-500 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50 ${upload.busy ? "animate-pulse" : ""}`}
            >
              <ImageSquareIcon size={15} />
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              hidden
              onChange={(e) => {
                void uploadFiles(imageFiles(e.target.files));
                e.target.value = "";
              }}
            />
          </>
        )}
      </div>
      {images.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <NoteImageStrip asin={asin} images={images} onRemove={onImagesChange ? removeImage : undefined} />
        </div>
      )}
      {/* Chỉ báo khi có lỗi — lưu thành công thì im lặng cho gọn */}
      {(state === "error" || upload.error) && (
        <div className="text-[12px] text-rose-600">{upload.error ?? "Chưa lưu được, thử lại"}</div>
      )}
    </div>
  );
}

/** Dải ảnh nhỏ của note; bấm để phóng to. */
function NoteImageStrip({
  asin,
  images,
  onRemove,
}: {
  asin: string;
  images: AsinNoteImage[];
  onRemove?: (id: string) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      {images.map((img, i) => (
        <div key={img.id} className="group/img relative">
          <button
            type="button"
            onClick={() => setOpen(i)}
            title={`Ảnh ${i + 1} · ${img.createdByName} · ${new Date(img.createdAt).toLocaleDateString("vi-VN")}`}
            className="block h-10 w-14 overflow-hidden rounded-md border border-slate-200 bg-slate-50 hover:border-blue-400"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API có đăng nhập */}
            <img src={noteImageUrl(img.id)} alt={`Ảnh note ${i + 1} của ${asin}`} loading="lazy" className="h-full w-full object-cover object-top" />
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(img.id)}
              aria-label={`Xoá ảnh ${i + 1}`}
              className="absolute -right-1.5 -top-1.5 hidden h-5 w-5 place-items-center rounded-full bg-slate-800 text-white shadow group-hover/img:grid focus-visible:grid"
            >
              <XIcon size={11} weight="bold" />
            </button>
          )}
        </div>
      ))}
      {open != null && images[open] && (
        <ImageViewer
          title={`Ảnh note của ${asin}`}
          items={images.map((img, i) => ({
            src: noteImageUrl(img.id),
            alt: `Ảnh note ${i + 1} của ${asin}`,
            caption: `${asin} · ảnh ${i + 1}/${images.length} · ${img.createdByName} · ${new Date(img.createdAt).toLocaleString("vi-VN")}`,
          }))}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

const SNAPSHOT_LABEL: Record<AsinSnapshot["kind"], string> = { page: "Trang SP", card: "Ô search" };
const snapshotUrl = (id: string, thumb = false) => `/api/niche-research/snapshots/${id}${thumb ? "?size=thumb" : ""}`;

/** Ảnh máy quét tự chụp: trang sản phẩm (đầu trang) + ô kết quả search. Bấm để phóng to. */
export function SnapshotStrip({ asin, snapshots }: { asin: string; snapshots: AsinSnapshot[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="flex items-start gap-1.5">
      {snapshots.map((snap, i) => (
        <button
          key={snap.id}
          type="button"
          onClick={() => setOpen(i)}
          title={`${SNAPSHOT_LABEL[snap.kind]} · chụp ${new Date(snap.capturedAt).toLocaleDateString("vi-VN")}`}
          className="group/shot flex flex-col items-center gap-0.5"
        >
          <span
            className={`block overflow-hidden rounded-md border border-slate-200 bg-white group-hover/shot:border-blue-400 ${
              snap.kind === "page" ? "h-12 w-[72px]" : "h-12 w-9"
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API có đăng nhập */}
            <img
              src={snapshotUrl(snap.id, snap.kind === "page")}
              alt={`${SNAPSHOT_LABEL[snap.kind]} của ${asin}`}
              loading="lazy"
              className="h-full w-full object-cover object-top"
            />
          </span>
        </button>
      ))}
      {open != null && snapshots[open] && (
        <ImageViewer
          title={`Ảnh chụp của ${asin}`}
          items={snapshots.map((snap) => ({
            src: snapshotUrl(snap.id),
            alt: `${SNAPSHOT_LABEL[snap.kind]} của ${asin}`,
            caption: `${asin} · ${snap.kind === "page" ? "Trang sản phẩm" : "Ô kết quả search"} · chụp ${new Date(snap.capturedAt).toLocaleString("vi-VN")}`,
          }))}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** Xem ảnh cỡ lớn (Esc đóng, ← → chuyển ảnh). */
export function ImageViewer({
  title,
  items,
  index,
  onIndex,
  onClose,
}: {
  title: string;
  /** download = tên file → hiện nút "Tải về" (ảnh cùng tên miền với app). */
  items: Array<{ src: string; alt: string; caption: string; download?: string }>;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const count = items.length;
  useEffect(() => {
    // Bắt phím trước mọi thứ khác (capture) và chặn lại: mở từ popup Chi tiết ASIN thì Esc chỉ đóng ảnh (không đóng
    // popup), ← → chỉ đổi ảnh (không lướt sang ASIN khác)
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" && e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onIndex((index + 1) % count);
      else onIndex((index - 1 + count) % count);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, count, onIndex, onClose]);

  // Đang mở <dialog> (popup Chi tiết ASIN) thì gắn vào trong nó: <dialog> nằm lớp trên cùng của trình duyệt,
  // gắn vào body sẽ bị che phía sau
  const openDialogs = document.querySelectorAll("dialog[open]");
  const container = openDialogs.length ? openDialogs[openDialogs.length - 1] : document.body;
  const item = items[index];
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center gap-3 bg-slate-950/85 p-4"
    >
      <div className="flex w-full max-w-[92vw] items-center justify-between gap-3 text-xs font-semibold text-slate-200" onClick={(e) => e.stopPropagation()}>
        <span>{item.caption}</span>
        <span className="flex shrink-0 items-center gap-3">
          {item.download && (
            <a
              href={item.src}
              download={item.download}
              className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 font-semibold text-slate-900 hover:bg-slate-100"
            >
              <DownloadSimpleIcon size={14} /> Tải về
            </a>
          )}
          <a href={item.src} target="_blank" rel="noreferrer" className="underline hover:text-white">
            Mở tab mới
          </a>
          <button type="button" onClick={onClose} aria-label="Đóng" className="grid h-8 w-8 place-items-center rounded-full bg-white/10 hover:bg-white/20">
            <XIcon size={16} />
          </button>
        </span>
      </div>
      <div className="relative flex min-h-0 items-center" onClick={(e) => e.stopPropagation()}>
        {count > 1 && (
          <button
            type="button"
            onClick={() => onIndex((index - 1 + count) % count)}
            aria-label="Ảnh trước"
            className="absolute -left-2 grid h-10 w-10 -translate-x-full place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <CaretLeftIcon size={20} />
          </button>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh riêng tư qua API có đăng nhập */}
        <img src={item.src} alt={item.alt} className="max-h-[85vh] max-w-[86vw] rounded-lg bg-white object-contain shadow-2xl" />
        {count > 1 && (
          <button
            type="button"
            onClick={() => onIndex((index + 1) % count)}
            aria-label="Ảnh sau"
            className="absolute -right-2 grid h-10 w-10 translate-x-full place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <CaretRightIcon size={20} />
          </button>
        )}
      </div>
    </div>,
    container,
  );
}
