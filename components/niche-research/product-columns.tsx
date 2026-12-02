"use client";

// Các cột của bảng sản phẩm "Nghiên cứu ngách" + nút chọn cột hiển thị (nhớ theo trình duyệt từng người).
// Cột "Sản phẩm" (ảnh + ASIN + tiêu đề) luôn hiện nên không nằm trong danh sách này.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CaretLeftIcon, CaretRightIcon, ImageSquareIcon, XIcon } from "@phosphor-icons/react";
import type { AsinNoteImage } from "@/lib/niche-research/note-images-store";
import type { AsinSnapshot } from "@/lib/niche-research/snapshot-store";
import {
  normalizeFulfillment,
  pickAdKeywords,
  pickTopKeywords,
  sellerStoreUrl,
  type NicheResearchRow,
} from "@/lib/niche-research/types";

export const MATERIAL_LABELS: Record<string, string> = {
  acrylic: "Acrylic",
  resin: "Resin",
  wooden: "Gỗ",
  ceramic: "Ceramic",
  porcelain: "Sứ",
  glass: "Thuỷ tinh",
  metal: "Kim loại",
  fabric: "Vải",
  other: "Khác",
  unknown: "Chưa rõ",
};
const DESIGN_LABELS: Record<string, string> = { quote: "Quote", text: "Text", art: "Art", none: "Không design", unknown: "" };
const FORM_LABELS: Record<string, string> = { flat_2d: "2D phẳng", layered_2d: "2D nhiều lớp", "3d": "3D", unknown: "" };
/** Mã badge SellerSprite trả về. */
const BADGE_LABELS: Record<string, string> = {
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

function modelBadge(label: string) {
  if (label === "POD-FBM") return "bg-violet-50 text-violet-800 ring-violet-200";
  if (label.startsWith("POD")) return "bg-indigo-50 text-indigo-800 ring-indigo-200";
  if (label.startsWith("Hãng")) return "bg-slate-100 text-slate-600 ring-slate-200";
  return "bg-white text-slate-500 ring-slate-200";
}

const LISTING_MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", {
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});

function listingMonth(availableDays: number | null | undefined, scannedAt: string) {
  if (availableDays == null || !Number.isFinite(availableDays) || availableDays < 0) return "–";
  const listedAt = new Date(Date.parse(scannedAt) - availableDays * 86_400_000);
  return Number.isNaN(listedAt.getTime()) ? "–" : LISTING_MONTH_FORMAT.format(listedAt);
}

// Thứ tự theo sheet nghiên cứu của team: Ngày · STT · ASIN/Link/Ảnh · Phôi · Sales · Ngách · Top Ranking Kw ·
// Link store · Đối thủ cùng ngách khác · Note — rồi tới các cột thêm.
export const PRODUCT_COLUMNS = [
  { id: "date", label: "Ngày làm dữ liệu", group: "Chung", lead: true },
  // Ảnh minh chứng đứng ngay sau cột Sản phẩm (bảng rộng — để cuối thì bị khuất bên phải)
  { id: "shots", label: "Ảnh chụp", group: "Chung" },
  { id: "material", label: "Phôi (loại · chất liệu)", group: "Phân loại" },
  { id: "sales", label: "Sales hiện tại", group: "Bán hàng", right: true },
  { id: "niche", label: "Ngách", group: "Phân loại" },
  { id: "topKw", label: "Top Ranking Kw", group: "Keyword" },
  { id: "seller", label: "Link store", group: "Seller" },
  { id: "competitors", label: "Đối thủ cùng ngách khác", group: "Phân loại" },
  { id: "note", label: "Note", group: "Chung" },
  { id: "brand", label: "Brand", group: "Chung" },
  { id: "nicheGroup", label: "Nhóm ngách", group: "Phân loại" },
  { id: "design", label: "Design", group: "Phân loại" },
  { id: "model", label: "Mô hình", group: "Phân loại" },
  { id: "revenue", label: "Doanh thu/tháng", group: "Bán hàng", right: true },
  { id: "growth", label: "Tăng trưởng sales", group: "Bán hàng", right: true },
  { id: "price", label: "Giá", group: "Bán hàng", right: true },
  { id: "bsr", label: "BSR", group: "Bán hàng", right: true },
  { id: "rating", label: "Rating", group: "Bán hàng", right: true },
  { id: "reviewsDelta", label: "Review mới/tháng", group: "Bán hàng", right: true },
  { id: "listing", label: "Tháng listing", group: "Listing", right: true },
  { id: "age", label: "Số ngày lên kệ", group: "Listing", right: true },
  { id: "variations", label: "Biến thể", group: "Listing", right: true },
  { id: "badges", label: "Badge", group: "Listing" },
  { id: "sellerCountry", label: "Nước seller", group: "Seller" },
  { id: "fulfillment", label: "FBA/FBM", group: "Seller" },
  { id: "seenAt", label: "Vị trí trên search", group: "Search" },
  { id: "sponsored", label: "Quảng cáo", group: "Search" },
  { id: "adKw", label: "Keyword chạy QC (SP)", group: "Keyword" },
  { id: "kwCount", label: "Số keyword", group: "Keyword", right: true },
] as const satisfies ReadonlyArray<{ id: string; label: string; group: string; right?: boolean; lead?: boolean }>;

