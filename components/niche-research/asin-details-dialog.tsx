"use client";

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  CaretLeftIcon,
  CameraIcon,
  CaretRightIcon,
  CopyIcon,
  DownloadSimpleIcon,
  HeartIcon,
  LinkIcon,
  QuestionIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useFavoriteAsins } from "@/lib/niche-research/use-favorite-asins";
import type { AsinRecord } from "@/lib/niche-research/asin-refresh";
import type { AsinSnapshot } from "@/lib/niche-research/snapshot-store";
import { normalizeFulfillment, sellerStoreUrl, type NicheResearchRow } from "@/lib/niche-research/types";
import { AsinHistoryChart, type XrayDaily } from "./asin-history-chart";
import { rowListingDays } from "@/lib/niche-research/asin-age";
import { parentSales, shownGrowth, shownRevenue } from "@/lib/niche-research/sales-basis";
import { BADGE_LABELS, decodeEntities, DESIGN_LABELS, FORM_LABELS, ImageViewer, GROUP_HELP, listingMonth, MATERIAL_LABELS, salesDisplay } from "./product-columns";

// Bố cục (08/12/2026, học theo màn "Chi tiết thiết kế" của tool nghiên cứu design, rút gọn cho vừa một màn):
// ảnh lớn + nút lấy ảnh bên trái · bên phải: tên + mã, dải 6 số chính, thông tin phụ 2 cột (gộp các ý cùng nhóm).
// Bên dưới: biểu đồ lịch sử và keyword.

/** Ảnh Amazon cỡ gốc: bỏ hậu tố cỡ ("._AC_UL320_.") trong URL. */
function fullSizeImage(url: string): string {
  return url.replace(/\._[^/]*?_\.(jpg|jpeg|png|webp)$/i, ".$1");
}

async function imageBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`Lỗi tải ảnh ${res.status}`);
  return res.blob();
}

/** Clipboard chỉ nhận ảnh PNG → vẽ lại lên canvas. */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Không đổi được ảnh"))), "image/png"));
}
/** Mốc "mới lên kệ" — cùng ngưỡng với chỉ số Mới nổi của ngách. */
const NEW_LISTING_DAYS = 120;
/** Màu badge theo nhãn Amazon (Amazon's Choice nền đen, Best Seller cam), còn lại xám. */
const BADGE_STYLE: Record<string, string> = {
  AC: "bg-slate-900 text-white",
  BS: "bg-orange-500 text-white",
  NR: "bg-emerald-50 text-emerald-700",
};
const num = new Intl.NumberFormat("en-US");
const fmt = (n: number | null | undefined) => (n == null || n < 0 ? "–" : num.format(Math.round(n)));
type KwSortKey = "keyword" | "organicRank" | "adRank" | "searchVolume" | "cpc";
// Rank: nhỏ là tốt nên bấm lần đầu xếp tăng dần; số lượng/giá: lớn trước
const KW_DEFAULT_ASC: Record<KwSortKey, boolean> = { keyword: true, organicRank: true, adRank: true, searchVolume: false, cpc: false };
const when = (iso: string) =>
  new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

/** Thay đổi so với bản ghi trước: "▲ 18%" (xanh = tốt). lowerIsBetter cho BSR. */
function Delta({ now, before, lowerIsBetter = false, absolute = false }: { now?: number | null; before?: number | null; lowerIsBetter?: boolean; absolute?: boolean }) {
  if (now == null || before == null || now === before) return null;
  const up = now > before;
  const good = lowerIsBetter ? !up : up;
  const text = absolute || before === 0 ? `${up ? "+" : ""}${Math.round((now - before) * 10) / 10}` : `${Math.abs(Math.round(((now - before) / before) * 100))}%`;
  return (
    <span className={`text-[12px]/[16px] font-semibold tabular-nums ${good ? "text-emerald-700" : "text-rose-600"}`}>
      {up ? "▲" : "▼"} {text}
    </span>
  );
}

