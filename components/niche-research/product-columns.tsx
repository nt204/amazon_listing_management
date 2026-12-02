"use client";

// Các cột của bảng sản phẩm "Nghiên cứu ngách" + nút chọn cột hiển thị (nhớ theo trình duyệt từng người).
// Cột "Sản phẩm" (ảnh + ASIN + tiêu đề) luôn hiện nên không nằm trong danh sách này.
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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

const fmt = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-US"));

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
const SHEET_IDS: ProductColumnId[] = ["date", "material", "sales", "niche", "topKw", "seller", "competitors", "note"];

// --- Lưu lựa chọn cột trong localStorage (tiện riêng từng người; lỗi/không có thì dùng mặc định) ---
// v2: đổi mặc định sang bộ cột theo sheet team (bỏ lựa chọn cũ của bản "hiện tất cả")
const STORAGE_KEY = "niche-research:product-columns:v2";
const CHANGE_EVENT = "niche-research-columns-change";

function readStored(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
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
    model: string;
    scannedAt: string;
    productType?: string;
    onNiche?: (niche: string) => void;
    /** ASIN khác cùng ngách trong lượt, sales cao nhất trước. */
    competitors?: Array<{ asin: string; sales: number | null }>;
    onOpenAsin?: (asin: string) => void;
    note?: string;
    onSaveNote?: (asin: string, note: string) => Promise<void>;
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
        <>
          {(c?.productType || ctx.productType) && (
            <span className="font-semibold text-slate-800">{c?.productType || ctx.productType} · </span>
          )}
          {MATERIAL_LABELS[c?.material ?? "unknown"]}
          {c?.form && FORM_LABELS[c.form] && sub(FORM_LABELS[c.form])}
        </>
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
        <span className="font-bold text-slate-900" title="Số đậm = SellerSprite · H10 = Helium 10 · dòng cuối = badge Amazon">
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
          className="mt-1 text-[13px] font-semibold text-indigo-700 hover:underline"
        >
          {fmt(row.keywords.length)} keyword
        </button>
      );
      return topKw.length ? (
        <div className="min-w-52">
          <ul className="space-y-1">
            {topKw.map((k) => (
              <li key={k.keyword} className="max-w-64 break-words">
                {k.keyword} <span className="font-bold text-slate-900">#{k.organicRank}</span>
                {k.adRank != null && <span className="whitespace-nowrap font-semibold text-amber-700"> · QC #{k.adRank}</span>}
              </li>
            ))}
          </ul>
          {showAll}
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
        <ul className="min-w-40 space-y-0.5">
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
        <span className="text-slate-500">chỉ mình ASIN này</span>
      );
    case "note":
      return ctx.onSaveNote ? (
        <NoteCell key={`${row.hit.asin}:${ctx.note ?? ""}`} asin={row.hit.asin} initial={ctx.note ?? ""} onSave={ctx.onSaveNote} />
      ) : (
        ctx.note || "–"
      );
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

/** Ô ghi chú sửa tại chỗ: lưu khi rời ô (blur). Note dùng chung cả team, theo ASIN. */
function NoteCell({ asin, initial, onSave }: { asin: string; initial: string; onSave: (asin: string, note: string) => Promise<void> }) {
  const [value, setValue] = useState(initial);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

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

  return (
    <div className="min-w-52">
      <textarea
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setState("idle");
        }}
        onBlur={save}
        rows={2}
        maxLength={2000}
        aria-label={`Note cho ${asin}`}
        placeholder="Ghi chú…"
        className="w-full resize-y rounded-lg border border-slate-200 bg-white px-2 py-1 text-[13px]/[18px] text-slate-800 focus-visible:outline-2 focus-visible:outline-indigo-500"
      />
      {state !== "idle" && (
        <div className={`text-[12px] ${state === "error" ? "text-rose-600" : "text-slate-400"}`}>
          {state === "saving" ? "Đang lưu…" : state === "saved" ? "Đã lưu" : "Lỗi, chưa lưu được"}
        </div>
      )}
    </div>
  );
}