export type ProductColumnId = (typeof PRODUCT_COLUMNS)[number]["id"];

const ALL_IDS = PRODUCT_COLUMNS.map((c) => c.id) as ProductColumnId[];
/** Mặc định: đúng các cột của sheet nghiên cứu team đang làm tay. */
const SHEET_IDS: ProductColumnId[] = ["date", "material", "sales", "niche", "topKw", "seller", "competitors", "note", "shots"];

// --- Lưu lựa chọn cột trong localStorage (tiện riêng từng người; lỗi/không có thì dùng mặc định) ---
// v2: đổi mặc định sang bộ cột theo sheet team (bỏ lựa chọn cũ của bản "hiện tất cả")
// v3: thêm cột "Ảnh chụp" — ai đã chọn cột ở v2 thì giữ lựa chọn cũ + bật thêm cột này
const STORAGE_KEY = "niche-research:product-columns:v3";
const PREVIOUS_KEY = "niche-research:product-columns:v2";
const CHANGE_EVENT = "niche-research-columns-change";

function readStored(): string {
  try {
    const current = window.localStorage.getItem(STORAGE_KEY);
    if (current != null) return current;
    const previous = window.localStorage.getItem(PREVIOUS_KEY);
    if (!previous) return "";
    const ids = JSON.parse(previous) as string[];
    return JSON.stringify(Array.isArray(ids) ? [...ids, "shots"] : SHEET_IDS);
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
        Cột <span className="ml-1 tabular-nums text-slate-500">{visible.length + 2}/{ALL_IDS.length + 2}</span>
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
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-[40px] rounded-lg bg-indigo-700 px-4 font-bold text-white hover:bg-indigo-800">
            Xong
          </button>
        </div>
        <div className="p-4">
          <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-[14px] font-semibold">
            <button type="button" onClick={() => onChange(ALL_IDS)} className="min-h-[36px] rounded-md bg-indigo-50 px-2 text-indigo-800 hover:bg-indigo-100">
              Hiện tất cả
            </button>
            <button type="button" onClick={() => onChange(SHEET_IDS)} className="min-h-[36px] rounded-md bg-indigo-50 px-2 text-indigo-800 hover:bg-indigo-100">
              Như sheet team (mặc định)
            </button>
            <button type="button" onClick={() => onChange([])} className="min-h-[36px] rounded-md px-2 text-slate-700 hover:bg-slate-100">
              Bỏ chọn hết
            </button>
            <span className="w-full text-slate-600">STT và ASIN (ảnh, link) luôn hiện</span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {groups.map((group) => (
              <fieldset key={group}>
                <legend className="mb-1 text-[14px] font-bold text-slate-900">{group}</legend>
                {PRODUCT_COLUMNS.filter((c) => c.group === group).map((c) => (
                  <label key={c.id} className="flex min-h-[34px] cursor-pointer items-center gap-2 text-[14px] text-slate-700">
                    <input
                      type="checkbox"
                      className="size-[15px] accent-indigo-600"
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

const sub = (text: ReactNode) => <div className="text-[14px]/[20px] text-slate-600">{text}</div>;

/** Nội dung một ô (không gồm thẻ td). */
export function renderProductCell(
  id: ProductColumnId,
  row: NicheResearchRow,
  ctx: {
    compact?: boolean;
    model: string;
    scannedAt: string;
    productType?: string;
    onNiche?: (niche: string) => void;
    /** ASIN khác cùng ngách trong lượt, sales cao nhất trước. */
    competitors?: Array<{ asin: string; sales: number | null }>;
    onOpenAsin?: (asin: string) => void;
    note?: string;
    onSaveNote?: (asin: string, note: string) => Promise<void>;
    /** Ảnh chụp đính kèm note (minh chứng bán tốt). */
    noteImages?: AsinNoteImage[];
    /** Ảnh máy quét tự chụp (trang sản phẩm / ô kết quả search). */
    snapshots?: AsinSnapshot[];
    onNoteImagesChange?: (asin: string, images: AsinNoteImage[]) => void;
    /** Mở bảng keyword đầy đủ của ASIN (kiểu Cerebro). */
    onShowKeywords?: (row: NicheResearchRow) => void;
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
              className="text-left font-semibold text-slate-800 hover:text-indigo-700"
            >
              {c.niche}
            </button>
          ) : c?.niche || "–"}
          {c?.personalized && sub("personalized")}
        </>
      );
    case "nicheGroup":
      return c?.nicheGroup || "–";
    case "material":
      return (
        <div className={ctx.compact ? "whitespace-nowrap" : undefined}>
          {(c?.productType || ctx.productType) && (
            <span className="font-semibold text-slate-800">{c?.productType || ctx.productType} · </span>
          )}
          {MATERIAL_LABELS[c?.material ?? "unknown"]}
          {c?.form && FORM_LABELS[c.form] && (ctx.compact
            ? <span className="text-slate-500"> · {FORM_LABELS[c.form]}</span>
            : sub(FORM_LABELS[c.form]))}
        </div>
      );
    case "design":
      return DESIGN_LABELS[c?.designType ?? "unknown"] || "–";
    case "model":
      return (
        <span className={`whitespace-nowrap rounded-md px-1.5 py-0.5 text-[14px]/[20px] font-bold ring-1 ${modelBadge(ctx.model)}`}>
          {ctx.model}
        </span>
      );
    case "sales":
      return (
        <span className={`font-bold text-slate-900 ${ctx.compact ? "inline-flex min-w-max items-baseline gap-x-1.5 whitespace-nowrap" : ""}`} title="SellerSprite · Helium 10 · lượt mua hiển thị trên Amazon">
          {fmt(m?.monthlySales)}
          {row.h10?.monthlySales != null && (
            <span className="block whitespace-nowrap text-[13px] font-semibold text-sky-700">H10: {fmt(row.h10.monthlySales)}</span>
          )}
          {row.hit.boughtText && (
            <span className="block whitespace-nowrap text-[13px] font-medium text-slate-600">{row.hit.boughtText.replace(/ in past month/i, "")}</span>
          )}
        </span>
      );
    case "revenue":
      return m?.monthlyRevenue != null ? `$${fmt(Math.round(m.monthlyRevenue))}` : "–";
    case "growth":
      return m?.salesGrowth != null ? `${m.salesGrowth > 0 ? "+" : ""}${fmt(Math.round(m.salesGrowth))}%` : "–";
    case "price":
      return m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–";
    case "bsr":
      return (
        <>
          {m?.bsr != null ? `#${fmt(m.bsr)}` : "–"}
          {m?.bsrCategory && <div className="whitespace-nowrap text-slate-600">{m.bsrCategory}</div>}
        </>
      );
    case "rating":
      return (
        <>
          {m?.rating != null ? `${m.rating.toFixed(1)}★` : "–"}
          {sub(`${fmt(m?.reviews)} review`)}
        </>
      );
    case "reviewsDelta":
      return m?.reviewsDelta != null ? `+${fmt(m.reviewsDelta)}` : "–";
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
      return store ? (
        <a
          href={store}
          target="_blank"
          rel="noreferrer"
          className="block max-w-[150px] truncate font-semibold text-slate-700 hover:text-indigo-700"
        >
          {m?.sellerName || "Store"}
        </a>
      ) : (
        m?.sellerName || "–"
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
      const topKw = pickTopKeywords(row.keywords, 3);
      const showAll = row.keywords.length > 0 && ctx.onShowKeywords && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`Xem ${row.keywords.length} keyword của ${row.hit.asin}`}
          onClick={() => ctx.onShowKeywords!(row)}
          className={`whitespace-nowrap text-[13px] font-semibold text-indigo-700 hover:underline ${ctx.compact ? "" : "mt-1"}`}
        >
          {fmt(row.keywords.length)} keyword
        </button>
      );
      return topKw.length ? (
        <div className="min-w-52">
          <ul className={ctx.compact ? "grid min-w-64 grid-cols-2 gap-x-2" : "space-y-1"}>
            {topKw.map((k) => (
              <li key={k.keyword} className={ctx.compact ? "flex min-w-0 items-baseline gap-1" : "max-w-64 break-words"}>
                <span className={ctx.compact ? "truncate" : undefined} title={ctx.compact ? k.keyword : undefined}>{k.keyword}</span>{" "}
                <span className="font-bold text-slate-900">#{k.organicRank}</span>
                {k.adRank != null && <span className="whitespace-nowrap font-semibold text-amber-700">{ctx.compact ? "" : " · "}QC #{k.adRank}</span>}
              </li>
            ))}
            {ctx.compact && showAll && <li>{showAll}</li>}
          </ul>
          {!ctx.compact && showAll}
        </div>
      ) : (
        showAll || <span className="text-slate-500">–</span>
      );
    }
    case "adKw": {
      const ads = pickAdKeywords(row.keywords, 3);
      if (!row.keywords.length) return "–";
      // Lượt chạy trước khi lấy SP rank không có trường adRank
      if (!row.keywords.some((k) => "adRank" in k)) return <span className="text-slate-500">chưa lấy (lượt cũ)</span>;
      return ads.length ? (
        <ul className="min-w-60 space-y-0.5">
          {ads.map((k) => (
            <li key={k.keyword} className="max-w-72 break-words" title={k.adRankAt ? `SellerSprite ghi nhận ${k.adRankAt.slice(0, 10)}` : undefined}>
              {k.keyword} <span className="font-bold text-amber-700">QC #{k.adRank}</span>
              {k.adRankPage != null && <span className="text-slate-500"> trang {k.adRankPage}</span>}
              {k.organicRank != null && <span className="text-slate-500"> · tự nhiên #{k.organicRank}</span>}
              {k.searchVolume != null && <span className="text-slate-400"> · {fmt(k.searchVolume)}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-slate-500">không thấy chạy QC</span>
      );
    }
    case "competitors":
      if (!ctx.competitors) return "–";
      return ctx.competitors.length ? (
        <ul className={ctx.compact ? "grid min-w-[300px] grid-cols-[repeat(2,max-content)] gap-x-3 gap-y-0.5 text-[12px]" : "min-w-40 space-y-0.5"}>
          {ctx.competitors.map((other) => (
            <li key={other.asin} className="whitespace-nowrap">
              {ctx.onOpenAsin ? (
                <button type="button" aria-haspopup="dialog" onClick={() => ctx.onOpenAsin!(other.asin)} className="font-semibold text-indigo-700 hover:underline">
                  {other.asin}
                </button>
              ) : (
                <a href={`https://www.amazon.com/dp/${other.asin}`} target="_blank" rel="noreferrer" className="font-semibold text-indigo-700 hover:underline">
                  {other.asin}
                </a>
              )}
              <span className="text-slate-500"> · {fmt(other.sales)}/th</span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-slate-500" title="Chỉ có ASIN này trong ngách">{ctx.compact ? "–" : "chỉ mình ASIN này"}</span>
      );
    case "note":
      return ctx.onSaveNote ? (
        <NoteCell
          key={`${row.hit.asin}:${ctx.note ?? ""}`}
          compact={ctx.compact}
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
  compact = false,
  asin,
  initial,
  onSave,
  images,
  onImagesChange,
}: {
  compact?: boolean;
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
      className={`rounded-lg ${compact ? "grid min-w-36 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1.5" : "min-w-56"} ${dragging ? "outline-2 outline-dashed outline-indigo-400" : ""}`}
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
        rows={compact ? 1 : 2}
        maxLength={2000}
        aria-label={`Note cho ${asin}`}
        placeholder={compact ? "Ghi chú…" : "Ghi chú… (dán ảnh Ctrl+V)"}
        className={`w-full resize-y rounded-lg border border-slate-200 bg-white px-2 py-1 text-[13px]/[18px] text-slate-800 focus-visible:outline-2 focus-visible:outline-indigo-500 ${compact ? "min-w-0 focus:min-h-12" : ""}`}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {!compact && images.length > 0 && <NoteImageStrip asin={asin} images={images} onRemove={onImagesChange ? removeImage : undefined} />}
        {onImagesChange && images.length < 6 && (
          <>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={upload.busy}
              title="Thêm ảnh chụp (hoặc dán Ctrl+V / kéo thả vào ô note)"
              aria-label={`Thêm ảnh cho ${asin}`}
              className={`flex items-center gap-1 rounded-md border border-dashed border-slate-300 text-[12px] font-semibold text-slate-500 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 ${compact ? "size-7 justify-center" : "h-10 px-2"}`}
            >
              <ImageSquareIcon size={15} /> <span className={compact ? "sr-only" : undefined}>{upload.busy ? "Đang tải…" : "Ảnh"}</span>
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
      {compact && images.length > 0 && (
        <div className="col-span-full mt-1 flex flex-wrap items-center gap-1.5">
          <NoteImageStrip asin={asin} images={images} onRemove={onImagesChange ? removeImage : undefined} />
        </div>
      )}
      {(state !== "idle" || upload.error) && (
        <div className={`col-span-full text-[12px] ${state === "error" || upload.error ? "text-rose-600" : "text-slate-400"}`}>
          {upload.error ?? (state === "saving" ? "Đang lưu…" : state === "saved" ? "Đã lưu" : "Lỗi, chưa lưu được")}
        </div>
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
            className="block h-10 w-14 overflow-hidden rounded-md border border-slate-200 bg-slate-50 hover:border-indigo-400"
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
function SnapshotStrip({ asin, snapshots }: { asin: string; snapshots: AsinSnapshot[] }) {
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
            className={`block overflow-hidden rounded-md border border-slate-200 bg-white group-hover/shot:border-indigo-400 ${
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
          <span className="whitespace-nowrap text-[11px] text-slate-500">{SNAPSHOT_LABEL[snap.kind]}</span>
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
function ImageViewer({
  title,
  items,
  index,
  onIndex,
  onClose,
}: {
  title: string;
  items: Array<{ src: string; alt: string; caption: string }>;
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const count = items.length;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onIndex((index + 1) % count);
      else if (e.key === "ArrowLeft") onIndex((index - 1 + count) % count);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, count, onIndex, onClose]);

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
    document.body,
  );
}