export function AsinDetailsDialog({
  dialogRef,
  row: currentRow,
  runId,
  scannedAt,
  onClose,
  onImage,
  onRowUpdated,
  position,
  total,
  onPrev,
  onNext,
  snapshots,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  row: NicheResearchRow | null;
  /** Lượt đang xem — crawl lại ghi đè dòng của ASIN trong lượt này. */
  runId?: string;
  scannedAt: string;
  onClose: () => void;
  onImage: (row: NicheResearchRow) => void;
  onRowUpdated?: (row: NicheResearchRow) => void;
  /** Vị trí ASIN trong danh sách đang lọc (1-based) + tổng — để lướt ‹ › không phải đóng popup. */
  position?: number;
  total?: number;
  onPrev?: () => void;
  onNext?: () => void;
  /** Ảnh máy quét tự chụp ô kết quả search của ASIN trên Amazon (minh chứng design, "X+ bought", giá, review). */
  snapshots?: AsinSnapshot[];
}) {
  const asin = currentRow?.hit.asin;
  // Lịch sử bản ghi của ASIN (bản quét các lượt + các lần crawl lại): chỉ dùng để vẽ biểu đồ và tính mức tăng giảm
  const [history, setHistory] = useState<{ asin: string; records: AsinRecord[]; xrayDaily: XrayDaily | null } | null>(null);
  // Các trạng thái gắn với ASIN: mở ASIN khác thì tự về mặc định (không cần reset trong effect)
  const [refreshState, setRefresh] = useState<{ asin: string; state: "running" | "done" | "error"; message?: string } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [flash, setFlash] = useState<{ asin: string; text: string; error?: boolean } | null>(null);
  const notice = flash && flash.asin === asin ? flash : null;
  const { favSet, busyAsin, toggleFavorite } = useFavoriteAsins();
  const isFav = !!asin && favSet.has(asin);
  const records = history && history.asin === asin ? history.records : [];
  const refresh = refreshState && refreshState.asin === asin ? refreshState : null;

  useEffect(() => {
    if (!asin) return;
    let cancelled = false;
    fetch(`/api/niche-research/asin?asin=${asin}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { records: [] }))
      .then((body: { records?: AsinRecord[]; xrayDaily?: XrayDaily | null }) => !cancelled && setHistory({ asin, records: body.records ?? [], xrayDaily: body.xrayDaily ?? null }))
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [asin]);

  // Phím ← → lướt ASIN trước / sau, Escape đóng hộp thoại (bỏ qua khi đang gõ trong ô nhập)
  useEffect(() => {
    if (!asin) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && onPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === "ArrowRight" && onNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asin, onClose, onPrev, onNext]);

  // Bản ghi ứng với dòng hiện tại trong lượt: bản crawl lại mới nhất, hoặc bản quét của lượt
  const currentIndex = currentRow
    ? records.findIndex((r) =>
      currentRow.refreshedAt
        ? r.kind === "refresh" && r.capturedAt === new Date(currentRow.refreshedAt).toISOString()
        : r.id === `run:${runId}`,
    )
    : -1;
  // Luôn hiện số của lần quét / crawl lại MỚI NHẤT (mọi ngách chứa ASIN — 11/12/2026): mở từ lượt cũ thì lấy số liệu
  // bản mới nhất, giữ phân loại / keyword / ghi chú của dòng đang xem
  const latest = records[0];
  const newer = currentRow && latest && currentIndex !== 0 && Date.parse(latest.capturedAt) > Date.parse(currentRow.refreshedAt ?? scannedAt);
  const row: NicheResearchRow | null =
    currentRow && newer ? { ...currentRow, metrics: latest.row.metrics ?? currentRow.metrics, h10: latest.row.h10 ?? currentRow.h10 } : currentRow;
  const shownAt = newer ? latest.capturedAt : (currentRow?.refreshedAt ?? scannedAt);
  const shownKind = newer ? (latest.kind === "refresh" ? "Crawl lại" : "Quét") : currentRow?.refreshedAt ? "Crawl lại" : "Quét";
  const baseIndex = newer ? 0 : currentIndex;
  const previous = baseIndex >= 0 ? records[baseIndex + 1]?.row.metrics : undefined;
  const refreshing = refresh?.state === "running";

  async function crawlAgain() {
    if (!asin || !runId || refreshing) return;
    setRefresh({ asin, state: "running" });
    try {
      const res = await fetch("/api/niche-research/asin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId, asin }),
      });
      const body = (await res.json().catch(() => ({}))) as { row?: NicheResearchRow; warnings?: string[]; records?: AsinRecord[]; xrayDaily?: XrayDaily | null; error?: string };
      if (!res.ok || !body.row) throw new Error(body.error || `Lỗi ${res.status}`);
      setHistory({ asin, records: body.records ?? [], xrayDaily: body.xrayDaily ?? null });
      onRowUpdated?.(body.row);
      setRefresh({ asin, state: "done", message: body.warnings?.length ? body.warnings.join(" ") : undefined });
    } catch (error) {
      setRefresh({ asin, state: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

  const m = row?.metrics;
  // Thiếu ngày SellerSprite → ước tính từ mã ASIN (≈)
  const age = row ? rowListingDays(row, shownAt) : { days: null, estimated: false };
  const salesView = row ? salesDisplay(row) : null;
  const groupSales = row ? parentSales(row) : null;
  const revenue = row ? shownRevenue(row) : null;
  const growthView = row ? shownGrowth(row) : null;
  const growth = growthView?.value ?? null;
  const title = row ? decodeEntities(m?.title || row.hit.title || row.hit.asin) : "";
  const rawImage = m?.image || row?.hit.image || "";
  const image = rawImage ? fullSizeImage(rawImage) : "";
  const amazonUrl = asin ? `https://www.amazon.com/dp/${asin}` : "";
  // Ảnh máy quét chụp ô kết quả search của ASIN trên Amazon: nút cạnh link Amazon, bấm để phóng to / tải về
  const shot = snapshots?.[0] ?? null;
  const [shotOpen, setShotOpen] = useState<string | null>(null);

  function say(text: string, error = false) {
    if (asin) setFlash({ asin, text, error });
  }
  async function copyText(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      say(done);
    } catch {
      say("Trình duyệt chặn sao chép.", true);
    }
  }
  async function downloadImage() {
    if (!image || !asin) return;
    try {
      const blob = await imageBlob(image);
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `${asin}.${(blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg")}`;
      a.click();
      URL.revokeObjectURL(href);
      say("Đã tải ảnh.");
    } catch {
      // Amazon chặn tải thẳng → mở ảnh tab mới để lưu tay
      window.open(image, "_blank", "noopener");
      say("Không tải thẳng được — đã mở ảnh ở tab mới, bấm chuột phải để lưu.", true);
    }
  }
  async function copyImage() {
    if (!image) return;
    try {
      const png = await toPng(await imageBlob(image));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      say("Đã sao chép ảnh — dán thẳng vào chat / Canva.");
    } catch {
      await copyText(image, "Không sao chép được ảnh — đã sao chép link ảnh.");
    }
  }
  const [kwSort, setKwSort] = useState<{ key: KwSortKey; asc: boolean }>({ key: "organicRank", asc: true });
  const keywords = [...(row?.keywords ?? [])].sort((a, b) => {
    if (kwSort.key === "keyword") return (kwSort.asc ? 1 : -1) * a.keyword.localeCompare(b.keyword);
    const va = a[kwSort.key];
    const vb = b[kwSort.key];
    // Ô trống luôn xuống cuối
    if (va == null && vb == null) return (b.searchVolume ?? 0) - (a.searchVolume ?? 0);
    if (va == null) return 1;
    if (vb == null) return -1;
    return kwSort.asc ? va - vb : vb - va;
  });
  const sortHeader = (key: KwSortKey, label: string, className: string) => {
    const active = kwSort.key === key;
    return (
      <th scope="col" aria-sort={active ? (kwSort.asc ? "ascending" : "descending") : undefined} className={`${className} font-medium`}>
        <button
          type="button"
          onClick={() => setKwSort((prev) => (prev.key === key ? { key, asc: !prev.asc } : { key, asc: KW_DEFAULT_ASC[key] }))}
          className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors duration-150 hover:bg-white/15"
        >
          {label}
          <span aria-hidden="true" className={`text-[10px] ${active ? "" : "opacity-40"}`}>{active ? (kwSort.asc ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    );
  };
  const hasAdRank = keywords.some((k) => "adRank" in k);

  const c = row?.classification;
  const brand = m?.brand || "";
  const store = m?.sellerName || "";
  const storeUrl = sellerStoreUrl(m?.sellerId ?? "");
  const info: Array<[string, ReactNode]> = row
    ? ([
      ["Phôi", [MATERIAL_LABELS[c?.material ?? "unknown"], c?.form ? FORM_LABELS[c.form] : ""].filter(Boolean).join(" · ")],
      ["Chủ đề", c?.niche ? <><b>{c.niche}</b>{c.nicheGroup ? <span className="text-slate-600"> · {c.nicheGroup}</span> : null}</> : ""],
      [
        "Design",
        DESIGN_LABELS[c?.designType ?? "unknown"] ? (
          <span className="inline-block rounded bg-violet-50 px-1.5 font-semibold text-violet-700">{DESIGN_LABELS[c?.designType ?? "unknown"]}</span>
        ) : "",
      ],
      [
        "Lên kệ",
        age.days != null ? (
          <>
            {age.estimated && <span title="Ước tính từ mã ASIN (SellerSprite không có ngày lên kệ)">≈ </span>}
            {listingMonth(age.days, shownAt)} · {fmt(age.days)} ngày
            {age.days <= NEW_LISTING_DAYS && (
              <span title={`Lên kệ chưa quá ${NEW_LISTING_DAYS} ngày`} className="ml-1.5 inline-block rounded bg-emerald-50 px-1.5 text-[12px] font-semibold text-emerald-700">
                Mới lên kệ
              </span>
            )}
          </>
        ) : "",
      ],
      [
        "Biến thể",
        (m?.variations ?? 0) > 1
          ? `${fmt(m?.variations)}${m?.parentAsin && m.parentAsin !== asin ? ` · cha ${m.parentAsin}` : ""}`
          : "",
      ],
      [
        "Seller",
        store || m?.fulfillment ? (
          <>
            {storeUrl && store ? (
              <a href={storeUrl} target="_blank" rel="noreferrer" className="font-semibold text-[#1D4ED8] hover:underline">{store}</a>
            ) : (
              <b>{store || "–"}</b>
            )}
            <span className="text-slate-600">
              {[normalizeFulfillment(m?.fulfillment ?? ""), m?.sellerCountry].filter(Boolean).map((x) => ` · ${x}`).join("")}
            </span>
          </>
        ) : "",
      ],
      [
        "Badge",
        m?.badges?.length ? (
          <span className="flex flex-wrap gap-1">
            {m.badges.map((b) => (
              <span key={b} className={`rounded px-1.5 text-[12px]/[20px] font-semibold ${BADGE_STYLE[b] ?? "bg-slate-100 text-slate-700"}`}>
                {BADGE_LABELS[b] ?? b}
              </span>
            ))}
          </span>
        ) : "",
      ],
      ["Search", [row.seenAt.join(", "), row.hit.sponsored ? "có chạy QC" : ""].filter(Boolean).join(" · ")],
      [
        "Review mới",
        m?.reviewsDelta != null ? (
          <>
            +{fmt(m.reviewsDelta)}/tháng
          </>
        ) : (
          ""
        ),
      ],
      ["Cập nhật", `${shownKind} lúc ${when(shownAt)}${newer && latest.seedKeyword ? ` · ngách "${latest.seedKeyword}"` : ""}`],
    ] as Array<[string, ReactNode]>).filter(([, v]) => v !== "" && v != null)
    : [];

  const groupNote = <span title={GROUP_HELP}>cả nhóm</span>;
  const kpis: Array<{ label: string; hint?: string; value: ReactNode; sub?: ReactNode; delta?: ReactNode; primary?: boolean }> = row && salesView
    ? [
        {
          label: "Sales ASIN",
          // Số riêng của ASIN (H10 Xray / 1 biến thể, chưa có thì theo nhãn bought)
          value: salesView.value,
          sub:
            salesView.floor || groupSales != null ? (
              <span>
                {salesView.floor ? salesView.unit : ""}
                {salesView.floor && groupSales != null ? " · " : ""}
                {groupSales != null && <span title={GROUP_HELP}>Cả nhóm: {fmt(groupSales)}</span>}
              </span>
            ) : undefined,
          primary: true,
        },
        {
          label: "Doanh thu",
          value: revenue?.value != null ? `$${fmt(revenue.value)}` : "–",
          sub: revenue?.group ? groupNote : undefined,
        },
        {
          label: "Growth MoM",
          hint: "Sales tháng này so với tháng trước",
          value:
            growth != null ? (
              <span className={growth >= 0 ? "text-emerald-700" : "text-rose-600"}>
                {growth > 0 ? "+" : ""}
                {fmt(growth)}%
              </span>
            ) : (
              "–"
            ),
          sub: growthView?.group ? groupNote : undefined,
        },
        { label: "Giá", value: m?.price != null ? `$${m.price.toFixed(2)}` : row.hit.priceText || "–", delta: <Delta now={m?.price} before={previous?.price} /> },
        {
          label: "BSR",
          value: m?.bsr != null ? `#${fmt(m.bsr)}` : "–",
          sub: m?.bsrCategory,
          delta: <Delta now={m?.bsr} before={previous?.bsr} lowerIsBetter />,
        },
        {
          label: "Rating",
          value:
            m?.rating != null ? (
              <span className="inline-flex items-center gap-1">
                {m.rating.toFixed(1)}
                <span aria-hidden="true" className="text-amber-400">★</span>
              </span>
            ) : (
              "–"
            ),
          sub: m?.reviews != null ? `${fmt(m.reviews)} review` : undefined,
          delta: <Delta now={m?.rating} before={previous?.rating} absolute />,
        },
      ]
    : [];

  if (!row) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="niche-asin-details-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4"
    >
      <div className="max-h-[92dvh] w-[min(96vw,1120px)] overflow-y-auto overscroll-contain rounded-xl bg-[#F1F5F9] text-[#0F172A] shadow-xl">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 bg-[#2563EB] px-4 text-white sm:px-5">
          <h2 id="niche-asin-details-title" className="text-[13px]/[18px] font-semibold uppercase tracking-wide">
            Chi tiết ASIN
          </h2>
          {total != null && total > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPrev}
                disabled={!onPrev}
                aria-label="ASIN trước (phím ←)"
                title="ASIN trước (phím ←)"
                className="flex size-8 items-center justify-center rounded-md hover:bg-white/15 disabled:opacity-40"
              >
                <CaretLeftIcon aria-hidden="true" size={16} weight="bold" />
              </button>
              <span className="min-w-[56px] text-center text-[13px] font-semibold tabular-nums">
                {position} / {total}
              </span>
              <button
                type="button"
                onClick={onNext}
                disabled={!onNext}
                aria-label="ASIN sau (phím →)"
                title="ASIN sau (phím →)"
                className="flex size-8 items-center justify-center rounded-md hover:bg-white/15 disabled:opacity-40"
              >
                <CaretRightIcon aria-hidden="true" size={16} weight="bold" />
              </button>
            </div>
          )}
          <div className="relative ml-auto flex items-center gap-1">
            {runId && (
              <button
                type="button"
                onClick={crawlAgain}
                disabled={refreshing}
                aria-label="Crawl lại ASIN này"
                title="Crawl lại ASIN này (SellerSprite: số liệu + keyword)"
                className="flex size-9 items-center justify-center rounded-md transition-colors duration-150 hover:bg-white/15 disabled:cursor-wait"
              >
                <ArrowClockwiseIcon aria-hidden="true" size={18} className={refreshing ? "animate-spin" : ""} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen((v) => !v)}
              aria-expanded={helpOpen}
              aria-label="Hướng dẫn đọc chỉ số"
              title="Hướng dẫn đọc chỉ số"
              className={`flex size-9 items-center justify-center rounded-md transition-colors duration-150 ${helpOpen ? "bg-white/25" : "hover:bg-white/15"}`}
            >
              <QuestionIcon aria-hidden="true" size={18} weight={helpOpen ? "fill" : "regular"} />
            </button>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-md text-white transition-colors duration-150 hover:bg-white/15"
          >
            <XIcon aria-hidden="true" size={18} />
          </button>
        </header>

        {helpOpen && (
          <div className="border-b border-blue-100 bg-blue-50/70 px-4 py-3 text-[12.5px]/[18px] text-slate-700">
            <div className="mb-1.5 flex items-center justify-between font-bold text-slate-900">
              <span>Cách đọc chỉ số Chi tiết ASIN</span>
              <button type="button" onClick={() => setHelpOpen(false)} className="text-slate-400 hover:text-slate-700">
                Đóng
              </button>
            </div>
            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              <p><b>Sales/tháng & Doanh thu</b>: ước tính bán/tháng (cả nhóm nếu có biến thể) × giá.</p>
              <p><b>Growth MoM</b>: % tăng/giảm doanh số so với tháng trước.</p>
              <p><b>BSR</b>: thứ hạng bán chạy trong ngành — số càng nhỏ bán càng mạnh.</p>
              <p><b>Lên kệ</b>: tháng lên kệ & số ngày tuổi (<b>Mới lên kệ</b> khi ≤ 120 ngày).</p>
              <p><b>Search</b>: vị trí lúc quét (vd <code>p2#37</code> = trang 2, hạng 37).</p>
              <p><b>Org Rank / SP Rank</b>: hạng tự nhiên (SEO) và hạng quảng cáo (Ads) theo từ khoá.</p>
            </div>
          </div>
        )}

        {refresh && (
          <div className="space-y-2 px-3 pt-3 text-[13px]/[18px] sm:px-4">
            {refresh?.state === "running" && (
              <p role="status" className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[#1E40AF]">
                Đang crawl lại số liệu + keyword từ SellerSprite…
              </p>
            )}
            {refresh?.state === "done" && (
              <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
                Đã cập nhật số mới nhất.{refresh.message ? ` ${refresh.message}` : ""}
              </p>
            )}
            {refresh?.state === "error" && (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                Không crawl lại được: {refresh.message}
              </p>
            )}
          </div>
        )}

        {row && newer && currentRow && (
          <p role="status" className="mx-3 mt-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[13px]/[18px] text-[#1E40AF] sm:mx-4">
            Đang hiện số mới nhất ({shownKind.toLowerCase()} {when(shownAt)}
            {latest.seedKeyword ? `, ngách "${latest.seedKeyword}"` : ""}). Lượt bạn mở quét lúc {when(currentRow.refreshedAt ?? scannedAt)}
            {currentRow.metrics?.monthlySales != null ? ` — khi đó sales ${fmt(currentRow.metrics.monthlySales)}/tháng` : ""}.
          </p>
        )}

        {row && (
          <div className="space-y-3 p-3 text-[14px]/[20px] sm:p-4">
            {/* Ảnh lớn + nút lấy ảnh (trái) · tên, mã, số bán và thông tin (phải) */}
            <section className="grid gap-4 rounded-lg border border-slate-200 bg-white p-4 md:grid-cols-[260px_1fr]">
              <div className="space-y-2">
                <div className="relative">
                  {image ? (
                    <button
                      type="button"
                      aria-label={`Phóng to ảnh ${asin}`}
                      aria-haspopup="dialog"
                      onClick={() => onImage(row)}
                      className="relative block aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors duration-150 hover:border-[#2563EB]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={image}
                        alt=""
                        onError={(e) => {
                          if (rawImage && e.currentTarget.src !== rawImage) e.currentTarget.src = rawImage;
                        }}
                        className="size-full object-contain"
                      />
                      {m?.price != null && (
                        <span className="absolute bottom-2 left-2 rounded-md bg-slate-900/85 px-2 py-0.5 text-[14px] font-bold tabular-nums text-white">
                          ${m.price.toFixed(2)}
                        </span>
                      )}
                    </button>
                  ) : (
                    <div className="aspect-square w-full rounded-lg bg-slate-100" />
                  )}
                  <button
                    type="button"
                    onClick={() => void toggleFavorite(row)}
                    disabled={busyAsin === asin}
                    aria-pressed={isFav}
                    aria-label={isFav ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
                    title={isFav ? "Bỏ yêu thích" : "Lưu vào Yêu thích"}
                    className={`absolute right-2 top-2 flex size-9 items-center justify-center rounded-full shadow-xs ring-1 transition-colors ${isFav
                      ? "bg-rose-500 text-white ring-rose-500 hover:bg-rose-600"
                      : "bg-white/90 text-slate-500 ring-slate-200 hover:bg-rose-50 hover:text-rose-500"
                      }`}
                  >
                    <HeartIcon aria-hidden="true" size={18} weight={isFav ? "fill" : "bold"} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={downloadImage}
                    disabled={!image}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-40"
                  >
                    <DownloadSimpleIcon aria-hidden="true" size={16} /> Tải ảnh
                  </button>
                  <button
                    type="button"
                    onClick={copyImage}
                    disabled={!image}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-40"
                  >
                    <CopyIcon aria-hidden="true" size={16} /> Sao chép ảnh
                  </button>
                </div>
                {notice && (
                  <p role="status" className={`text-[13px] ${notice.error ? "text-amber-700" : "text-emerald-700"}`}>
                    {notice.text}
                  </p>
                )}
              </div>

              <div className="min-w-0 space-y-3">
                <div>
                  <p className="line-clamp-2 break-words text-[17px]/[24px] font-bold" title={title}>{title}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                    <span className="mr-1 font-mono font-semibold text-slate-700">{asin}</span>
                    <button
                      type="button"
                      onClick={() => asin && copyText(asin, "Đã sao chép ASIN.")}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-300 px-2 font-medium text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB]"
                    >
                      <CopyIcon aria-hidden="true" size={14} /> ASIN
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(amazonUrl, "Đã sao chép link Amazon.")}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-300 px-2 font-medium text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB]"
                    >
                      <LinkIcon aria-hidden="true" size={14} /> Link
                    </button>
                    <a
                      href={amazonUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-300 px-2 font-medium text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB]"
                    >
                      <ArrowSquareOutIcon aria-hidden="true" size={14} /> Amazon
                    </a>
                    {shot && (
                      <button
                        type="button"
                        onClick={() => setShotOpen(asin ?? null)}
                        title={`Ảnh máy quét chụp trên Amazon ngày ${new Date(shot.capturedAt).toLocaleDateString("vi-VN")}`}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-300 px-2 font-medium text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB]"
                      >
                        <CameraIcon aria-hidden="true" size={14} /> Ảnh
                      </button>
                    )}
                    {shot && asin && shotOpen === asin && (
                      <ImageViewer
                        title={`Ảnh chụp Amazon của ${asin}`}
                        items={[{
                          src: `/api/niche-research/snapshots/${shot.id}`,
                          alt: `Ảnh chụp Amazon của ${asin}`,
                          caption: `${asin} · Ảnh chụp trên Amazon · ${new Date(shot.capturedAt).toLocaleString("vi-VN")}`,
                          download: `${asin}-amazon.webp`,
                        }]}
                        index={0}
                        onIndex={() => { }}
                        onClose={() => setShotOpen(null)}
                      />
                    )}
                    {brand && <span className="ml-1 text-slate-600">· {brand}</span>}
                  </div>
                </div>

                {/* 6 số chính trên một dải */}
                <dl data-tour="asin-detail-kpis" className="grid grid-cols-3 overflow-hidden rounded-lg border border-slate-200 bg-[#F8FAFC] xl:grid-cols-6">
                  {kpis.map(({ label, hint, value, sub, delta, primary }) => (
                    <div key={label} className="min-w-0 border-b border-r border-slate-100 px-3 py-2 xl:border-b-0 [&:nth-child(3n)]:border-r-0 xl:[&:nth-child(3n)]:border-r xl:last:border-r-0">
                      <dt title={hint} className="truncate text-[11px]/[16px] font-semibold uppercase text-slate-600">{label}</dt>
                      <dd className={`truncate font-bold tabular-nums ${primary ? "text-[20px]/[26px] text-[#2563EB]" : "text-[16px]/[24px]"}`}>{value}</dd>
                      {sub && <dd className="truncate text-[12px]/[16px] text-slate-600" title={typeof sub === "string" ? sub : undefined}>{sub}</dd>}
                      {delta && <dd>{delta}</dd>}
                    </div>
                  ))}
                </dl>

                {/* Thông tin phụ: 2 cột, mỗi dòng gộp các ý cùng nhóm, dòng trống tự ẩn */}
                <dl data-tour="asin-detail-meta" className="grid gap-x-6 gap-y-2 text-[14px]/[20px] sm:grid-cols-2">
                  {info.map(([label, value]) => (
                    <div key={label} className="grid min-w-0 grid-cols-[92px_1fr] gap-2">
                      <dt className="pt-px text-[12px]/[20px] font-semibold uppercase text-slate-600">{label}</dt>
                      <dd className="min-w-0 break-words font-medium text-slate-900">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>

            {/* Biểu đồ lịch sử số liệu ngay dưới thẻ chỉ số để thấy xu hướng không cần cuộn (từ các lần quét / crawl lại đã lưu) */}
            <div data-tour="asin-detail-history">
              <AsinHistoryChart records={records} xrayDaily={history && history.asin === asin ? history.xrayDaily : null} loading={!history || history.asin !== asin} />
            </div>

            {/* Keyword */}
            <section data-tour="asin-detail-keywords" className="rounded-lg border border-[#DBEAFE] bg-white">
              <h3 className="sticky top-[calc(3.5rem+6px)] z-[6] flex h-9 items-center gap-2 rounded-t-lg bg-[#DBEAFE] px-4 text-[13px]/[18px] font-semibold text-[#1E40AF] shadow-[0_-6px_0_0_#F1F5F9]">
                Keyword <span className="font-medium tabular-nums text-[#2563EB]">{num.format(keywords.length)}</span>
              </h3>
              {keywords.length ? (
                <div role="region" aria-label="Bảng keyword">
                  <table className="w-full text-left">
                    <thead className="sticky top-[calc(5.75rem+6px)] z-[5] bg-[#2563EB] text-[12px]/[16px] font-medium text-white">
                      <tr>
                        {sortHeader("keyword", "Keyword", "px-4 py-2")}
                        {sortHeader("organicRank", "Org Rank", "px-3 py-2 text-right")}
                        {hasAdRank && sortHeader("adRank", "SP Rank", "px-3 py-2 text-right")}
                        {sortHeader("searchVolume", "Search Volume", "px-3 py-2 text-right")}
                        {sortHeader("cpc", "CPC", "px-4 py-2 text-right")}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {keywords.map((k, index) => (
                        <tr key={`${k.keyword}-${index}`} className="hover:bg-[#F6F8FB]">
                          <td className="break-words px-4 py-2">{k.keyword}</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{k.organicRank == null ? "–" : `#${num.format(k.organicRank)}`}</td>
                          {hasAdRank && (
                            <td className="px-3 py-2 text-right tabular-nums text-amber-700">{k.adRank == null ? <span className="text-slate-400">–</span> : `#${k.adRank}`}</td>
                          )}
                          <td className="px-3 py-2 text-right tabular-nums">{k.searchVolume == null ? "–" : num.format(k.searchVolume)}</td>
                          <td className="px-4 py-2 text-right tabular-nums">{k.cpc == null ? "–" : `$${k.cpc.toFixed(2)}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-3 text-slate-500">Chưa có keyword.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
