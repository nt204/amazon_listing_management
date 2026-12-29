"use client";

import {
  ArrowsClockwiseIcon,
  ArrowsDownUpIcon,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CheckCircleIcon,
  CheckSquareIcon,
  CopyIcon,
  DotsThreeIcon,
  DotsThreeVerticalIcon,
  DownloadSimpleIcon,
  PencilSimpleIcon,
  FileXlsIcon,
  FunnelIcon,
  GearIcon,
  KanbanIcon,
  LightningIcon,
  MagnifyingGlassIcon,
  RowsIcon,
  SparkleIcon,
  SpinnerIcon,
  SquareIcon,
  SquaresFourIcon,
  StorefrontIcon,
  TagIcon,
  WarningCircleIcon,
  XIcon,
  CheckIcon,
  ArchiveIcon,
  ClockCounterClockwiseIcon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type {
  BrandProfile,
  ListingTemplatePrefilledField,
  ListingTemplateRequiredField,
  ListingTemplateSummary,
  ListingTemplateVariation,
  SalesChannel,
  StoredListing,
} from "@/lib/types";
import {
  extractTrelloBoardId,
  prioritizeTrelloCoverAttachment,
  parseTrelloCardTitle,
} from "@/lib/trello";
import { mergedVariationParentSku, skuVariationPrefix } from "@/lib/sku-variation";
import { GuideAssistant } from "@/components/guide/guide-assistant";
import { LarkListingNotifyButton } from "@/components/lark-listing-notify-button";
import { ListingBannedPhrasesButton } from "@/components/listing-banned-phrases-button";
import { LISTING_TOURS } from "@/lib/guide/listing-tours";
import { basePhoiKey, channelPhoiKey, templatesForChannel } from "@/lib/listing-channel";
import { mergeListingOptions, type ListingOptions } from "@/lib/listing-options";
const AutoMockupGenerator = dynamic(
  () => import("@/components/auto-mockup-generator").then((mod) => mod.AutoMockupGenerator),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 overflow-y-auto p-6 bg-slate-100 flex items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center gap-3 text-slate-500">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-indigo-600 border-t-transparent" />
          <span className="text-xs font-bold">Đang tải bộ tạo Mockup...</span>
        </div>
      </div>
    ),
  }
);
import { downloadOriginalTrelloImage } from "@/lib/trello-image-client";
import { readNdjsonStream } from "@/lib/read-ndjson-stream";
import { runWithConcurrency } from "@/lib/run-with-concurrency";
import { batchCardTemplates, cardsOfOtherProduct, groupCardsByTemplate, hasPhoiLabels, sharedPhoiOf, templateForCard } from "@/lib/phoi-template";
import {
  isTemplateReady,
  normalizePhoiKey,
  templatesForBrandCatalog,
} from "@/lib/amazon-template-catalog";
import {
  formatStageDuration,
  TRELLO_LISTING_STAGE_LABELS,
  type TrelloListingStage,
  type TrelloListingStreamEvent,
} from "@/lib/trello-listing-progress";

interface TrelloBoardViewProps {
  brands: BrandProfile[];
  activeTab?: "listing" | "mockups";
  onListingCreated?: (listing: StoredListing) => void;
  showConfigModal?: boolean;
  onCloseConfigModal?: () => void;
}

interface TrelloList {
  id: string;
  name: string;
  closed: boolean;
}

interface TrelloAttachment {
  date?: string;
  id: string;
  name: string;
  url: string;
  mimeType: string;
  previewUrl?: string;
}

interface TrelloCard {
  id: string;
  name: string;
  desc: string;
  idList: string;
  idAttachmentCover?: string | null;
  url: string;
  dateLastActivity?: string;
  attachments?: TrelloAttachment[];
  labels?: Array<{ name?: string | null }>;
  parsed?: {
    sku: string;
    itemName: string;
  };
}

function formatCardDate(isoString?: string) {
  if (!isoString) {
    const now = new Date();
    const dateStr = now.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
    const timeStr = now.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${dateStr} ${timeStr}`;
  }
  try {
    const d = new Date(isoString);
    const dateStr = d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
    const timeStr = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${dateStr} ${timeStr}`;
  } catch {
    return isoString;
  }
}

interface CardProcessProgress {
  message: string;
  progress: number;
  status: "running" | "listing_ready" | "complete" | "warning" | "error" | "cancelled";
  timings: Record<string, number>;
}

const CUSTOM_TEMPLATE_VALUE = "__custom__";

/** Có danh sách thì luôn hiện danh sách; ô Amazon cho gõ tự do có thêm mục "Nhập giá trị khác". */
function TemplateFieldControl({ id, field, options, value, onChange, required = false, className }: {
  id: string;
  field: Pick<ListingTemplateRequiredField, "input_type">;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  className: string;
}) {
  const controlClassName = `w-full rounded-xl border px-3 py-2 text-sm font-semibold text-slate-900 outline-none transition-colors duration-150 motion-reduce:transition-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100 ${className}`;
  const [typing, setTyping] = useState(false);
  if (options.length > 0 && !typing) {
    return (
      <select
        id={id}
        required={required}
        value={value}
        onChange={(event) => {
          if (event.target.value !== CUSTOM_TEMPLATE_VALUE) return onChange(event.target.value);
          setTyping(true);
          onChange("");
        }}
        className={controlClassName}
      >
        <option value="">{required ? "Chọn một giá trị" : "Để trống"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
        {field.input_type === "text" && <option value={CUSTOM_TEMPLATE_VALUE}>Nhập giá trị khác…</option>}
      </select>
    );
  }
  return (
    <>
      <input
        id={id}
        type="text"
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoFocus={typing}
        className={controlClassName}
      />
      {typing && (
        <button
          type="button"
          onClick={() => {
            setTyping(false);
            onChange("");
          }}
          className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
        >
          Chọn từ danh sách
        </button>
      )}
    </>
  );
}

interface SkuSet { prefix: string; count: number; skus: string[] }

function skuSetsOf(cards: TrelloCard[], selectedIds: Set<string>): SkuSet[] {
  const sets = new Map<string, string[]>();
  for (const card of cards) {
    if (!selectedIds.has(card.id)) continue;
    const { sku } = parseTrelloCardTitle(card.name);
    const prefix = skuVariationPrefix(sku);
    sets.set(prefix, [...(sets.get(prefix) ?? []), sku]);
  }
  return [...sets].map(([prefix, skus]) => ({ prefix, count: skus.length, skus }));
}

function skuSetSummary(allSets: SkuSet[], mode: ParentMode) {
  const total = allSets.reduce((sum, set) => sum + set.count, 0);
  if (mode === "single") return `${total} listing lẻ`;
  const mergedParent = mode === "merged" ? mergedVariationParentSku(allSets.flatMap((set) => set.skus)) : undefined;
  if (mergedParent) return `Parent/child: ${mergedParent} (${total} child)`;
  const sets = mode === "existing" ? allSets : allSets.filter((set) => set.count > 1);
  const shown = sets.slice(0, 3).map((set) => `${set.prefix} (${set.count} child)`).join(", ");
  const singles = total - sets.reduce((sum, set) => sum + set.count, 0);
  return [
    shown && `Parent/child: ${sets.length > 3 ? `${shown} và ${sets.length - 3} bộ khác` : shown}`,
    singles > 0 ? `${singles} listing lẻ` : "",
  ].filter(Boolean).join(", ");
}

/** auto: thẻ cùng bộ thành parent/child, thẻ đứng một mình là listing lẻ. single: thẻ nào cũng là listing lẻ. merged: mọi thẻ vào một parent mới. */
type ParentMode = "auto" | "single" | "merged" | "existing";
interface ParentChoice { mode: ParentMode; sku: string }
const AUTO_PARENT: ParentChoice = { mode: "auto", sku: "" };

/** Điền SKU parent thì gắn vào parent đó; bỏ trống thì tự gộp theo SKU. */
function unknownPhoiMessage(cards: TrelloCard[]) {
  const names = cards.slice(0, 5).map((card) => card.parsed?.sku || card.name).join(", ");
  return `Chưa nhận ra phôi của ${cards.length} thẻ: ${names}${cards.length > 5 ? "…" : ""}. Hãy gắn đúng một nhãn phôi trên Trello, hoặc chọn tay template ở ô Template.`;
}

function VariationParentPicker({ value, onChange }: { value: ParentChoice; onChange: (value: ParentChoice) => void }) {
  const toggles = [
    { mode: "merged", label: "Gộp chung", title: "Mọi thẻ đang chọn thành một parent mới, kể cả khi SKU khác nhau. Chỉ gộp các thẻ cùng loại sản phẩm." },
    { mode: "single", label: "Tách lẻ", title: "Mỗi thẻ là một listing riêng, không parent/child." },
  ] as const;
  return (
    <>
      <input
        aria-label="SKU parent có sẵn"
        title="Điền SKU parent đã có trên Amazon để gắn thẻ vào đó. Bỏ trống thì thẻ cùng bộ tự thành parent/child."
        placeholder="SKU parent có sẵn (trống = tự gộp)"
        maxLength={40}
        disabled={value.mode === "single" || value.mode === "merged"}
        value={value.sku}
        onChange={(event) => onChange({ mode: event.target.value.trim() ? "existing" : "auto", sku: event.target.value })}
        className="w-64 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-bold text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50"
      />
      {toggles.map(({ mode, label, title }) => (
        <label key={mode} title={title} className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-semibold">
          <input
            type="checkbox"
            checked={value.mode === mode}
            onChange={(event) => onChange({ mode: event.target.checked ? mode : value.sku.trim() ? "existing" : "auto", sku: value.sku })}
            className="h-3.5 w-3.5 accent-amber-400"
          />
          {label}
        </label>
      ))}
    </>
  );
}

/** Lưu file server trả về với đúng tên server đặt. */
async function saveDownload(res: Response, fallbackName: string) {
  const fileName = (res.headers.get("content-disposition") || "").match(/filename="?([^";]+)"?/)?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return fileName;
}

interface PhoiFile { templateId: string; name: string; cardIds: string[] }

/** Các file của một batch nhiều phôi: bấm một phôi để tải riêng file Excel đó, khỏi tải lại cả lô. */
function PhoiFileList({ files, disabled, onDownload }: { files: PhoiFile[]; disabled: boolean; onDownload: (file: PhoiFile) => void }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? files : files.slice(0, 8);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((file) => (
        <button
          key={file.templateId}
          type="button"
          disabled={disabled}
          title={`Tải riêng file ${file.name}`}
          onClick={() => onDownload(file)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700 transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-900 disabled:cursor-default disabled:opacity-50"
        >
          <FileXlsIcon className="h-3.5 w-3.5 text-emerald-700" weight="bold" />
          {file.name}
          <span className="font-normal text-slate-500">{file.cardIds.length} thẻ</span>
        </button>
      ))}
      {files.length > 8 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
          className="cursor-pointer px-1.5 py-1 text-xs font-bold text-indigo-700 hover:underline"
        >
          {showAll ? "Thu gọn" : `Xem thêm ${files.length - 8} phôi`}
        </button>
      )}
    </div>
  );
}

export function TrelloBoardView({
  brands,
  activeTab = "listing",
  onListingCreated,
  showConfigModal = false,
  onCloseConfigModal,
}: TrelloBoardViewProps) {
  const [boardId, setBoardId] = useState("");
  const [savedBoards, setSavedBoards] = useState<Array<{
    boardId: string;
    boardName: string;
    listingSourceListId: string;
    listingTargetListId: string;
    mockupSourceListId: string;
    mockupTargetListId: string;
  }>>([]);
  const [boardLists, setBoardLists] = useState<TrelloList[]>([]);
  const [listingSourceListId, setListingSourceListId] = useState("");
  const [listingTargetListId, setListingTargetListId] = useState("");
  const [mockupSourceListId, setMockupSourceListId] = useState("");
  const [mockupTargetListId, setMockupTargetListId] = useState("");
  const [brandProfileId, setBrandProfileId] = useState("");
  const [shopId, setShopId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const marketplace = "US" as const;
  const [templates, setTemplates] = useState<ListingTemplateSummary[]>([]);
  // Mở sẵn theo lần chọn trước của tài khoản; null = đang tải, chưa chọn template vội.
  const [salesChannel, setSalesChannel] = useState<SalesChannel | null>(null);
  const [options, setOptions] = useState<ListingOptions>({});
  useEffect(() => {
    let active = true;
    fetch("/api/listing-channel", { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as { channel?: SalesChannel; options?: ListingOptions }) : undefined))
      .catch(() => undefined)
      .then((saved) => {
        if (!active) return;
        // Thứ người dùng kịp chọn trong lúc đang tải thì giữ, không ghi đè bằng bản đã lưu.
        setOptions((current) => mergeListingOptions(saved?.options ?? {}, current));
        setBrandProfileId((current) => current || saved?.options?.brandId || "");
        setSalesChannel((current) => current ?? saved?.channel ?? "FBA");
      });
    return () => {
      active = false;
    };
  }, []);

  // Lưu lần lượt: server đọc rồi ghi cả cục, gửi cùng lúc thì lựa chọn sau đè mất lựa chọn trước.
  const preferenceQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const savePreferences = (patch: { listingChannel?: SalesChannel; listingOptions?: ListingOptions }) => {
    preferenceQueueRef.current = preferenceQueueRef.current.then(() => fetch("/api/settings/ui-preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    })).catch(() => undefined);
  };
  const chooseSalesChannel = (channel: SalesChannel) => {
    setSalesChannel(channel);
    savePreferences({ listingChannel: channel });
  };
  const chooseOptions = (patch: ListingOptions) => {
    setOptions((current) => mergeListingOptions(current, patch));
    savePreferences({ listingOptions: patch });
  };
  const chooseBrand = (brandId: string) => {
    setBrandProfileId(brandId);
    chooseOptions({ brandId });
  };
  const chooseParentMode = ({ mode }: ParentChoice) => chooseOptions({ parentMode: mode === "existing" ? "auto" : mode });
  const [reviewList, setReviewList] = useState<TrelloList | null>(null);
  const [listingList, setListingList] = useState<TrelloList | null>(null);

  const [reviewCards, setReviewCards] = useState<TrelloCard[]>([]);
  const [listingCards, setListingCards] = useState<TrelloCard[]>([]);
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(new Set());
  const [selectedListingCardIds, setSelectedListingCardIds] = useState<Set<string>>(new Set());
  const [mobileTrelloColumn, setMobileTrelloColumn] = useState<"review" | "listing">("review");

  const toggleSelectListingCard = (cardId: string) => {
    setSelectedListingCardIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else {
        next.add(cardId);
      }
      return next;
    });
  };

  const [loading, setLoading] = useState(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [processingCardIds, setProcessingCardIds] = useState<Set<string>>(new Set());
  const [cardProcessProgress, setCardProcessProgress] = useState<Record<string, CardProcessProgress>>({});
  const listingAbortControllersRef = useRef(new Map<string, AbortController>());
  const batchAbortControllerRef = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [showConfig, setShowConfig] = useState(false);
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{ url: string; alt: string; top: number; left: number } | null>(null);
  const openHoverPreview = (url: string, alt: string, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const size = 240;
    const top = Math.max(12, Math.min(window.innerHeight - size - 12, rect.top + rect.height / 2 - size / 2));
    const left = Math.min(window.innerWidth - size - 12, rect.right + 12);
    setHoverPreview({ url, alt, top, left });
  };
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);

  // Inline Quick View Drawer for Generated Listing Details (stays 100% on Trello screen)
  const [inspectListing, setInspectListing] = useState<(StoredListing & { trelloCardId?: string }) | null>(null);
  const [copied, setCopied] = useState(false);

  // Batch history and batch-file downloads
  interface BatchHistoryItem {
    id: string;
    createdAt: string;
    total: number;
    successCount: number;
    shopName: string;
    templateName: string;
    skus: string[];
    cardIds: string[];
    /** SKU của từng thẻ trong cardIds, cùng thứ tự. */
    cardSkus?: string[];
    /** Template của từng thẻ trong cardIds; null = template của batch. */
    cardTemplateIds?: Array<string | null>;
    /** Có file dựng sẵn còn đúng với listing và template hiện tại. */
    hasReadyFile?: boolean;
    failureReasons?: string[];
    salesChannel?: SalesChannel | null;
    shopId?: string;
    templateId?: string;
  }

  const [batchHistory, setBatchHistory] = useState<BatchHistoryItem[]>([]);
  const [mounted, setMounted] = useState(false);

  const fetchBatchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/trello/batch-jobs", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.history)) {
        setBatchHistory(data.history);
      }
    } catch (err) {
      console.warn("Could not fetch batch history from server:", err);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    void fetchBatchHistory();

    const handleUpdate = () => {
      void fetchBatchHistory();
    };
    window.addEventListener("batch-job-updated", handleUpdate);
    return () => window.removeEventListener("batch-job-updated", handleUpdate);
  }, [fetchBatchHistory]);

  const [showBatchHistoryModal, setShowBatchHistoryModal] = useState(false);
  const [downloadingZipBatchId, setDownloadingZipBatchId] = useState<string | null>(null);
  const [downloadingCardId, setDownloadingCardId] = useState<string | null>(null);
  const [downloadingExcelBatchId, setDownloadingExcelBatchId] = useState<string | null>(null);

  const saveBatchHistoryRecord = (item: Omit<BatchHistoryItem, "id" | "createdAt">) => {
    const record: BatchHistoryItem = {
      ...item,
      id: `batch-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setBatchHistory((prev) => {
      const next = [record, ...prev].slice(0, 30);
      try {
        localStorage.setItem("trello_batch_listing_history", JSON.stringify(next));
      } catch (err) {
        console.warn("Could not save batch history:", err);
      }
      return next;
    });
    return record;
  };

  const clearBatchHistory = () => {
    if (!confirm("Bạn có chắc chắn muốn xóa toàn bộ lịch sử các batch đã chạy không?")) return;
    setBatchHistory([]);
    try {
      localStorage.removeItem("trello_batch_listing_history");
    } catch {}
  };

  const downloadCardExcel = async (card: TrelloCard, attachedUrl?: string) => {
    setError("");
    setDownloadingCardId(card.id);
    try {
      const res = await fetch(`/api/trello/download-card-excel?cardId=${encodeURIComponent(card.id)}`);
      if (res.status === 404 && attachedUrl) {
        window.open(attachedUrl, "_blank", "noopener");
        return;
      }
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Không thể tạo file Excel cho thẻ này.");
      setSuccessMsg(`Đã tải ${await saveDownload(res, "listing.xlsx")}`);
    } catch (err) {
      setError(`${card.parsed?.sku || card.name}: ${err instanceof Error ? err.message : "Không thể tải file Excel."}`);
    } finally {
      setDownloadingCardId(null);
    }
  };

  const downloadBatchZip = async (
    cardIds: string[],
    batchId?: string,
    batchShopId = shopId,
    batchTemplateId = templateId,
    cardTemplates?: Record<string, string>,
  ) => {
    if (cardIds.length === 0) return;
    const downloadKey = batchId || "active-batch";
    setDownloadingZipBatchId(downloadKey);
    try {
      const res = await fetch("/api/trello/batch-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cardIds,
          shopId: batchShopId || undefined,
          templateId: batchTemplateId || undefined,
          cardTemplates,
          batchId,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Không thể tải file cho batch này.");
      }

      const fileName = await saveDownload(res, "listings.zip");
      const missing = Number(res.headers.get("x-errors-count") || 0);
      if (missing) setError(`Đã tải ${fileName}, nhưng ${missing} thẻ không có trong file vì chưa có listing đã lưu hoặc đọc thẻ bị lỗi.`);
      else setSuccessMsg(`Đã tải xuống: ${fileName}`);
    } catch (err) {
      console.error("Lỗi tải batch ZIP:", err);
      setError(err instanceof Error ? err.message : "Đã xảy ra lỗi khi tạo file cho batch.");
    } finally {
      setDownloadingZipBatchId(null);
    }
  };

  // Một ZIP cho mọi thẻ đang chọn, bên trong mỗi phôi một file; thẻ không rõ phôi theo template đang chọn.
  const downloadSelectedZip = async () => {
    const cards = listingCards.filter((card) => selectedListingCardIds.has(card.id));
    const cardTemplates = Object.fromEntries(cards.map((card) => [card.id, downloadTemplateFor(card)?.id ?? templateId]).filter(([, id]) => id));
    await downloadBatchZip(cards.map((card) => card.id), undefined, shopId, templateId, cardTemplates);
  };

  const downloadBatchExcel = async (
    cardIds: string[],
    batchId: string,
    batchShopId = shopId,
    batchTemplateId = templateId,
  ) => {
    if (cardIds.length === 0) return;
    if (!batchShopId || !batchTemplateId) {
      setError("Lịch sử batch cũ chưa lưu Shop/Template. Hãy chọn lại đúng Shop và Template trước khi tải file tổng hợp.");
      return;
    }
    setDownloadingExcelBatchId(batchId);
    try {
      const res = await fetch("/api/trello/batch-excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardIds, shopId: batchShopId, templateId: batchTemplateId, batchId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Không thể tạo file Excel tổng hợp cho batch này.");
      }

      const fileName = await saveDownload(res, "listings.xlsx");
      const exportedCount = res.headers.get("x-listings-count") || cardIds.length;
      setSuccessMsg(`Đã tải file Excel tổng hợp ${exportedCount} SKU: ${fileName}`);
    } catch (err) {
      console.error("Lỗi tải Excel tổng hợp:", err);
      setError(err instanceof Error ? err.message : "Đã xảy ra lỗi khi tạo file Excel tổng hợp.");
    } finally {
      setDownloadingExcelBatchId(null);
    }
  };

  const [openDropdown, setOpenDropdown] = useState<"model" | "brand" | "template" | null>(null);
  const AI_MODEL_OPTIONS = useMemo(() => [
    { value: "gpt-5.6-luna", label: "GPT-5.6 Luna", tag: "Mặc định (CheapKey AI)", icon: "💸" },
    { value: "gemini-3.8-flash-cheapkey", label: "Gemini 3.8 Flash", tag: "CheapKey AI", icon: "💸" },
    { value: "gemini-3.7-flash-cheapkey", label: "Gemini 3.7 Flash", tag: "CheapKey AI", icon: "💸" },
    { value: "gemini-3.6-flash", label: "Gemini 3.6 Flash", tag: "Chất lượng cao", icon: "⚡" },
    { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash", tag: "Cân bằng", icon: "⚡" },
    { value: "gpt-4o", label: "GPT-4o", tag: "Chất lượng cao", icon: "🤖" },
  ], []);

  const selectedModel = AI_MODEL_OPTIONS.find((item) => item.value === options.model)?.value ?? "gpt-5.6-luna";

  // View Layout, Sort, Search, Filter & Pagination states
  const reviewLayout = options.layout ?? "compact";
  const reviewSort = options.sort ?? "default";
  const [isSortOpen, setIsSortOpen] = useState(false);
  const [listingSearch, setListingSearch] = useState("");
  const [listingFilter, setListingFilter] = useState<"all" | "has_attachment">("all");
  const [isListingFilterOpen, setIsListingFilterOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);
  const reviewPageSize = options.reviewPageSize ?? 20;
  const [listingPage, setListingPage] = useState(1);
  const listingPageSize = options.listingPageSize ?? 20;
  const [addedBrands, setAddedBrands] = useState<BrandProfile[]>([]);
  const [deletedBrandIds, setDeletedBrandIds] = useState<Set<string>>(new Set());
  const localBrands = useMemo(() => {
    const byId = new Map<string, BrandProfile>();
    for (const brand of [...addedBrands, ...brands]) {
      if (!deletedBrandIds.has(brand.id) && !byId.has(brand.id)) byId.set(brand.id, brand);
    }
    return [...byId.values()];
  }, [addedBrands, brands, deletedBrandIds]);
  const [showAddBrandModal, setShowAddBrandModal] = useState(false);
  const [newBrandName, setNewBrandName] = useState("");
  const [newBrandGuidelines, setNewBrandGuidelines] = useState("");
  const [addingBrand, setAddingBrand] = useState(false);

  const [showAddTemplateModal, setShowAddTemplateModal] = useState(false);
  const [newTemplateFile, setNewTemplateFile] = useState<File | null>(null);
  const [newTemplatePhoiName, setNewTemplatePhoiName] = useState("");
  // Chỉ FBM, lúc sửa: các phôi khác dùng chung template này, cách nhau dấu phẩy.
  const [templateSharedPhoi, setTemplateSharedPhoi] = useState("");
  const [pendingTemplateUpdate, setPendingTemplateUpdate] = useState<ListingTemplateSummary | null>(null);
  // Nhân bản: mở như sửa nhưng phải đặt tên phôi mới và lưu thành template khác.
  const [duplicatingTemplate, setDuplicatingTemplate] = useState(false);
  // Chỉ FBM: mỗi SKU xuất một parent và vài child để người bán tự điền SKU, size/màu.
  const [templateVariation, setTemplateVariation] = useState<ListingTemplateVariation | null>(null);
  const [variationThemes, setVariationThemes] = useState<string[]>([]);
  const templateFileInputRef = useRef<HTMLInputElement>(null);
  const [addingTemplate, setAddingTemplate] = useState(false);
  const [scanningTemplate, setScanningTemplate] = useState(false);
  const [templateRequiredFields, setTemplateRequiredFields] = useState<ListingTemplateRequiredField[] | null>(null);
  const [templateFieldValues, setTemplateFieldValues] = useState<Record<string, string>>({});
  // Ô đã có giá trị trong file; giá trị đang sửa nằm chung ở templateFieldValues, để trống thì xóa ô khi lưu.
  const [templatePrefilledFields, setTemplatePrefilledFields] = useState<ListingTemplatePrefilledField[]>([]);
  // Danh sách của vài ô (vd size) phụ thuộc ô khác (Size Class, giới tính...), đổi ô đó thì phải lấy lại.
  const [dependentOptions, setDependentOptions] = useState<Record<string, string[]>>({});
  const [optionControllers, setOptionControllers] = useState<string[]>([]);
  const optionRefreshRef = useRef(0);
  const [templateScanError, setTemplateScanError] = useState("");
  const [detectedTemplateBrand, setDetectedTemplateBrand] = useState("");
  const templateScanRequestRef = useRef(0);
  const selectedBrandName = localBrands.find((brand) => brand.id === brandProfileId)?.name || "";
  const selectedTemplateBrand = useMemo(() => ({
    id: brandProfileId || undefined,
    name: selectedBrandName,
  }), [brandProfileId, selectedBrandName]);
  const destinationTemplates = useMemo(
    () => selectedBrandName && salesChannel
      ? templatesForChannel(templatesForBrandCatalog(templates, selectedTemplateBrand), salesChannel)
      : [],
    [salesChannel, selectedBrandName, selectedTemplateBrand, templates],
  );
  const matchingUploadTemplate = useMemo(() => {
    const phoiKey = normalizePhoiKey(newTemplatePhoiName);
    return phoiKey
      ? destinationTemplates.find((template) => template.phoi_key === channelPhoiKey(phoiKey, salesChannel ?? "FBA")) || null
      : null;
  }, [destinationTemplates, newTemplatePhoiName, salesChannel]);
  // Mặc định thẻ FBM tự nhận template theo phôi (nhãn thẻ / ký hiệu SKU); chọn tay một template thì mọi thẻ dùng template đó.
  // Template đã lưu mà bị xoá hoặc thuộc Brand khác thì coi như chưa chọn.
  const pickedTemplateId = destinationTemplates.find((template) =>
    template.id === options.templateIds?.[salesChannel ?? "FBA"] && isTemplateReady(template))?.id;
  const autoTemplateAvailable = salesChannel === "FBM" && destinationTemplates.some(hasPhoiLabels);
  const autoTemplate = autoTemplateAvailable && !pickedTemplateId;
  const templateFor = (card: TrelloCard) => autoTemplate
    ? templateForCard(card, destinationTemplates)
    : destinationTemplates.find((template) => template.id === templateId) ?? null;
  const selectedTemplate = templates.find((template) => template.id === templateId) || null;
  const otherProductCards = (cards: TrelloCard[]) => !autoTemplate && autoTemplateAvailable && selectedTemplate
    ? cardsOfOtherProduct(cards, selectedTemplate, destinationTemplates)
    : [];
  // Tool nhớ template chọn tay, nên lần sau chọn thẻ phôi khác rất dễ lẫn vào template cũ.
  const acceptsPickedTemplate = (cards: TrelloCard[]) => {
    const others = otherProductCards(cards);
    return !others.length || confirm(
      `${others.length} thẻ là phôi khác với template "${selectedTemplate!.name}" đang chọn: ${others.slice(0, 5).map((card) => card.parsed?.sku || card.name).join(", ")}${others.length > 5 ? "…" : ""}.\n\nBấm Hủy rồi chọn "Tự động theo phôi trên thẻ" ở ô Template để tách đúng file. Vẫn dùng template này cho tất cả?`,
    );
  };
  /** Tải lại file: thẻ khác loại sản phẩm với template chọn tay thì theo phôi của chính nó. */
  const downloadTemplateFor = (card: TrelloCard) => otherProductCards([card]).length
    ? templateForCard(card, destinationTemplates)
    : templateFor(card);
  const batchHasVariations = autoTemplate || salesChannel === "FBM"
    && Boolean(destinationTemplates.find((template) => template.id === templateId)?.metadata?.variation);
  // Gộp chung / Tách lẻ nhớ theo tài khoản; SKU parent thì không, vì batch sau thường thuộc parent khác.
  const savedParent: ParentChoice = { ...AUTO_PARENT, mode: options.parentMode ?? "auto" };
  const [batchParentEdit, setBatchParentEdit] = useState<ParentChoice | null>(null);
  const batchParent = batchParentEdit ?? savedParent;
  const selectedSkuSets = useMemo(() => skuSetsOf(reviewCards, selectedCardIds), [reviewCards, selectedCardIds]);
  // Tạo lại thẻ của một bộ: bộ đó thường đã có parent trên Amazon, nên mặc định gắn vào parent đó để không ghi đè.
  const relistSkuSets = useMemo(() => skuSetsOf(listingCards, selectedListingCardIds), [listingCards, selectedListingCardIds]);
  const relistSetKey = relistSkuSets.map((set) => set.prefix).join("|");
  const [relistParentEdit, setRelistParentEdit] = useState<(ParentChoice & { setKey: string }) | null>(null);
  // Parent đã dùng ở lần listing trước, đọc từ server. Các thẻ thuộc nhiều parent khác nhau thì để trống (tự gộp).
  const relistCardKey = batchHasVariations ? [...selectedListingCardIds].sort().join(",") : "";
  const [relistKnown, setRelistKnown] = useState<{ cardKey: string; parentSkus: string[] }>({ cardKey: "", parentSkus: [] });
  useEffect(() => {
    if (!relistCardKey) return;
    const controller = new AbortController();
    fetch(`/api/trello/variation-parent?${new URLSearchParams({ cards: relistCardKey })}`, { cache: "no-store", signal: controller.signal })
      .then((response) => response.ok ? response.json() : { parentSkus: [] })
      .then((data: { parentSkus?: string[] }) => setRelistKnown({ cardKey: relistCardKey, parentSkus: data.parentSkus ?? [] }))
      .catch(() => undefined);
    return () => controller.abort();
  }, [relistCardKey]);
  const knownParents = relistKnown.cardKey === relistCardKey ? relistKnown.parentSkus : [];
  const relistParent: ParentChoice = relistParentEdit?.setKey === relistSetKey ? relistParentEdit
    : knownParents.length === 1 ? { mode: "existing", sku: knownParents[0] } : savedParent;
  const templateFieldsComplete = useMemo(
    () => templateRequiredFields !== null && templateRequiredFields.every(
      (field) => field.optional || Boolean(templateFieldValues[field.id]?.trim()),
    ),
    [templateFieldValues, templateRequiredFields],
  );
  // Ô đã nằm trong danh sách bắt buộc thì sửa ở đó, không hiện lần nữa.
  const optionalPrefilledFields = useMemo(() => {
    const requiredIds = new Set(templateRequiredFields?.map((field) => field.id));
    return templatePrefilledFields.filter((field) => !requiredIds.has(field.id));
  }, [templatePrefilledFields, templateRequiredFields]);
  const selectedShopName = selectedTemplate?.shop_name || "shop";
  const inspectCard = inspectListing && [...reviewCards, ...listingCards].find((card) => card.id === inspectListing.trelloCardId);
  const inspectTemplate = inspectCard ? downloadTemplateFor(inspectCard) : null;

  const displayReviewCards = useMemo(() => {
    const list = [...reviewCards];
    if (reviewSort === "sku_asc") {
      list.sort((a, b) => (a.parsed?.sku || a.name).localeCompare(b.parsed?.sku || b.name));
    } else if (reviewSort === "sku_desc") {
      list.sort((a, b) => (b.parsed?.sku || b.name).localeCompare(a.parsed?.sku || a.name));
    } else if (reviewSort === "name_asc") {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (reviewSort === "name_desc") {
      list.sort((a, b) => b.name.localeCompare(a.name));
    }
    return list;
  }, [reviewCards, reviewSort]);

  const totalReviewPages = Math.max(1, Math.ceil(displayReviewCards.length / reviewPageSize));
  const paginatedReviewCards = useMemo(() => {
    const start = (reviewPage - 1) * reviewPageSize;
    return displayReviewCards.slice(start, start + reviewPageSize);
  }, [displayReviewCards, reviewPage, reviewPageSize]);

  const displayListingCards = useMemo(() => {
    let list = [...listingCards];
    if (listingSearch.trim()) {
      const q = listingSearch.trim().toLowerCase();
      list = list.filter((c) =>
        c.name.toLowerCase().includes(q) ||
        (c.parsed?.sku && c.parsed.sku.toLowerCase().includes(q)) ||
        (c.desc && c.desc.toLowerCase().includes(q))
      );
    }
    if (listingFilter === "has_attachment") {
      list = list.filter((c) => Boolean(c.attachments && c.attachments.length > 0));
    }
    return list;
  }, [listingCards, listingSearch, listingFilter]);

  const totalListingPages = Math.max(1, Math.ceil(displayListingCards.length / listingPageSize));
  const paginatedListingCards = useMemo(() => {
    const start = (listingPage - 1) * listingPageSize;
    return displayListingCards.slice(start, start + listingPageSize);
  }, [displayListingCards, listingPage, listingPageSize]);

  const toggleSelectAllListingCards = () => {
    if (selectedListingCardIds.size === paginatedListingCards.length) {
      setSelectedListingCardIds(new Set());
    } else {
      setSelectedListingCardIds(new Set(paginatedListingCards.map((c) => c.id)));
    }
  };

  useEffect(() => {
    if (!destinationTemplates.length) {
      if (templateId) setTemplateId("");
      return;
    }
    const current = templates.find((template) => template.id === templateId);
    const replacement = current
      ? destinationTemplates.find((template) => template.id === current.id && isTemplateReady(template))
        // Đổi Brand hoặc đổi FBA/FBM: giữ nguyên phôi, chuyển sang template tương ứng.
        || destinationTemplates.find((template) =>
          basePhoiKey(template.phoi_key) === basePhoiKey(current.phoi_key) && isTemplateReady(template),
        ) || destinationTemplates.find((template) => basePhoiKey(template.phoi_key) === basePhoiKey(current.phoi_key))
      : null;
    const readyFirst = destinationTemplates.find(isTemplateReady) || destinationTemplates[0];
    const picked = destinationTemplates.find((template) => template.id === pickedTemplateId);
    const next = picked || ((replacement && isTemplateReady(replacement)) ? replacement : (readyFirst || destinationTemplates[0]));
    if (next && next.id !== templateId) setTemplateId(next.id);
    if (next && next.shop_id !== shopId) setShopId(next.shop_id);
  }, [destinationTemplates, pickedTemplateId, shopId, templateId, templates]);

  const handleAddBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBrandName.trim()) return;
    setAddingBrand(true);
    try {
      const res = await fetch("/api/brands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newBrandName.trim(), guidelines: newBrandGuidelines.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể tạo brand.");
      if (data.brand) {
        setAddedBrands((current) => [data.brand, ...current.filter((brand) => brand.id !== data.brand.id)]);
        chooseBrand(data.brand.id);
      }
      setNewBrandName("");
      setNewBrandGuidelines("");
      setShowAddBrandModal(false);
      setSuccessMsg(`Đã thêm brand "${newBrandName.trim()}" thành công!`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Lỗi thêm brand.");
    } finally {
      setAddingBrand(false);
    }
  };

  const requestTemplateScan = (
    source: File | ListingTemplateSummary,
    fieldValues: Record<string, string> = {},
    clearedFields: string[] = [],
  ) => {
    const edits = { field_values: JSON.stringify(fieldValues), cleared_fields: JSON.stringify(clearedFields) };
    if (!(source instanceof File)) {
      return fetch(`/api/templates/${encodeURIComponent(source.id)}?${new URLSearchParams(edits)}`);
    }
    const formData = new FormData();
    formData.append("template", source);
    formData.append("mode", "scan");
    formData.append("sales_channel", salesChannel ?? "FBA");
    formData.append("include_setup_fields", "true");
    formData.append("show_existing_setup_fields", "true");
    formData.append("field_values", edits.field_values);
    formData.append("cleared_fields", edits.cleared_fields);
    return fetch("/api/templates", { method: "POST", body: formData });
  };

  const changeTemplateField = async (id: string, value: string) => {
    setTemplateFieldValues((current) => ({ ...current, [id]: value }));
    const source = newTemplateFile || pendingTemplateUpdate;
    if (!optionControllers.includes(id) || !source) return;
    const refreshId = ++optionRefreshRef.current;
    const scanId = templateScanRequestRef.current;
    // Chờ gõ xong mới quét, mỗi lần quét là một lượt đọc file Excel.
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (refreshId !== optionRefreshRef.current) return;
    const controllers = optionControllers.map((key) => [key, key === id ? value : templateFieldValues[key] || ""]);
    try {
      const response = await requestTemplateScan(
        source,
        Object.fromEntries(controllers.filter(([, current]) => current.trim())),
        controllers.filter(([, current]) => !current.trim()).map(([key]) => key),
      );
      if (!response.ok) return;
      const options = ((await response.json()).dependent_options || {}) as Record<string, string[]>;
      if (refreshId !== optionRefreshRef.current || scanId !== templateScanRequestRef.current) return;
      setDependentOptions(options);
      // Giá trị không còn trong danh sách mới thì bỏ, để không lưu cỡ "Large" cho Size Class dạng số.
      const selects = [...(templateRequiredFields || []), ...templatePrefilledFields]
        .filter((field) => field.input_type === "select" && options[field.id]?.length);
      setTemplateFieldValues((current) => ({
        ...current,
        ...Object.fromEntries(selects
          .filter((field) => current[field.id] && !options[field.id].includes(current[field.id]))
          .map((field) => [field.id, ""])),
      }));
    } catch {
      // Không lấy được danh sách mới thì giữ danh sách cũ, người dùng vẫn sửa tiếp được.
    }
  };

  /** Quét file mới chọn, hoặc đọc giá trị đang lưu khi mở một template có sẵn để sửa. */
  const scanTemplate = async (source: File | ListingTemplateSummary) => {
    const requestId = ++templateScanRequestRef.current;
    setScanningTemplate(true);
    setTemplateScanError("");
    setTemplateRequiredFields(null);
    setTemplateFieldValues({});
    try {
      const response = await requestTemplateScan(source);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không thể quét các ô bắt buộc trong file.");
      if (requestId !== templateScanRequestRef.current) return;
      const fields = (data.required_fields || []) as ListingTemplateRequiredField[];
      const prefilled = (data.prefilled_fields || []) as ListingTemplatePrefilledField[];
      // File mới: bỏ sẵn dữ liệu riêng của sản phẩm cũ. Template đang lưu: hiện đúng những gì đang có.
      const mergedValues: Record<string, string> = Object.fromEntries(prefilled.map((field) => [
        field.id,
        source instanceof File && !field.keep_by_default ? "" : field.value,
      ]));
      for (const field of fields) {
        const defaultValue = field.default_value || "";
        mergedValues[field.id] = field.input_type === "text"
          ? defaultValue
          : field.options.find((option) => option.localeCompare(defaultValue, undefined, { sensitivity: "accent" }) === 0) || "";
      }
      setTemplateRequiredFields(fields);
      setTemplateFieldValues(mergedValues);

      setTemplatePrefilledFields(prefilled);
      setDependentOptions(data.dependent_options || {});
      setOptionControllers(data.option_controllers || []);
      const themes = (data.variation_themes || []) as string[];
      setVariationThemes(themes);
      // Template FBM mới: bật sẵn parent/child, lúc chạy thẻ vẫn chọn listing lẻ được. Template đang lưu: giữ nguyên lựa chọn cũ.
      const startsNew = source instanceof File && salesChannel === "FBM" && themes.length > 0;
      setTemplateVariation((current) => {
        if (current && themes.includes(current.theme)) return current;
        return startsNew ? { theme: themes[0] } : null;
      });

      if (source instanceof File) {
        // Auto-detect and select brand/store from the scanned template
        if (data.detected_brand?.id) {
          setBrandProfileId(data.detected_brand.id);
          setDetectedTemplateBrand(data.detected_brand.name);
        } else if (data.detected_store_name) {
          const found = localBrands.find(
            (b) => b.name.localeCompare(data.detected_store_name, undefined, { sensitivity: "accent" }) === 0,
          );
          if (found) {
            setBrandProfileId(found.id);
            setDetectedTemplateBrand(found.name);
          } else {
            setDetectedTemplateBrand(data.detected_store_name);
          }
        } else {
          setDetectedTemplateBrand("");
        }

        if (data.detected_shop?.id) {
          setShopId(data.detected_shop.id);
        }
      }
    } catch (scanError) {
      if (requestId !== templateScanRequestRef.current) return;
      setTemplateScanError(scanError instanceof Error ? scanError.message : "Không thể quét file template.");
    } finally {
      if (requestId === templateScanRequestRef.current) setScanningTemplate(false);
    }
  };

  const editsSharedPhoi = !duplicatingTemplate && pendingTemplateUpdate?.metadata?.sales_channel === "FBM";

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandProfileId || !selectedBrandName) {
      setError("Hãy chọn Brand trước khi tải template.");
      return;
    }
    if (!newTemplateFile && !pendingTemplateUpdate) return;
    if (!newTemplatePhoiName.trim()) {
      setError("Hãy nhập Tên Phôi trước khi lưu template.");
      return;
    }
    if (!templateFieldsComplete) {
      setTemplateScanError("Hãy điền đủ các trường bắt buộc được quét từ file Excel.");
      return;
    }
    setAddingTemplate(true);
    setError("");
    try {
      // Ô có sẵn mà không sửa thì không gửi, để giữ nguyên kiểu số/ngày trong Excel.
      const savedValues = new Map(templatePrefilledFields.map((field) => [field.id, field.value]));
      const fieldValues = Object.fromEntries(
        Object.entries(templateFieldValues).filter(([id, value]) => value.trim() && value !== savedValues.get(id)),
      );
      const clearedFields = [...savedValues.keys()].filter((id) => !templateFieldValues[id]?.trim());
      const sharedPhoi = editsSharedPhoi
        ? templateSharedPhoi.split(/[,;\n]/).map((name) => name.trim()).filter(Boolean)
        : null;
      let res: Response;
      if (newTemplateFile) {
        const formData = new FormData();
        formData.append("template", newTemplateFile);
        formData.append("mode", "save");
        formData.append("sales_channel", salesChannel ?? "FBA");
        formData.append("phoi_name", newTemplatePhoiName.trim());
        if (templateVariation) formData.append("variation", JSON.stringify(templateVariation));
        formData.append("field_values", JSON.stringify(fieldValues));
        formData.append("cleared_fields", JSON.stringify(clearedFields));
        if (sharedPhoi) formData.append("shared_phoi", JSON.stringify(sharedPhoi));
        if (brandProfileId) formData.append("brand_profile_id", brandProfileId);
        res = await fetch("/api/templates", { method: "POST", body: formData });
      } else {
        res = await fetch(`/api/templates/${encodeURIComponent(pendingTemplateUpdate!.id)}`, {
          method: duplicatingTemplate ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            field_values: fieldValues,
            cleared_fields: clearedFields,
            variation: templateVariation,
            ...(sharedPhoi ? { shared_phoi: sharedPhoi } : {}),
            ...(duplicatingTemplate
              ? { phoi_name: newTemplatePhoiName.trim(), sales_channel: salesChannel ?? "FBA" }
              : {}),
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        if (data.required_fields && Array.isArray(data.required_fields) && data.required_fields.length > 0) {
          const nextFields = data.required_fields as ListingTemplateRequiredField[];
          setTemplateRequiredFields((current) => [
            ...(current || []),
            ...nextFields.filter((field) => !current?.some((shown) => shown.id === field.id)),
          ]);
        }
        setTemplateScanError(data.error || "Không thể tải lên template.");
        return;
      }
      await fetchTemplateCatalog();
      if (data.brand) {
        setAddedBrands((current) => [data.brand, ...current.filter((b) => b.id !== data.brand.id)]);
        setBrandProfileId(data.brand.id);
      }
      if (data.template) {
        setShopId(data.template.shop_id);
        if (data.template.is_ready !== false && !data.is_blank) {
          setTemplateId(data.template.id);
          // Đang để tự động theo phôi thì giữ tự động; đang chọn tay thì chuyển sang template vừa lưu.
          if (pickedTemplateId && salesChannel) chooseOptions({ templateIds: { [salesChannel]: data.template.id } });
        }
      }
      setNewTemplateFile(null);
      setNewTemplatePhoiName("");
      setPendingTemplateUpdate(null);
      setDuplicatingTemplate(false);
      setTemplateRequiredFields(null);
      setTemplateFieldValues({});
      setTemplateScanError("");
      if (templateFileInputRef.current) templateFileInputRef.current.value = "";
      setShowAddTemplateModal(false);
      setSuccessMsg(`Đã lưu template listing lẻ "${data.template?.name || newTemplatePhoiName}" và có thể sử dụng ngay.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Lỗi lưu template.";
      setTemplateScanError(msg);
      setError(msg);
    } finally {
      setAddingTemplate(false);
    }
  };

  const fetchTemplateCatalog = useCallback(async () => {
    try {
      const templateResponse = await fetch("/api/templates");
      if (!templateResponse.ok) return;
      const templateData = await templateResponse.json();
      const loadedTemplates: ListingTemplateSummary[] = templateData.templates || [];
      setTemplates(loadedTemplates);
      setShopId((previousShopId) => {
        const nextShopId = loadedTemplates.some((template) => template.shop_id === previousShopId)
          ? previousShopId
          : loadedTemplates[0]?.shop_id || "";
        setTemplateId((previousTemplateId) => {
          const previousIsValid = loadedTemplates.some(
            (template) => template.id === previousTemplateId && template.shop_id === nextShopId,
          );
          return previousIsValid
            ? previousTemplateId
            : loadedTemplates.find((template) => template.shop_id === nextShopId)?.id || "";
        });
        return nextShopId;
      });
    } catch (err) {
      console.error(err);
    }
  }, []);

  const selectDestination = (nextTemplateId: string) => {
    if (nextTemplateId === "__ADD_NEW__") {
      openAddTemplateModal();
      return;
    }
    const nextTemplate = templates.find((template) => template.id === nextTemplateId);
    if (nextTemplate && !isTemplateReady(nextTemplate)) {
      setError(`Template "${nextTemplate.name}" chưa được cấu hình đủ các trường bắt buộc. Hãy nạp lại file để hoàn tất.`);
      return;
    }
    setTemplateId(nextTemplate?.id || "");
    setShopId(nextTemplate?.shop_id || "");
    if (nextTemplate && salesChannel) chooseOptions({ templateIds: { [salesChannel]: nextTemplate.id } });
  };

  const openAddTemplateModal = () => {
    templateScanRequestRef.current += 1;
    setScanningTemplate(false);
    setNewTemplateFile(null);
    setNewTemplatePhoiName("");
    setTemplateRequiredFields(null);
    setTemplateFieldValues({});
    setTemplateScanError("");
    if (templateFileInputRef.current) templateFileInputRef.current.value = "";
    setPendingTemplateUpdate(null);
    setTemplateVariation(null);
    setDuplicatingTemplate(false);
    setDetectedTemplateBrand("");
    setShowAddTemplateModal(true);
  };

  const prepareTemplateUpdate = (target: ListingTemplateSummary, mode: "edit" | "replace" | "duplicate" = "edit") => {
    templateScanRequestRef.current += 1;
    setScanningTemplate(false);
    const matchingBrandId = target.brand_profile_id
      || localBrands.find((brand) =>
        brand.name.localeCompare(target.brand_name, undefined, { sensitivity: "accent" }) === 0
      )?.id
      || "";
    if (matchingBrandId) setBrandProfileId(matchingBrandId);
    setPendingTemplateUpdate(target);
    setDuplicatingTemplate(mode === "duplicate");
    setTemplateVariation(target.metadata?.variation ?? null);
    setDetectedTemplateBrand("");
    setNewTemplateFile(null);
    setNewTemplatePhoiName(mode === "duplicate" ? "" : target.phoi_name);
    setTemplateSharedPhoi(sharedPhoiOf(target).join(", "));
    setTemplateRequiredFields(null);
    setTemplateFieldValues({});
    setTemplateScanError("");
    if (templateFileInputRef.current) templateFileInputRef.current.value = "";
    if (mode === "replace") {
      templateFileInputRef.current?.click();
      return;
    }
    if (mode === "duplicate") requestAnimationFrame(() => document.getElementById("new-template-phoi-name")?.focus());
    void scanTemplate(target);
  };

  /** Mở form template đang chọn với parent/child bật sẵn. */
  const enableVariations = (target: ListingTemplateSummary) => {
    setShowAddTemplateModal(true);
    prepareTemplateUpdate(target, "edit");
    // Quét xong mà template không có kiểu COLOR thì scanTemplate tự bỏ chọn.
    setTemplateVariation({ theme: "COLOR" });
  };

  const loadCards = useCallback(
    async (bId: string) => {
      if (!extractTrelloBoardId(bId)) {
        setShowConfig(true);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const res = await fetch("/api/trello/cards");
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Không thể tải thẻ Trello.");
        setReviewList(data.internalReviewList);
        setListingList(data.listingList);
        setBoardLists(data.lists || []);
        setReviewCards(data.reviewCards || []);
        setListingCards(data.listingCards || []);
        setSelectedCardIds(new Set());
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Đã xảy ra lỗi khi tải Trello.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/trello/config");
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.savedBoards)) setSavedBoards(data.savedBoards);
        const finalBoardId = extractTrelloBoardId(data.boardId || "");
        if (finalBoardId) setBoardId(finalBoardId);
        setListingSourceListId(data.listingSourceListId || "");
        setListingTargetListId(data.listingTargetListId || "");
        setMockupSourceListId(data.mockupSourceListId || "");
        setMockupTargetListId(data.mockupTargetListId || "");

        const activeFlowConfigured = activeTab === "listing"
          ? Boolean(data.listingSourceListId && data.listingTargetListId)
          : Boolean(data.mockupSourceListId && data.mockupTargetListId);

        if (finalBoardId && activeTab === "mockups") {
          const listsResponse = await fetch("/api/trello/config?action=get-lists");
          const listsPayload = await listsResponse.json();
          if (listsResponse.ok) setBoardLists(listsPayload.lists || []);
        }

        if (data.configured && finalBoardId && activeFlowConfigured) {
          setShowConfig(false);
          if (activeTab === "listing") await loadCards(finalBoardId);
        } else {
          setShowConfig(true);
        }
      }
    } catch (err) {
      console.error(err);
    }
  }, [activeTab, loadCards]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const legacyKey of [
        "trello_api_key",
        "trello_token",
        "trello_board_id",
        "trello_review_list_name",
        "trello_listing_list_name",
      ]) {
        localStorage.removeItem(legacyKey);
      }
      void fetchTemplateCatalog();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchTemplateCatalog]);

  useEffect(() => {
    setError("");
    setSuccessMsg("");
    const timer = window.setTimeout(() => void fetchConfig(), 0);
    return () => window.clearTimeout(timer);
  }, [fetchConfig]);

  useEffect(() => () => {
    batchAbortControllerRef.current?.abort();
    for (const controller of listingAbortControllersRef.current.values()) {
      controller.abort();
    }
    listingAbortControllersRef.current.clear();
  }, []);

  const inspectBoard = async () => {
    const cleanId = extractTrelloBoardId(boardId);
    if (!cleanId) {
      setError("Vui lòng nhập Board ID hoặc URL Trello Board.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/trello/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "inspect-board", boardId: cleanId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể kết nối Trello.");
      setBoardId(data.boardId);
      setBoardLists(data.lists || []);
      const existing = data.existingBoard as {
        listingSourceListId?: string;
        listingTargetListId?: string;
        mockupSourceListId?: string;
        mockupTargetListId?: string;
      } | null | undefined;
      if (activeTab === "listing") {
        setListingSourceListId(existing?.listingSourceListId || "");
        setListingTargetListId(existing?.listingTargetListId || "");
      } else {
        setMockupSourceListId(existing?.mockupSourceListId || "");
        setMockupTargetListId(existing?.mockupTargetListId || "");
      }
      setSuccessMsg(`Board hợp lệ${data.boardName ? ` (${data.boardName})` : ""}. Hãy chọn hai cột cho ${activeTab === "listing" ? "Listing" : "Mockup"}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Lỗi kết nối Trello.");
    } finally {
      setLoading(false);
    }
  };

  const saveWorkflowConfig = async () => {
    const cleanId = extractTrelloBoardId(boardId);
    const sourceListId = activeTab === "listing" ? listingSourceListId : mockupSourceListId;
    const targetListId = activeTab === "listing" ? listingTargetListId : mockupTargetListId;
    if (!cleanId || !sourceListId || !targetListId) {
      setError(`Vui lòng chọn cột đầu và cột đích cho ${activeTab === "listing" ? "Listing" : "Mockup"}.`);
      return;
    }
    if (sourceListId === targetListId) {
      setError("Cột đầu và cột đích phải khác nhau.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/trello/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activeTab === "listing"
          ? {
            action: "save-listing-settings",
            boardId: cleanId,
            listingSourceListId,
            listingTargetListId,
          }
          : {
            action: "save-mockup-settings",
            boardId: cleanId,
            mockupSourceListId,
            mockupTargetListId,
          }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể lưu cấu hình Trello.");
      if (Array.isArray(data.savedBoards)) setSavedBoards(data.savedBoards);
      setListingSourceListId(data.listingSourceListId || "");
      setListingTargetListId(data.listingTargetListId || "");
      setMockupSourceListId(data.mockupSourceListId || "");
      setMockupTargetListId(data.mockupTargetListId || "");
      setSuccessMsg(`Đã lưu hai cột ${activeTab === "listing" ? "Listing" : "Mockup"} (đồng bộ cho cả team).`);
      setShowConfig(false);
      if (activeTab === "listing") await loadCards(data.boardId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Lỗi lưu cấu hình Trello.");
    } finally {
      setLoading(false);
    }
  };

  const selectSavedBoard = async (targetBoardId: string) => {
    const cleanId = extractTrelloBoardId(targetBoardId);
    if (!cleanId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/trello/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "select-board", boardId: cleanId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể chuyển bảng Trello.");
      if (Array.isArray(data.savedBoards)) setSavedBoards(data.savedBoards);
      setBoardId(data.boardId || cleanId);
      setBoardLists(data.lists || []);
      setListingSourceListId(data.listingSourceListId || "");
      setListingTargetListId(data.listingTargetListId || "");
      setMockupSourceListId(data.mockupSourceListId || "");
      setMockupTargetListId(data.mockupTargetListId || "");
      const activeFlowConfigured = activeTab === "listing"
        ? Boolean(data.listingSourceListId && data.listingTargetListId)
        : Boolean(data.mockupSourceListId && data.mockupTargetListId);
      if (activeFlowConfigured) {
        setShowConfig(false);
        onCloseConfigModal?.();
        if (activeTab === "listing") await loadCards(data.boardId || cleanId);
      } else {
        setShowConfig(true);
        setSuccessMsg(`Đã chọn bảng. Hãy chọn hai cột cho ${activeTab === "listing" ? "Listing" : "Mockup"}.`);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Lỗi chuyển bảng Trello.");
    } finally {
      setLoading(false);
    }
  };

  const deleteSavedBoard = async (targetBoardId: string) => {
    const cleanId = extractTrelloBoardId(targetBoardId);
    if (!cleanId) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/trello/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete-board", boardId: cleanId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể xóa bảng Trello.");
      if (Array.isArray(data.savedBoards)) setSavedBoards(data.savedBoards);
      const nextBoardId = extractTrelloBoardId(data.boardId || "");
      setBoardId(nextBoardId);
      setListingSourceListId(data.listingSourceListId || "");
      setListingTargetListId(data.listingTargetListId || "");
      setMockupSourceListId(data.mockupSourceListId || "");
      setMockupTargetListId(data.mockupTargetListId || "");
      if (nextBoardId && activeTab === "listing" && data.listingSourceListId && data.listingTargetListId) {
        await loadCards(nextBoardId);
      } else if (!nextBoardId) {
        setBoardLists([]);
        setReviewCards([]);
        setListingCards([]);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Lỗi xóa bảng Trello.");
    } finally {
      setLoading(false);
    }
  };

  const cancelCardListing = useCallback((cardId: string) => {
    listingAbortControllersRef.current.get(cardId)?.abort();
  }, []);

  const runCardListing = async (card: TrelloCard, openWhenReady: boolean) => {
    if (!brandProfileId || !selectedBrandName) {
      throw new Error("Hãy chọn Brand trước khi tạo listing.");
    }
    if (!shopId || !templateId) {
      throw new Error(`Hãy tải blank template của ${selectedBrandName} trước khi tạo listing.`);
    }
    const cardTemplate = templateFor(card);
    if (!cardTemplate) throw new Error(unknownPhoiMessage([card]));
    listingAbortControllersRef.current.get(card.id)?.abort();
    const abortController = new AbortController();
    listingAbortControllersRef.current.set(card.id, abortController);
    setProcessingCardIds((current) => new Set(current).add(card.id));
    setCardProcessProgress((current) => ({
      ...current,
      [card.id]: {
        message: "Đang bắt đầu xử lý thẻ...",
        progress: 1,
        status: "running",
        timings: {},
      },
    }));
    let readyListing: StoredListing | null = null;
    let warning = "";

    try {
      const res = await fetch("/api/trello/process-card", {
        method: "POST",
        signal: abortController.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson",
        },
        body: JSON.stringify({
          cardId: card.id,
          brandProfileId: brandProfileId || undefined,
          marketplace,
          shopId: cardTemplate.shop_id,
          templateId: cardTemplate.id,
          salesChannel: salesChannel ?? undefined,
          model: selectedModel,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || "Lỗi tạo Listing.");
      }

      await readNdjsonStream<TrelloListingStreamEvent>(res, (event) => {
        if (event.type === "error") throw new Error(event.message);

        if (event.type === "progress") {
          setCardProcessProgress((current) => ({
            ...current,
            [card.id]: {
              message: event.message,
              progress: event.progress,
              status: "running",
              timings: event.timings_ms,
            },
          }));
          return;
        }

        if (event.type === "listing_ready") {
          readyListing = event.listing;
          setCardProcessProgress((current) => ({
            ...current,
            [card.id]: {
              message: event.message,
              progress: event.progress,
              status: "listing_ready",
              timings: event.timings_ms,
            },
          }));
          onListingCreated?.(event.listing);
          if (openWhenReady) {
            setInspectListing({ ...event.listing, trelloCardId: event.card_id });
            setSuccessMsg(`Listing của SKU ${event.sku} đã sẵn sàng. Excel và Trello đang hoàn tất nền.`);
          }
          return;
        }

        if (event.type === "warning") {
          warning = event.message;
          setCardProcessProgress((current) => ({
            ...current,
            [card.id]: {
              message: event.message,
              progress: current[card.id]?.progress || 84,
              status: "warning",
              timings: event.timings_ms,
            },
          }));
          return;
        }

        setCardProcessProgress((current) => ({
          ...current,
          [card.id]: {
            message: warning || event.message,
            progress: 100,
            status: warning ? "warning" : "complete",
            timings: event.timings_ms,
          },
        }));
      });

      if (!readyListing) throw new Error("Server kết thúc nhưng chưa trả về listing.");
      return { listing: readyListing, warning };
    } catch (requestError) {
      const cancelled = abortController.signal.aborted;
      setCardProcessProgress((current) => ({
        ...current,
        [card.id]: {
          message: cancelled
            ? "Đã ngắt quá trình tạo Listing."
            : requestError instanceof Error ? requestError.message : "Không thể tạo listing.",
          progress: current[card.id]?.progress || 0,
          status: cancelled ? "cancelled" : "error",
          timings: current[card.id]?.timings || {},
        },
      }));
      throw requestError;
    } finally {
      if (listingAbortControllersRef.current.get(card.id) === abortController) {
        listingAbortControllersRef.current.delete(card.id);
      }
      setProcessingCardIds((current) => {
        const next = new Set(current);
        next.delete(card.id);
        return next;
      });
    }
  };

  const processCardToListing = async (card: TrelloCard) => {
    if (!acceptsPickedTemplate([card])) return;
    setError("");
    setSuccessMsg("");
    try {
      const completed = await runCardListing(card, true);
      setSuccessMsg(completed.warning
        ? `SKU ${card.parsed?.sku || card.name}: ${completed.warning}`
        : `Đã tạo listing cho SKU ${card.parsed?.sku || card.name}. Bấm "Tải Excel" ở cột đích để lấy file.`);

      await loadCards(boardId);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setSuccessMsg(`Đã ngắt tạo Listing cho ${card.parsed?.sku || card.name}.`);
      } else {
        setError(err instanceof Error ? err.message : "Đã xảy ra lỗi khi tạo Listing từ thẻ Trello.");
      }
    }
  };

  const handleDeleteBrand = async (targetId?: string) => {
    const idToDelete = targetId || brandProfileId;
    if (!idToDelete) return;
    const brandObj = localBrands.find((b) => b.id === idToDelete);
    const brandName = brandObj ? brandObj.name : "này";
    if (!confirm(`Bạn có chắc chắn muốn xóa brand "${brandName}" không?`)) return;
    try {
      const res = await fetch(`/api/brands?id=${idToDelete}`, { method: "DELETE" });
      if (res.ok) {
        setAddedBrands((current) => current.filter((brand) => brand.id !== idToDelete));
        setDeletedBrandIds((current) => new Set(current).add(idToDelete));
        if (brandProfileId === idToDelete) setBrandProfileId("");
        setSuccessMsg(`Đã xóa brand "${brandName}" thành công.`);
        setError("");
      } else {
        setError("Không thể xóa brand.");
      }
    } catch {
      setError("Lỗi khi xóa brand.");
    }
  };

  const handleDeleteTemplate = async (target: ListingTemplateSummary) => {
    if (!confirm(`Xóa blank "${target.name}"? Sau đó ${selectedBrandName} sẽ không thể xuất phôi này cho tới khi tải blank mới.`)) return;
    try {
      const response = await fetch(`/api/templates?id=${target.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || "Không thể xóa template.");
      await fetchTemplateCatalog();
      setSuccessMsg(`Đã xóa template "${target.name}".`);
      setError("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Không thể xóa template.");
    }
  };

  const toggleSelectCard = (cardId: string) => {
    const next = new Set(selectedCardIds);
    if (next.has(cardId)) {
      next.delete(cardId);
    } else {
      next.add(cardId);
    }
    setSelectedCardIds(next);
  };

  const toggleSelectAll = () => {
    if (selectedCardIds.size === reviewCards.length) {
      setSelectedCardIds(new Set());
    } else {
      setSelectedCardIds(new Set(reviewCards.map((c) => c.id)));
    }
  };

  const submitListingBatch = async (cardsToProcess: TrelloCard[], parent: ParentChoice) => {
    if (cardsToProcess.length === 0) return;
    if (!brandProfileId || !selectedBrandName) {
      setError("Hãy chọn Brand trước khi tạo listing.");
      return;
    }
    if (!shopId || !templateId) {
      setError(`Hãy tải blank template của ${selectedBrandName} trước khi tạo listing.`);
      return;
    }

    const { groups, unmatched } = autoTemplate
      ? groupCardsByTemplate(cardsToProcess, destinationTemplates)
      : { groups: selectedTemplate ? [{ template: selectedTemplate, cards: cardsToProcess }] : [], unmatched: [] };
    if (unmatched.length) {
      setError(unknownPhoiMessage(unmatched));
      return;
    }
    if (parent.mode === "existing" && groups.length > 1) {
      setError(`Các thẻ đang chọn thuộc ${groups.length} phôi khác nhau nên không gắn chung vào một parent được. Hãy chọn thẻ của một phôi.`);
      return;
    }

    if (!acceptsPickedTemplate(cardsToProcess)) return;

    setSubmittingBatch(true);
    setError("");
    setSuccessMsg("");

    const submitted = new Set<string>();
    try {
      // Một lần bấm là một batch, mỗi thẻ mang template của phôi mình. Batch gắn với một shop nên khác shop thì tách.
      const byShop = new Map<string, typeof groups>();
      for (const group of groups) byShop.set(group.template.shop_id, [...(byShop.get(group.template.shop_id) ?? []), group]);
      for (const shopGroups of byShop.values()) {
        const [{ template }] = shopGroups;
        const cards = shopGroups.flatMap((group) => group.cards);
        const phoiNames = shopGroups.map((group) => group.template.phoi_name).join(", ");
        const res = await fetch("/api/trello/batch-jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cards: shopGroups.flatMap((group) => group.cards.map((card) => ({ id: card.id, name: card.name, templateId: group.template.id }))),
            shopId: template.shop_id,
            shopName: template.shop_name || "Shop",
            templateId: template.id,
            templateName: shopGroups.length > 1
              ? `${shopGroups.length} phôi: ${phoiNames.length > 80 ? `${phoiNames.slice(0, 80)}…` : phoiNames}`
              : template.name,
            brandProfileId: brandProfileId || undefined,
            brandName: selectedBrandName || undefined,
            marketplace,
            salesChannel: salesChannel ?? undefined,
            parentSku: batchHasVariations && parent.mode === "existing" ? parent.sku.trim() : undefined,
            variationMode: batchHasVariations && (parent.mode === "single" || parent.mode === "merged") ? parent.mode : undefined,
            model: selectedModel,
            concurrency: cards.length > 4 ? 4 : 2,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; batchId?: string };
        if (!res.ok || !data.success) {
          throw new Error(data.error || "Không thể khởi tạo batch listing.");
        }
        cards.forEach((card) => submitted.add(card.id));
      }

      // Batch sau thường thuộc parent khác, không giữ lại parent vừa nhập.
      setBatchParentEdit(null);
      setRelistParentEdit(null);
      setSuccessMsg(
        `🚀 Đã khởi tạo Batch Listing (${cardsToProcess.length} thẻ${groups.length > 1 ? `, ${groups.length} phôi, mỗi phôi một file` : ""}) chạy ngầm trên server! Bạn có thể thoải mái chuyển sang các tab khác (Accounting, PPC...) hoặc đóng tab, thanh tiến độ ở trên cùng sẽ cập nhật tự động.`
      );
    } catch (err) {
      console.error("Lỗi khởi tạo batch job:", err);
      setError(err instanceof Error ? err.message : "Lỗi khởi tạo batch job.");
    } finally {
      // Bỏ chọn các thẻ đã gửi, kể cả khi phôi sau bị lỗi, để bấm lại không tạo trùng.
      if (submitted.size) {
        const withoutSubmitted = (current: Set<string>) => new Set([...current].filter((id) => !submitted.has(id)));
        setSelectedCardIds(withoutSubmitted);
        setSelectedListingCardIds(withoutSubmitted);
        // Kích hoạt thanh GlobalListingBatchBar ngay lập tức
        window.dispatchEvent(new CustomEvent("batch-job-updated"));
      }
      setSubmittingBatch(false);
    }
  };

  const cancelBatchListings = () => {
    batchAbortControllerRef.current?.abort();
    for (const controller of listingAbortControllersRef.current.values()) {
      controller.abort();
    }
    setSuccessMsg("Đang ngắt các Listing trong Batch...");
  };

  const copyListingText = async (listing: StoredListing) => {
    const c = listing.current_listing;
    const text = [
      `TITLE: ${c.title}`,
      "",
      ...c.bullet_points.map((b, i) => `BULLET ${i + 1}: ${b}`),
      "",
      `DESCRIPTION:\n${c.description}`,
      "",
      `GENERIC KEYWORDS:\n${c.backend_search_terms}`,
    ].join("\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const activeProgressCards = reviewCards
    .filter((card) => processingCardIds.has(card.id))
    .map((card) => ({ card, progress: cardProcessProgress[card.id] }))
    .filter((item): item is { card: TrelloCard; progress: CardProcessProgress } => Boolean(item.progress));

  return (
    <div className={`relative flex h-full w-full flex-col bg-slate-50/60 text-slate-800 font-sans ${activeTab === "listing" ? "listing-readable" : ""}`}>
      {/* Prominent Header Control Cards Panel - Only for Listing tab */}
      {activeTab === "listing" && (
        <div className="flex flex-col border-b border-slate-200/80 bg-white px-3 sm:px-6 py-3 sm:py-4 shadow-2xs gap-3 sm:gap-4 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            {/* Title Section */}
            <div className="flex items-center gap-2.5 sm:gap-3.5">
              <div className="flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm shadow-indigo-500/25 shrink-0">
                <KanbanIcon className="h-5 w-5 sm:h-6 sm:w-6" weight="duotone" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight">Bảng Trello Kanban</h2>
              </div>
            </div>

            {/* Control Cards Row */}
            <div className="relative flex flex-wrap items-center gap-2 sm:gap-3 max-w-full">
              {/* Backdrop to close dropdown on outside click */}
              {openDropdown && (
                <div
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setOpenDropdown(null)}
                />
              )}

              {/* FBA / FBM: mở sẵn theo team kế toán, đổi lại được */}
              {activeTab === "listing" && (
                <div role="radiogroup" aria-label="Kênh bán" className="flex h-11 items-center rounded-2xl border border-slate-200/80 bg-slate-100 p-1">
                  {(["FBA", "FBM"] as const).map((channel) => (
                    <button
                      key={channel}
                      type="button"
                      role="radio"
                      aria-checked={salesChannel === channel}
                      disabled={!salesChannel}
                      onClick={() => chooseSalesChannel(channel)}
                      className={`h-full rounded-xl px-3.5 text-xs font-bold transition-colors duration-150 cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                        salesChannel === channel ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {channel}
                    </button>
                  ))}
                </div>
              )}

              {/* AI Model Card Dropdown */}
              <div className="relative z-40">
                <button
                  type="button"
                  data-tour="lst-model-dropdown"
                  data-tour-safe
                  onClick={() => setOpenDropdown((prev) => (prev === "model" ? null : "model"))}
                  className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-all duration-150 cursor-pointer shadow-2xs ${openDropdown === "model"
                    ? "border-purple-400 bg-white ring-2 ring-purple-100 shadow-xs"
                    : "border-slate-200/80 bg-slate-50/90 hover:border-purple-300 hover:bg-white hover:shadow-xs"
                    }`}
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-purple-100 text-purple-700 shrink-0">
                    <SparkleIcon className="h-4 w-4" weight="fill" />
                  </div>
                  <div className="min-w-0 pr-1">
                    <label className="block text-[9px] font-extrabold text-slate-400 uppercase tracking-wider">AI MODEL</label>
                    <div className="flex items-center gap-1 text-xs font-bold text-slate-900">
                      <span className="truncate max-w-[160px]">
                        {AI_MODEL_OPTIONS.find((m) => m.value === selectedModel)?.icon}{" "}
                        {AI_MODEL_OPTIONS.find((m) => m.value === selectedModel)?.label || selectedModel}
                      </span>
                      <CaretDownIcon
                        className={`h-3 w-3 text-slate-400 transition-transform duration-200 ${openDropdown === "model" ? "rotate-180 text-purple-600" : ""
                          }`}
                        weight="bold"
                      />
                    </div>
                  </div>
                </button>

                {openDropdown === "model" && (
                  <div className="absolute left-0 top-full mt-2 w-72 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150 z-50">
                    <div className="px-3 py-1.5 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                      Chọn Model AI
                    </div>
                    <div className="mt-1 space-y-0.5 max-h-64 overflow-y-auto thin-scrollbar">
                      {AI_MODEL_OPTIONS.map((item) => {
                        const active = item.value === selectedModel;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            onClick={() => {
                              chooseOptions({ model: item.value });
                              setOpenDropdown(null);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${active
                              ? "bg-purple-50 text-purple-900 font-extrabold"
                              : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                              }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm">{item.icon}</span>
                              <div className="min-w-0">
                                <div className="truncate">{item.label}</div>
                                <span className="text-[10px] font-medium text-slate-400">{item.tag}</span>
                              </div>
                            </div>
                            {active && <CheckIcon className="h-4 w-4 text-purple-600 shrink-0" weight="bold" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Brand Card Dropdown */}
              <div className="relative z-40">
                <div
                  className={`flex items-center rounded-2xl border pr-2 transition-all duration-150 shadow-2xs ${openDropdown === "brand"
                    ? "border-blue-400 bg-white ring-2 ring-blue-100 shadow-xs"
                    : "border-slate-200/80 bg-slate-50/90 hover:border-blue-300 hover:bg-white hover:shadow-xs"
                    }`}
                >
                  <button
                    type="button"
                    data-tour="lst-brand-dropdown"
                    data-tour-safe
                    onClick={() => setOpenDropdown((prev) => (prev === "brand" ? null : "brand"))}
                    className="flex items-center gap-2.5 rounded-2xl py-2 pl-3.5 pr-2 text-left cursor-pointer"
                  >
                    <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-blue-100 text-blue-700 shrink-0">
                      <TagIcon className="h-4 w-4" weight="bold" />
                    </div>
                    <div className="min-w-0 pr-1">
                      <label className="block text-[9px] font-extrabold text-slate-400 uppercase tracking-wider">BRAND</label>
                      <div className="flex items-center gap-1 text-xs font-bold text-slate-900">
                        <span className="truncate max-w-[130px]">
                          {localBrands.find((b) => b.id === brandProfileId)?.name || "Chọn Brand..."}
                        </span>
                        <CaretDownIcon
                          className={`h-3 w-3 text-slate-400 transition-transform duration-200 ${openDropdown === "brand" ? "rotate-180 text-blue-600" : ""
                            }`}
                          weight="bold"
                        />
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tour="lst-btn-add-brand"
                    data-tour-safe
                    onClick={() => setShowAddBrandModal(true)}
                    aria-label="Thêm brand mới"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-sm font-black text-blue-700 transition hover:bg-blue-200 cursor-pointer"
                    title="Thêm brand mới"
                  >
                    +
                  </button>
                </div>

                {openDropdown === "brand" && (
                  <div className="absolute left-0 top-full mt-2 w-64 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150 z-50">
                    <div className="px-3 py-1.5 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                      Brand
                    </div>
                    <div className="mt-1 space-y-0.5 max-h-56 overflow-y-auto thin-scrollbar">
                      <button
                        type="button"
                        onClick={() => {
                          chooseBrand("");
                          setOpenDropdown(null);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${!brandProfileId
                          ? "bg-blue-50 text-blue-900 font-extrabold"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                          }`}
                      >
                        <span>Không chọn brand</span>
                        {!brandProfileId && <CheckIcon className="h-4 w-4 text-blue-600" weight="bold" />}
                      </button>
                      {localBrands.map((b) => {
                        const active = b.id === brandProfileId;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              chooseBrand(b.id);
                              setOpenDropdown(null);
                            }}
                            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${active
                              ? "bg-blue-50 text-blue-900 font-extrabold"
                              : "text-slate-800 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                              }`}
                          >
                            <span className="truncate">{b.name}</span>
                            {active && <CheckIcon className="h-4 w-4 text-blue-600 shrink-0" weight="bold" />}
                          </button>
                        );
                      })}
                    </div>
                    <div className="mt-1 border-t border-slate-100 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddBrandModal(true);
                          setOpenDropdown(null);
                        }}
                        className="flex w-full items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-indigo-600 hover:bg-indigo-50 transition cursor-pointer"
                      >
                        <span>+ Thêm brand mới...</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Template Card Dropdown */}
              <div className="relative z-40">
                {(() => {
                  const readyTemplates = destinationTemplates.filter(isTemplateReady);
                  const blankTemplates = destinationTemplates.filter((t) => !isTemplateReady(t));
                  const isCurrentReady = isTemplateReady(selectedTemplate);

                  return (
                    <>
                      <div
                        className={`flex items-center rounded-2xl border pr-2 transition-all duration-150 shadow-2xs ${
                            openDropdown === "template"
                              ? isCurrentReady
                                ? "border-emerald-400 bg-white ring-2 ring-emerald-100 shadow-xs"
                                : "border-amber-400 bg-white ring-2 ring-amber-100 shadow-xs"
                              : isCurrentReady
                                ? "border-emerald-200/80 bg-emerald-50/60 hover:border-emerald-400 hover:bg-emerald-50/90 hover:shadow-xs"
                                : destinationTemplates.length > 0
                                  ? "border-amber-300 bg-amber-50/80 hover:border-amber-400 hover:bg-amber-100/90 hover:shadow-xs"
                                  : "border-slate-200 bg-slate-50/80 hover:border-slate-300 hover:bg-slate-100/90"
                        }`}
                      >
                        <button
                          type="button"
                          data-tour="lst-template-dropdown"
                          data-tour-safe
                          onClick={() => setOpenDropdown((prev) => (prev === "template" ? null : "template"))}
                          className="flex items-center gap-2.5 rounded-2xl py-2 pl-3.5 pr-2 text-left cursor-pointer"
                        >
                          <div className={`flex h-7 w-7 items-center justify-center rounded-xl shrink-0 ${
                            isCurrentReady
                              ? "bg-emerald-200/80 text-emerald-800"
                              : destinationTemplates.length > 0
                                ? "bg-amber-200/80 text-amber-800"
                                : "bg-slate-200 text-slate-700"
                          }`}>
                            {isCurrentReady ? (
                              <StorefrontIcon className="h-4 w-4" weight="bold" />
                            ) : (
                              <WarningCircleIcon className="h-4 w-4 text-amber-800" weight="fill" />
                            )}
                          </div>
                          <div className="min-w-0 pr-1">
                            <div className="flex items-center gap-1.5">
                              <label className={`block text-[9px] font-extrabold uppercase tracking-wider ${
                                isCurrentReady ? "text-emerald-800" : destinationTemplates.length > 0 ? "text-amber-800" : "text-slate-600"
                              }`}>TEMPLATE</label>
                              {isCurrentReady ? (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[8px] font-black bg-emerald-100 text-emerald-800">
                                  Sẵn sàng
                                </span>
                              ) : destinationTemplates.length > 0 ? (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[8px] font-black bg-amber-200 text-amber-900">
                                  Cần cấu hình
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1 text-xs font-bold text-slate-900">
                              <span className="truncate max-w-[170px]">
                                {autoTemplate ? "Tự động theo phôi" : selectedTemplate?.name || (destinationTemplates.length === 0 ? "Chưa có template" : "Chọn template...")}
                              </span>
                              <CaretDownIcon
                                className={`h-3 w-3 ${isCurrentReady ? "text-emerald-700" : "text-amber-700"} transition-transform duration-200 ${
                                  openDropdown === "template" ? "rotate-180" : ""
                                }`}
                                weight="bold"
                              />
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          data-tour="lst-btn-add-template"
                          data-tour-safe
                          onClick={openAddTemplateModal}
                          aria-label="Quản lý và thêm template"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-sm font-black text-emerald-900 transition hover:bg-emerald-200 cursor-pointer"
                          title="Quản lý và thêm template"
                        >
                          +
                        </button>
                      </div>

                      {openDropdown === "template" && (
                        <div className="absolute left-0 top-full mt-2 w-80 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150 z-50">
                          <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                            <span>Template</span>
                            <span>{selectedBrandName || "Chưa chọn Brand"}</span>
                          </div>
                          <div className="mt-1 space-y-1 max-h-64 overflow-y-auto thin-scrollbar p-0.5">
                            {destinationTemplates.length === 0 ? (
                              <div className="px-3 py-3 text-center text-xs text-slate-400 italic">
                                Chưa có template nào cho {selectedBrandName || "Brand này"}.
                              </div>
                            ) : (
                              <>
                                {autoTemplateAvailable && (
                                  <button
                                    type="button"
                                    title="Mỗi thẻ dùng template của phôi ghi ở nhãn Trello, thiếu nhãn thì theo ký hiệu đầu SKU"
                                    onClick={() => {
                                      chooseOptions({ templateIds: { FBM: "auto" } });
                                      setOpenDropdown(null);
                                    }}
                                    className={`mb-1 flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition ${
                                      autoTemplate
                                        ? "border border-emerald-300 bg-emerald-50 font-extrabold text-emerald-900"
                                        : "font-semibold text-slate-800 hover:bg-slate-50"
                                    }`}
                                  >
                                    <span>Tự động theo phôi trên thẻ</span>
                                    {autoTemplate && <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" weight="bold" />}
                                  </button>
                                )}
                                {/* Sẵn sàng - Đánh dấu xanh */}
                                {readyTemplates.length > 0 && (
                                  <div>
                                    <div className="px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-emerald-800 bg-emerald-50/80 rounded-md mb-1">
                                      Sẵn sàng ({readyTemplates.length})
                                    </div>
                                    {readyTemplates.map((t) => {
                                      const active = !autoTemplate && t.id === templateId;
                                      return (
                                        <button
                                          key={t.id}
                                          type="button"
                                          onClick={() => {
                                            selectDestination(t.id);
                                            setOpenDropdown(null);
                                          }}
                                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer my-0.5 ${
                                            active
                                              ? "bg-emerald-50 text-emerald-900 font-extrabold border border-emerald-300"
                                              : "text-slate-800 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                                          }`}
                                        >
                                          <div className="flex items-center gap-2 min-w-0 pr-2">
                                            <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                                            <span className="truncate">{t.name}</span>
                                          </div>
                                          {active ? (
                                            <CheckIcon className="h-4 w-4 text-emerald-600 shrink-0" weight="bold" />
                                          ) : (
                                            <span className="rounded bg-emerald-100/70 px-1.5 py-0.2 text-[8px] font-bold text-emerald-800 shrink-0">
                                              Dùng
                                            </span>
                                          )}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* File chưa được cấu hình đủ trường bắt buộc */}
                                {blankTemplates.length > 0 && (
                                  <div className="mt-1.5">
                                    <div className="px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-900 bg-amber-100/80 rounded-md mb-1">
                                      Chưa cấu hình ({blankTemplates.length})
                                    </div>
                                    {blankTemplates.map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => {
                                          setError(`Template "${t.name}" chưa có đủ giá trị cho các trường bắt buộc. Hãy nạp lại để cấu hình.`);
                                          openAddTemplateModal();
                                          setOpenDropdown(null);
                                        }}
                                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs bg-amber-50/50 border border-amber-200/90 hover:bg-amber-100/50 text-slate-800 transition cursor-pointer my-1 group"
                                        title="Chưa đủ trường bắt buộc. Bấm để nạp lại."
                                      >
                                        <div className="min-w-0 pr-2">
                                          <div className="flex items-center gap-1.5">
                                            <WarningCircleIcon className="h-3.5 w-3.5 text-amber-600 shrink-0" weight="fill" />
                                            <p className="font-bold text-slate-900 truncate">{t.name}</p>
                                          </div>
                                          <p className="text-[10px] text-amber-800 mt-0.5">Cần cấu hình trường bắt buộc</p>
                                        </div>
                                        <span className="shrink-0 rounded-lg bg-amber-200/80 px-2 py-0.5 text-[9px] font-black text-amber-950 group-hover:bg-amber-300">
                                          Cấu hình
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                          <div className="mt-1 border-t border-slate-100 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                openAddTemplateModal();
                                setOpenDropdown(null);
                              }}
                              className="flex w-full items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 transition cursor-pointer"
                            >
                              <span>+ Thêm template...</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* Batch History & ZIP Button */}
              <button
                type="button"
                data-tour="lst-btn-batch-history"
                data-tour-safe
                onClick={() => {
                  void fetchBatchHistory();
                  setShowBatchHistoryModal(true);
                }}
                className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 transition duration-150 cursor-pointer"
                title="Xem lịch sử các đợt chạy Batch Listing & Tải file ZIP trọn gói"
              >
                <ClockCounterClockwiseIcon className="h-4 w-4 text-emerald-600" weight="bold" />
                <span>Lịch Sử Batch</span>
                {mounted && batchHistory.length > 0 && (
                  <span className="flex h-5 min-w-[20px] px-1 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-black text-emerald-800">
                    {batchHistory.length}
                  </span>
                )}
              </button>

              <ListingBannedPhrasesButton />

              {savedBoards.length > 0 && (
                <select
                  aria-label="Chọn bảng Trello đã lưu"
                  value={boardId}
                  disabled={loading}
                  onChange={(e) => {
                    if (e.target.value) void selectSavedBoard(e.target.value);
                  }}
                  className="h-10 max-w-[200px] rounded-2xl border border-slate-200/80 bg-white px-3 text-xs font-bold text-slate-700 shadow-2xs hover:border-indigo-300 focus:border-indigo-500 outline-none cursor-pointer disabled:opacity-60"
                  title="Chuyển nhanh giữa các bảng Trello đã lưu của team"
                >
                  {!savedBoards.some((b) => b.boardId === boardId) && boardId && (
                    <option value={boardId}>Bảng hiện tại ({boardId})</option>
                  )}
                  {savedBoards.map((b) => (
                    <option key={b.boardId} value={b.boardId}>
                      {b.boardName || b.boardId}
                    </option>
                  ))}
                </select>
              )}

              {/* Refresh / Reload Cards Button */}
              <button
                type="button"
                onClick={() => {
                  if (boardId) loadCards(boardId);
                }}
                disabled={loading}
                className="flex items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 transition duration-150 disabled:opacity-60 cursor-pointer"
                title="Làm mới danh sách thẻ Trello ngay lập tức"
              >
                <ArrowsClockwiseIcon className={`h-4 w-4 text-indigo-600 ${loading ? "animate-spin" : ""}`} weight="bold" />
                <span>{loading ? "Đang làm mới..." : "Làm Mới"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notifications Bar */}
      {error && (
        <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs font-semibold text-red-700">
          <WarningCircleIcon className="h-4 w-4 shrink-0 text-red-500" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-6 py-2.5 text-xs font-semibold text-emerald-700">
          <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-500" />
          <span>{successMsg}</span>
        </div>
      )}

      {activeProgressCards.length > 0 && (
        <section
          className="border-b border-sky-200 bg-sky-50 px-6 py-3"
          aria-label="Tiến độ tạo listing"
          aria-live="polite"
        >
          <div className="mx-auto grid max-w-6xl gap-2 md:grid-cols-2">
            {activeProgressCards.map(({ card, progress }) => {
              const completedTimings = Object.entries(progress.timings)
                .filter(([, duration]) => duration >= 0)
                .slice(-5);
              return (
                <div key={card.id} className="rounded-xl border border-sky-200 bg-white px-3.5 py-3 shadow-2xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-extrabold text-slate-900">
                        {card.parsed?.sku || card.name}
                      </p>
                      <p className="mt-0.5 truncate text-xs font-medium text-sky-800">{progress.message}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs font-bold text-sky-700">{progress.progress}%</span>
                      <button
                        type="button"
                        onClick={() => cancelCardListing(card.id)}
                        className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-extrabold text-red-700 hover:bg-red-100"
                      >
                        Ngắt
                      </button>
                    </div>
                  </div>
                  <progress
                    className="mt-2 h-1.5 w-full overflow-hidden rounded-full accent-sky-600"
                    max={100}
                    value={progress.progress}
                    aria-label={`Tiến độ ${card.parsed?.sku || card.name}`}
                  />
                  {completedTimings.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-semibold text-slate-500">
                      {completedTimings.map(([stage, duration]) => (
                        <span key={stage}>
                          {TRELLO_LISTING_STAGE_LABELS[stage as TrelloListingStage] || stage}: {formatStageDuration(duration)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Trello Config Modal Dialog */}
      {(showConfig || showConfigModal) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <GearIcon className="h-5 w-5 text-indigo-600" weight="bold" />
                <span>
                  {activeTab === "listing"
                    ? "Cấu hình Trello — Listing"
                    : "Cấu hình Trello — Auto Mockup"}
                </span>
              </h3>
              <button
                type="button"
                data-tour="lst-trello-modal-close"
                onClick={() => {
                  setShowConfig(false);
                  onCloseConfigModal?.();
                }}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition cursor-pointer"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              {savedBoards.length > 0 && (
                <div>
                  <label className="mb-1.5 block text-xs font-extrabold text-slate-700">
                    Bảng Trello đã lưu (đồng bộ cả team)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {savedBoards.map((b) => {
                      const active = b.boardId === boardId;
                      return (
                        <div
                          key={b.boardId}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                            active
                              ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-white"
                          }`}
                        >
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => void selectSavedBoard(b.boardId)}
                            className="cursor-pointer disabled:opacity-60"
                          >
                            {b.boardName || b.boardId}
                          </button>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => void deleteSavedBoard(b.boardId)}
                            title="Xóa bảng khỏi danh sách team"
                            className="rounded p-0.5 text-slate-400 hover:bg-red-100 hover:text-red-600 cursor-pointer disabled:opacity-60"
                          >
                            <XIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div data-tour="lst-trello-board-input">
                <label className="mb-1 block text-xs font-extrabold text-slate-700">Board ID / URL Trello Board</label>
                <input
                  type="text"
                  value={boardId}
                  onChange={(e) => {
                    setBoardId(extractTrelloBoardId(e.target.value));
                    setBoardLists([]);
                    if (activeTab === "listing") {
                      setListingSourceListId("");
                      setListingTargetListId("");
                    } else {
                      setMockupSourceListId("");
                      setMockupTargetListId("");
                    }
                  }}
                  placeholder="https://trello.com/b/UaCRcUxZ/test-project hoặc UaCRcUxZ"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs font-mono text-slate-900 focus:bg-white focus:border-indigo-500 outline-none"
                />
              </div>

              {boardLists.length > 0 && (
                <div data-tour="lst-trello-columns-grid" className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
                  {(activeTab === "listing"
                    ? [
                      ["Cột đầu", listingSourceListId, setListingSourceListId],
                      ["Cột đích", listingTargetListId, setListingTargetListId],
                    ]
                    : [
                      ["Cột đầu", mockupSourceListId, setMockupSourceListId],
                      ["Cột đích", mockupTargetListId, setMockupTargetListId],
                    ]
                  ).map(([label, value, setter]) => (
                    <div key={label as string}>
                      <label className="mb-1 block text-xs font-extrabold text-slate-700">{label as string}</label>
                      <select
                        value={value as string}
                        onChange={(event) => (setter as (value: string) => void)(event.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-500"
                      >
                        <option value="">-- Chọn cột Trello --</option>
                        {boardLists.map((list) => (
                          <option key={list.id} value={list.id}>{list.name}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={inspectBoard}
                disabled={loading}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                {loading ? "Đang kiểm tra..." : "Kiểm Tra & Tải Danh Sách Cột"}
              </button>
              {boardLists.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await saveWorkflowConfig();
                    onCloseConfigModal?.();
                  }}
                  disabled={loading}
                  className="rounded-xl bg-indigo-600 hover:bg-indigo-700 px-5 py-2 text-xs font-extrabold text-white shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  {activeTab === "listing" ? "Lưu Cấu Hình Listing" : "Lưu Cấu Hình Mockup"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Multi-Select Batch Action Bar */}
      {selectedCardIds.size > 0 && (
        <div data-tour="lst-batch-bar" className="sticky top-0 z-20 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 border-b border-sky-300 bg-sky-600 px-3 py-2.5 sm:px-6 sm:py-3 text-white shadow-lg">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-white text-xs font-bold text-sky-700 shrink-0">
              {selectedCardIds.size}
            </span>
            <span className="text-xs font-bold truncate">Thẻ đã chọn để Batch Listing</span>
            {batchProcessing && (
              <span className="text-xs font-semibold text-sky-100 hidden sm:inline">
                (Hoàn tất {batchProgress.current}/{batchProgress.total}, tối đa 2 thẻ cùng lúc)
              </span>
            )}
          </div>

          {batchHasVariations && !batchProcessing && (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="min-w-0 truncate" title={selectedSkuSets.map((set) => `${set.prefix}: ${set.count} thẻ`).join("\n")}>
                {skuSetSummary(selectedSkuSets, batchParent.mode)}
              </span>
              <VariationParentPicker value={batchParent} onChange={(choice) => { setBatchParentEdit(choice); chooseParentMode(choice); }} />
            </div>
          )}
          {salesChannel === "FBM" && selectedTemplate && !batchHasVariations && !batchProcessing && (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs font-semibold">
              <span>Template này chưa bật parent/child, mỗi thẻ sẽ là 1 listing lẻ.</span>
              <button
                type="button"
                onClick={() => enableVariations(selectedTemplate)}
                className="cursor-pointer rounded-lg border border-white/70 px-2.5 py-1.5 font-bold text-white transition hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                Bật parent/child
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 sm:gap-3 flex-wrap">
            <button
              onClick={() => setSelectedCardIds(new Set())}
              disabled={batchProcessing}
              className="text-xs text-sky-100 hover:text-white underline cursor-pointer"
            >
              Bỏ chọn
            </button>
            {batchProcessing ? (
              <button
                type="button"
                onClick={cancelBatchListings}
                className="flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-bold text-white shadow hover:bg-red-400 transition cursor-pointer"
              >
                <XIcon className="h-4 w-4" weight="bold" />
                <span>Ngắt Batch</span>
              </button>
            ) : (
              <button
                data-tour="lst-btn-batch-run"
                onClick={() => submitListingBatch(
                  reviewCards.filter((card) => selectedCardIds.has(card.id)),
                  batchParent,
                )}
                disabled={!shopId || !templateId || submittingBatch}
                title={!shopId || !templateId ? "Hãy chọn shop và blank template trước" : undefined}
                className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-bold text-slate-900 shadow hover:bg-amber-300 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <LightningIcon className={`h-4 w-4 fill-current shrink-0 ${submittingBatch ? "animate-spin" : ""}`} />
                <span className="truncate">
                  {submittingBatch
                    ? "Đang gửi..."
                    : `Batch Tạo Listing Cho ${selectedCardIds.size} Thẻ`}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {hoverPreview && !previewImage && (
        <div
          style={{ top: hoverPreview.top, left: hoverPreview.left }}
          className="pointer-events-none fixed z-50 h-60 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl"
        >
          <img
            src={hoverPreview.url}
            alt={hoverPreview.alt}
            className="h-full w-full rounded-lg bg-slate-50 object-contain"
          />
        </div>
      )}

      {/* Image Preview Lightbox Modal */}
      {previewImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4 backdrop-blur-sm">
          <div className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-2xl bg-white p-2 shadow-2xl">
            <button
              onClick={async () => {
                setDownloadingImage(true);
                try {
                  await downloadOriginalTrelloImage(previewImage);
                } catch (requestError) {
                  setError(requestError instanceof Error ? requestError.message : "Không thể tải ảnh gốc.");
                } finally {
                  setDownloadingImage(false);
                }
              }}
              disabled={downloadingImage}
              className="absolute right-16 top-4 flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              title="Tải đúng file ảnh gốc, không nén lại"
            >
              {downloadingImage ? (
                <SpinnerIcon className="h-4 w-4 animate-spin" />
              ) : (
                <DownloadSimpleIcon className="h-4 w-4" />
              )}
              Tải ảnh gốc
            </button>
            <button
              onClick={() => setPreviewImage(null)}
              className="absolute right-4 top-4 rounded-full bg-black/60 p-2 text-white hover:bg-black"
            >
              <XIcon className="h-6 w-6" />
            </button>
            <img src={previewImage.url} alt="Mockup Preview" className="max-h-[85vh] w-auto rounded-xl object-contain" />
          </div>
        </div>
      )}

      {/* Inline Quick View Drawer for Generated Listing Details */}
      {inspectListing && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-full md:max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4 bg-slate-50 gap-2.5">
            <div>
              <span className="rounded-md bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800 border border-sky-200">
                SKU: {inspectListing.input.internal_name}
              </span>
              <h3 className="mt-1 text-base font-bold text-slate-900">Chi Tiết Listing Đã Sinh</h3>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              {shopId && templateId ? (
                <a
                  href={`/api/trello/download-card-excel?cardId=${encodeURIComponent(inspectListing.trelloCardId || "")}&listingId=${inspectListing.id}&shopId=${encodeURIComponent(inspectTemplate?.shop_id ?? shopId)}&templateId=${encodeURIComponent(inspectTemplate?.id ?? templateId)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow transition hover:bg-emerald-700 active:translate-y-px"
                  title={`Tạo file từ template của ${selectedShopName}`}
                >
                  <DownloadSimpleIcon className="h-4 w-4" />
                  <span>Xuất file</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={openAddTemplateModal}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  <StorefrontIcon className="h-4 w-4" />
                  <span>Cấu hình shop</span>
                </button>
              )}
              <button
                onClick={() => copyListingText(inspectListing)}
                className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {copied ? <CheckIcon className="h-4 w-4 text-emerald-600" /> : <CopyIcon className="h-4 w-4" />}
                <span>{copied ? "Đã Copy" : "Copy Text"}</span>
              </button>
              <button
                onClick={() => setInspectListing(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-6">
            {inspectListing.result.metadata.stage_timings_ms && (
              <div>
                <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Thời gian xử lý</label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(inspectListing.result.metadata.stage_timings_ms).map(([stage, duration]) => (
                    <span
                      key={stage}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600"
                    >
                      {TRELLO_LISTING_STAGE_LABELS[stage as TrelloListingStage] || stage}: {formatStageDuration(duration)}
                    </span>
                  ))}
                  <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-sky-700">
                    Tổng AI: {formatStageDuration(inspectListing.result.metadata.processing_time_ms)}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Product Title</label>
              <p className="mt-1 font-semibold text-slate-900 bg-slate-50 p-3 rounded-lg border border-slate-200 text-sm">
                {inspectListing.current_listing.title}
              </p>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Bullet Points (5 Points)</label>
              <div className="mt-2 space-y-2">
                {inspectListing.current_listing.bullet_points.map((b, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs text-slate-800">
                    <span className="font-bold text-sky-600 shrink-0">{idx + 1}.</span>
                    <span>{b}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Product Description</label>
              <div className="mt-1 whitespace-pre-wrap bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs text-slate-800 leading-relaxed">
                {inspectListing.current_listing.description}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Generic Search Terms</label>
              <p className="mt-1 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs font-mono text-slate-800">
                {inspectListing.current_listing.backend_search_terms}
              </p>
            </div>
          </div>
        </div>
      )}
      {/* Main Content Area: Mockup Generator or Kanban Board */}

      {activeTab === "mockups" ? (
        <div className="flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-4 lg:p-6">
          <AutoMockupGenerator
            boardId={boardId}
            sourceListId={mockupSourceListId}
            sourceListName={boardLists.find((list) => list.id === mockupSourceListId)?.name || "Cột đầu Mockup"}
            targetListId={mockupTargetListId}
            targetListName={boardLists.find((list) => list.id === mockupTargetListId)?.name || "Cột đích Mockup"}
          />
        </div>
      ) : (
        /* Main Kanban Columns Container */
        <div className="flex flex-1 flex-col overflow-hidden bg-slate-100 min-h-0">
          {/* Mobile column switch tabs (< lg) */}
          <div className="lg:hidden flex items-center bg-white border-b border-slate-200 px-3 py-2 shrink-0">
            <div className="grid grid-cols-2 gap-1.5 w-full bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setMobileTrelloColumn("review")}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  mobileTrelloColumn === "review"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <span className="truncate">{reviewList ? reviewList.name : "Cột đầu"}</span>
                <span className="rounded-full bg-amber-100 px-1.5 py-0.2 text-[10px] text-amber-800 font-extrabold">
                  {displayReviewCards.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMobileTrelloColumn("listing")}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  mobileTrelloColumn === "listing"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span className="truncate">{listingList ? listingList.name : "Cột đích"}</span>
                <span className="rounded-full bg-emerald-100 px-1.5 py-0.2 text-[10px] text-emerald-800 font-extrabold">
                  {displayListingCards.length}
                </span>
              </button>
            </div>
          </div>

          <div className="flex flex-1 overflow-x-auto p-3 sm:p-4 lg:p-6 gap-4 lg:gap-6 min-h-0">
            {/* Configured Listing source column */}
            <div data-tour="lst-source-col" className={`w-full lg:w-1/2 flex-col rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-2xs ${
              mobileTrelloColumn === "review" ? "flex" : "hidden lg:flex"
            }`}>
            {/* Column Header */}
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <button
                  data-tour="lst-select-all"
                  onClick={toggleSelectAll}
                  className="text-slate-400 hover:text-blue-600 transition cursor-pointer"
                  title="Chọn/Bỏ chọn tất cả"
                >
                  {selectedCardIds.size > 0 && selectedCardIds.size === reviewCards.length ? (
                    <CheckSquareIcon className="h-5 w-5 text-blue-600" weight="fill" />
                  ) : (
                    <SquareIcon className="h-5 w-5" />
                  )}
                </button>

                <span className="h-3 w-3 rounded-full bg-amber-500 shadow-2xs"></span>
                <h3 className="text-sm font-extrabold text-slate-900 uppercase tracking-wide">
                  {reviewList ? reviewList.name : "Cột đầu Listing"}
                </h3>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-700 border border-amber-200">
                  {displayReviewCards.length} thẻ
                </span>
              </div>

              {/* Header controls: Sort & View Toggle */}
              <div className="relative flex items-center gap-2">
                {/* Sort Dropdown Button */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsSortOpen((prev) => !prev)}
                    className={`flex items-center gap-1.5 text-xs font-bold rounded-xl px-3 py-1.5 transition shadow-2xs cursor-pointer border ${reviewSort !== "default" || isSortOpen
                      ? "border-indigo-400 bg-indigo-50 text-indigo-700 font-extrabold"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-slate-300"
                      }`}
                  >
                    <ArrowsDownUpIcon className="h-3.5 w-3.5" weight="bold" />
                    <span>
                      {reviewSort === "sku_asc"
                        ? "SKU A-Z"
                        : reviewSort === "sku_desc"
                          ? "SKU Z-A"
                          : reviewSort === "name_asc"
                            ? "Tên A-Z"
                            : reviewSort === "name_desc"
                              ? "Tên Z-A"
                              : "Sắp xếp"}
                    </span>
                  </button>

                  {isSortOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30 cursor-default"
                        onClick={() => setIsSortOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-1.5 w-48 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150 z-40">
                        <div className="px-3 py-1 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                          Sắp xếp theo
                        </div>
                        <div className="mt-1 space-y-0.5">
                          {[
                            { id: "default", label: "⚡ Mặc định Trello" },
                            { id: "sku_asc", label: "🔤 SKU: A → Z" },
                            { id: "sku_desc", label: "🔤 SKU: Z → A" },
                            { id: "name_asc", label: "📝 Tên SP: A → Z" },
                            { id: "name_desc", label: "📝 Tên SP: Z → A" },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                chooseOptions({ sort: opt.id as typeof reviewSort });
                                setIsSortOpen(false);
                                setReviewPage(1);
                              }}
                              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${reviewSort === opt.id
                                ? "bg-indigo-50 text-indigo-900 font-extrabold"
                                : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                                }`}
                            >
                              <span>{opt.label}</span>
                              {reviewSort === opt.id && <CheckIcon className="h-3.5 w-3.5 text-indigo-600" weight="bold" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* View Layout Toggle (Grid Cards vs Compact List) */}
                <div className="flex items-center rounded-xl border border-slate-200 p-0.5 bg-slate-100">
                  <button
                    type="button"
                    onClick={() => chooseOptions({ layout: "cards" })}
                    className={`p-1.5 rounded-lg transition cursor-pointer ${reviewLayout === "cards"
                      ? "bg-white text-indigo-700 shadow-2xs font-extrabold ring-1 ring-slate-200/60"
                      : "text-slate-400 hover:text-slate-700"
                      }`}
                    title="Hiển thị dạng thẻ đầy đủ"
                  >
                    <SquaresFourIcon className="h-4 w-4" weight="bold" />
                  </button>
                  <button
                    type="button"
                    onClick={() => chooseOptions({ layout: "compact" })}
                    className={`p-1.5 rounded-lg transition cursor-pointer ${reviewLayout === "compact"
                      ? "bg-white text-indigo-700 shadow-2xs font-extrabold ring-1 ring-slate-200/60"
                      : "text-slate-400 hover:text-slate-700"
                      }`}
                    title="Hiển thị dạng dòng thu gọn"
                  >
                    <RowsIcon className="h-4 w-4" weight="bold" />
                  </button>
                </div>
              </div>
            </div>

            {/* Cards List */}
            <div className={`flex-1 overflow-y-auto pr-1 thin-scrollbar ${reviewLayout === "compact" ? "" : "space-y-3.5"}`}>
              {paginatedReviewCards.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 p-6 text-center">
                  <p className="text-xs font-semibold text-slate-400">
                    Không có thẻ nào trong cột {reviewList?.name || "đầu Listing"}
                  </p>
                </div>
              ) : (
                paginatedReviewCards.map((card, idx) => {
                  const isSelected = selectedCardIds.has(card.id);
                  const isProcessing = processingCardIds.has(card.id);
                  const imageAttachments = prioritizeTrelloCoverAttachment(
                    (card.attachments || []).filter(
                      (a) => a.mimeType?.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(a.url),
                    ),
                    card.idAttachmentCover,
                  );

                  const keywordsList = (() => {
                    const raw = (card.desc || "").trim();
                    const genericLine = raw.split(/\r?\n/).find((l) => /(?:generic|backend)?\s*keywords?\s*:/i.test(l));
                    if (!genericLine) return [];
                    const text = genericLine.replace(/^.*?(?:generic|backend)?\s*keywords?\s*:\s*/i, "");
                    return text
                      .split(/[,;]/)
                      .map((k) => k.trim())
                      .filter((k) => k.length > 1 && !/^#?\[?https?:\/\//i.test(k) && !k.includes("drive.google.com"))
                      .map((k) => k.replace(/^[#\s]+/, ""))
                      .slice(0, 5);
                  })();

                  if (reviewLayout === "compact") {
                    return (
                      <div
                        key={card.id}
                        draggable={!loading && !batchProcessing && !isProcessing}
                        onDragStart={(e) => {
                          setDraggedCardId(card.id);
                          e.dataTransfer.setData("text/plain", card.id);
                        }}
                        onDragEnd={() => setDraggedCardId(null)}
                        className={`group border-b border-slate-100 px-2 py-3 transition flex items-center justify-between gap-3 cursor-grab active:cursor-grabbing ${isSelected
                          ? "bg-blue-50/60"
                          : "bg-white hover:bg-slate-50"
                          } ${isProcessing ? "opacity-75" : ""}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => toggleSelectCard(card.id)}
                            className="shrink-0 text-slate-400 hover:text-blue-600 transition cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquareIcon className="h-5 w-5 text-blue-600" weight="fill" />
                            ) : (
                              <SquareIcon className="h-5 w-5" />
                            )}
                          </button>

                          {imageAttachments[0] ? (
                            <div
                              onMouseEnter={(e) => openHoverPreview(imageAttachments[0].previewUrl || imageAttachments[0].url, card.name, e.currentTarget)}
                              onMouseLeave={() => setHoverPreview(null)}
                              onClick={() => {
                                setHoverPreview(null);
                                setPreviewImage({ url: imageAttachments[0].url, name: imageAttachments[0].name });
                              }}
                              className="relative h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                            >
                              <img
                                src={imageAttachments[0].previewUrl || imageAttachments[0].url}
                                alt={card.name}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover"
                              />
                            </div>
                          ) : null}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[12px] font-semibold text-slate-800 font-mono">
                                {card.parsed?.sku || "N/A"}
                              </span>
                              {imageAttachments.length > 0 && (
                                <span className="text-[10px] font-normal text-slate-400">
                                  {imageAttachments.length} ảnh
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            if (isProcessing) cancelCardListing(card.id);
                            else void processCardToListing(card);
                          }}
                          disabled={!isProcessing && (loading || batchProcessing || !shopId || !templateId)}
                          className={`shrink-0 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50 cursor-pointer ${isProcessing ? "bg-red-500 hover:bg-red-600" : "bg-blue-600 hover:bg-blue-700"
                            }`}
                        >
                          {isProcessing ? <XIcon className="h-3.5 w-3.5" weight="bold" /> : <LightningIcon className="h-3.5 w-3.5" weight="fill" />}
                          <span>{isProcessing ? "Ngắt" : "Tạo Listing"}</span>
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={card.id}
                      data-tour={idx === 0 ? "lst-card-item" : undefined}
                      draggable={!loading && !batchProcessing && !isProcessing}
                      onDragStart={(e) => {
                        setDraggedCardId(card.id);
                        e.dataTransfer.setData("text/plain", card.id);
                      }}
                      onDragEnd={() => setDraggedCardId(null)}
                      className={`group rounded-2xl border p-4 transition shadow-2xs hover:shadow-xs cursor-grab active:cursor-grabbing ${isSelected
                        ? "border-blue-500 bg-blue-50/40 ring-2 ring-blue-400/30"
                        : "border-slate-200 bg-white hover:border-blue-300"
                        } ${isProcessing ? "opacity-75" : ""}`}
                    >
                      {/* Card Header: Checkbox | SKU Badge | Country Flag | Menu */}
                      <div className="mb-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => toggleSelectCard(card.id)}
                            className="shrink-0 text-slate-400 hover:text-blue-600 transition cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquareIcon className="h-5 w-5 text-blue-600" weight="fill" />
                            ) : (
                              <SquareIcon className="h-5 w-5" />
                            )}
                          </button>

                          <span className="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-extrabold text-blue-700 border border-blue-100 font-mono">
                            SKU: {card.parsed?.sku || "N/A"}
                          </span>
                        </div>

                        <button className="text-slate-400 hover:text-slate-600 transition p-1 cursor-pointer">
                          <DotsThreeIcon className="h-5 w-5" />
                        </button>
                      </div>

                      {/* Item Title */}
                      <h4 className="text-sm font-normal text-slate-600 leading-snug mb-2.5">
                        {card.parsed?.itemName || card.name}
                      </h4>

                      {/* Image Mockups Preview Gallery */}
                      {imageAttachments.length > 0 && (
                        <div className="flex items-center gap-2 overflow-x-auto pb-1 mb-3 thin-scrollbar">
                          {imageAttachments.map((img, idx) => (
                            <div
                              key={img.id || idx}
                              onClick={() => setPreviewImage({ url: img.url, name: img.name })}
                              className="relative h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-slate-50 shadow-2xs group/img hover:border-blue-400 transition"
                              title="Click để phóng to ảnh mockup"
                            >
                              <img
                                src={img.previewUrl || img.url}
                                alt={img.name}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-cover transition group-hover/img:scale-105"
                              />
                              <span className="absolute bottom-0.5 right-0.5 rounded bg-slate-900/80 px-1 py-0.2 text-[10px] font-bold text-white">
                                #{idx + 1}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Generic Keywords Pill Tags */}
                      {keywordsList.length > 0 && (
                        <div className="mb-3.5 flex flex-wrap gap-1.5">
                          {keywordsList.map((kw, i) => (
                            <span
                              key={i}
                              className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700 border border-slate-200"
                            >
                              #{kw}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Action Bar */}
                      <div className="flex items-center justify-between border-t border-slate-100 pt-3 mt-1">
                        <a
                          href={card.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-extrabold text-blue-600 hover:underline flex items-center gap-1"
                        >
                          <span>Xem trên Trello</span>
                          <span className="text-xs">↗</span>
                        </a>

                        <button
                          data-tour={idx === 0 ? "lst-btn-process-single" : undefined}
                          onClick={() => {
                            if (isProcessing) cancelCardListing(card.id);
                            else void processCardToListing(card);
                          }}
                          disabled={!isProcessing && (loading || batchProcessing || !shopId || !templateId)}
                          title={!shopId || !templateId ? "Hãy chọn shop và blank template trước" : undefined}
                          className={`flex items-center gap-2 rounded-xl px-4.5 py-2.5 text-sm font-extrabold text-white shadow-xs transition disabled:opacity-50 cursor-pointer ${isProcessing
                            ? "bg-red-500 hover:bg-red-600"
                            : "bg-blue-600 hover:bg-blue-700"
                            }`}
                        >
                          {isProcessing ? (
                            <>
                              <XIcon className="h-4 w-4" weight="bold" />
                              <span>Ngắt Listing</span>
                            </>
                          ) : (
                            <>
                              <LightningIcon className="h-4 w-4 fill-current" />
                              <span>Tạo Listing</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Column Pagination Footer */}
            <div className="mt-4 flex items-center justify-between text-xs text-slate-500 font-medium border-t border-slate-100 pt-3 shrink-0">
              <span>
                Hiển thị {paginatedReviewCards.length}/{displayReviewCards.length} thẻ
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                  disabled={reviewPage <= 1}
                  className="h-7 w-7 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                >
                  &lt;
                </button>
                <span className="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 font-black text-xs border border-blue-200">
                  {reviewPage} / {totalReviewPages}
                </span>
                <button
                  type="button"
                  onClick={() => setReviewPage((p) => Math.min(totalReviewPages, p + 1))}
                  disabled={reviewPage >= totalReviewPages}
                  className="h-7 w-7 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                >
                  &gt;
                </button>
              </div>
              <select
                value={reviewPageSize}
                onChange={(e) => {
                  chooseOptions({ reviewPageSize: Number(e.target.value) });
                  setReviewPage(1);
                }}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 outline-none cursor-pointer"
              >
                <option value={10}>10 / trang</option>
                <option value={20}>20 / trang</option>
                <option value={50}>50 / trang</option>
              </select>
            </div>
          </div>

          {/* Column 2: LISTING */}
          <div
            data-tour="lst-target-col"
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }}
            onDrop={(e) => {
              e.preventDefault();
              const cardId = e.dataTransfer.getData("text/plain") || draggedCardId;
              if (cardId) {
                const cardToProcess = reviewCards.find((c) => c.id === cardId);
                if (cardToProcess) {
                  processCardToListing(cardToProcess);
                }
              }
              setDraggedCardId(null);
            }}
            className={`w-full lg:w-1/2 flex-col rounded-2xl border p-3.5 sm:p-5 shadow-2xs transition ${draggedCardId
              ? "border-emerald-500 bg-emerald-50/20 ring-4 ring-emerald-400/20"
              : "border-slate-200 bg-white"
              } ${mobileTrelloColumn === "listing" ? "flex" : "hidden lg:flex"}`}
          >
            {/* Column Header */}
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="h-3.5 w-3.5 rounded-full bg-emerald-500 shadow-2xs"></span>
                <h3 className="text-base font-black text-slate-900 uppercase tracking-wide">
                  {listingList ? listingList.name : "Cột đích Listing"}
                </h3>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-extrabold text-emerald-700 border border-emerald-200">
                  {displayListingCards.length} thẻ
                </span>
              </div>

              {/* Search Box & Filter Button */}
              <div className="relative flex items-center gap-2">
                <div className="relative flex items-center">
                  <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 h-4 w-4" />
                  <input
                    type="text"
                    value={listingSearch}
                    onChange={(e) => {
                      setListingSearch(e.target.value);
                      setListingPage(1);
                    }}
                    placeholder="Tìm theo SKU hoặc tên..."
                    className="w-52 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs font-semibold outline-none focus:bg-white focus:border-emerald-500 transition shadow-2xs"
                  />
                  {listingSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setListingSearch("");
                        setListingPage(1);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Download Batch ZIP for Selected Done Cards */}
                {selectedListingCardIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => void downloadSelectedZip()}
                    disabled={Boolean(downloadingZipBatchId)}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-50"
                    title={salesChannel === "FBM" ? `Tải ZIP của ${selectedListingCardIds.size} thẻ đã chọn, mỗi phôi một file Excel` : `Tải file ZIP gồm ${selectedListingCardIds.size} file Excel đã chọn`}
                  >
                    {downloadingZipBatchId ? (
                      <SpinnerIcon className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArchiveIcon className="h-3.5 w-3.5" weight="bold" />
                    )}
                    <span>Tải ZIP ({selectedListingCardIds.size})</span>
                  </button>
                )}

                {/* Filter Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsListingFilterOpen((prev) => !prev)}
                    className={`p-1.5 rounded-xl border transition shadow-2xs cursor-pointer ${listingFilter !== "all" || isListingFilterOpen
                      ? "border-emerald-500 bg-emerald-50 text-emerald-700 font-bold"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    title="Lọc danh sách thẻ"
                  >
                    <FunnelIcon className="h-4 w-4" weight={listingFilter !== "all" ? "fill" : "regular"} />
                  </button>

                  {isListingFilterOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30 cursor-default"
                        onClick={() => setIsListingFilterOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-1.5 w-52 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl animate-in fade-in zoom-in-95 duration-150 z-40">
                        <div className="px-3 py-1 text-[10px] font-extrabold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                          Bộ lọc thẻ
                        </div>
                        <div className="mt-1 space-y-0.5">
                          {[
                            { id: "all", label: "Tất cả thẻ" },
                            { id: "has_attachment", label: "Có file đính kèm" },
                          ].map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => {
                                setListingFilter(f.id as typeof listingFilter);
                                setIsListingFilterOpen(false);
                                setListingPage(1);
                              }}
                              className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${listingFilter === f.id
                                ? "bg-emerald-50 text-emerald-900 font-extrabold"
                                : "text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-semibold"
                                }`}
                            >
                              <span>{f.label}</span>
                              {listingFilter === f.id && <CheckIcon className="h-3.5 w-3.5 text-emerald-600" weight="bold" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Ô chọn tất cả nằm cùng dòng với parent + Tạo lại, thẳng cột với ô tích của thẻ */}
            {paginatedListingCards.length > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center gap-2 pl-[13px] pr-1">
                <label className="flex items-center gap-1.5 cursor-pointer text-xs text-slate-500 hover:text-slate-800">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả thẻ trang này"
                    title={selectedListingCardIds.size === paginatedListingCards.length ? "Bỏ chọn tất cả trang này" : "Chọn tất cả trang này"}
                    checked={selectedListingCardIds.size === paginatedListingCards.length}
                    onChange={toggleSelectAllListingCards}
                    className="h-4 w-4 rounded accent-emerald-600 cursor-pointer"
                  />
                  {relistSkuSets.length === 0 && (
                    <span className="font-semibold text-[11px]">Chọn tất cả ({paginatedListingCards.length} thẻ)</span>
                  )}
                </label>
                {relistSkuSets.length > 0 && (
                  <>
                    {batchHasVariations && (
                      <VariationParentPicker
                        value={relistParent}
                        onChange={(choice) => { setRelistParentEdit({ ...choice, setKey: relistSetKey }); chooseParentMode(choice); }}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => submitListingBatch(
                        listingCards.filter((card) => selectedListingCardIds.has(card.id)),
                        relistParent,
                      )}
                      disabled={!shopId || !templateId || submittingBatch}
                      title={!shopId || !templateId ? "Hãy chọn shop và blank template trước" : "AI viết lại content, thẻ vẫn ở cột này"}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-amber-300 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <LightningIcon className="h-4 w-4 shrink-0" />
                      <span>{submittingBatch ? "Đang gửi..." : `Tạo lại (${selectedListingCardIds.size})`}</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Cards List */}
            <div className="flex-1 overflow-y-auto pr-1 thin-scrollbar">
              {paginatedListingCards.length === 0 ? (
                <div className={`flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed p-6 text-center transition ${draggedCardId
                  ? "border-emerald-400 bg-emerald-50/50 text-emerald-800"
                  : "border-slate-200 text-slate-400"
                  }`}>
                  <p className="text-xs font-bold">
                    {draggedCardId
                      ? "✨ Thả thẻ vào đây để tự động tạo Listing!"
                      : listingSearch || listingFilter !== "all"
                        ? "Không tìm thấy thẻ nào khớp với bộ lọc / tìm kiếm."
                        : `Chưa có thẻ nào trong cột ${listingList?.name || "đích Listing"}. Kéo thẻ từ cột ${reviewList?.name || "đầu Listing"} thả vào đây để xử lý.`}
                  </p>
                </div>
              ) : (
                paginatedListingCards.map((card, idx) => {
                  const imageAttachments = prioritizeTrelloCoverAttachment(
                    (card.attachments || []).filter(
                      (a) => a.mimeType?.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(a.url),
                    ),
                    card.idAttachmentCover,
                  );
                  const excelAttachments = (card.attachments || []).filter((a) =>
                    /\.(xlsx|xls|csv)$/i.test(a.name) ||
                    Boolean(a.mimeType && (a.mimeType.includes("spreadsheet") || a.mimeType.includes("excel") || a.mimeType.includes("csv")))
                  );
                  // File từng đính trên thẻ từ trước: chỉ dùng khi không còn listing đã lưu để dựng file.
                  const latestExcel = excelAttachments.reduce<(typeof excelAttachments)[number] | null>(
                    (latest, file) => !latest || (Date.parse(file.date || "") || 0) >= (Date.parse(latest.date || "") || 0) ? file : latest,
                    null,
                  );
                  const isListingSelected = selectedListingCardIds.has(card.id);

                  return (
                    <div
                      key={card.id}
                      className={`group border-b border-slate-100 px-2 py-3 transition flex items-center justify-between gap-3 ${
                        isListingSelected
                          ? "bg-emerald-50/60"
                          : "bg-white hover:bg-slate-50"
                      }`}
                    >
                      {/* Left Side: Checkbox + Thumbnail + SKU + Timestamp + Title */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={isListingSelected}
                          onChange={() => toggleSelectListingCard(card.id)}
                          className="h-4 w-4 rounded accent-emerald-600 shrink-0 cursor-pointer"
                        />

                        {imageAttachments[0] ? (
                          <div
                            onMouseEnter={(e) => openHoverPreview(imageAttachments[0].previewUrl || imageAttachments[0].url, card.name, e.currentTarget)}
                            onMouseLeave={() => setHoverPreview(null)}
                            onClick={() => {
                              setHoverPreview(null);
                              setPreviewImage({ url: imageAttachments[0].url, name: imageAttachments[0].name });
                            }}
                            className="relative h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                            title="Click để xem ảnh"
                          >
                            <img
                              src={imageAttachments[0].previewUrl || imageAttachments[0].url}
                              alt={card.name}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          </div>
                        ) : null}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[12px] font-semibold text-slate-800 font-mono">
                              {card.parsed?.sku || "N/A"}
                            </span>
                            {imageAttachments.length > 0 && (
                              <span className="text-[10px] font-normal text-slate-400">
                                {imageAttachments.length} ảnh
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right Side Action Buttons */}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-tour={idx === 0 ? "lst-btn-download-excel" : undefined}
                          disabled={downloadingCardId !== null}
                          onClick={() => void downloadCardExcel(card, latestExcel?.url)}
                          className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition duration-150 cursor-pointer disabled:cursor-default disabled:opacity-50"
                          title="Tải file Excel của riêng thẻ này. Cả bộ hoặc nhiều thẻ: tải ở Lịch Sử Batch."
                        >
                          {downloadingCardId === card.id
                            ? <SpinnerIcon size={14} className="animate-spin" />
                            : <DownloadSimpleIcon size={14} weight="bold" />}
                          <span>{downloadingCardId === card.id ? "Đang tạo file..." : "Tải Excel"}</span>
                        </button>

                        <a
                          href={card.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex h-7.5 w-7.5 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400 hover:text-blue-600 hover:border-blue-300 transition shadow-2xs cursor-pointer"
                          title="Mở thẻ này trên Trello"
                        >
                          <ArrowSquareOutIcon size={14} weight="bold" />
                        </a>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Column Pagination Footer */}
            <div className="mt-4 flex items-center justify-between text-xs text-slate-500 font-medium border-t border-slate-100 pt-3 shrink-0">
              <span>
                Hiển thị {paginatedListingCards.length}/{displayListingCards.length} thẻ
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setListingPage((p) => Math.max(1, p - 1))}
                  disabled={listingPage <= 1}
                  className="h-7 w-7 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                >
                  &lt;
                </button>
                <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-black text-xs border border-emerald-200">
                  {listingPage} / {totalListingPages}
                </span>
                <button
                  type="button"
                  onClick={() => setListingPage((p) => Math.min(totalListingPages, p + 1))}
                  disabled={listingPage >= totalListingPages}
                  className="h-7 w-7 rounded-lg border border-slate-200 flex items-center justify-center hover:bg-slate-50 font-bold disabled:opacity-40 cursor-pointer"
                >
                  &gt;
                </button>
              </div>
              <select
                value={listingPageSize}
                onChange={(e) => {
                  chooseOptions({ listingPageSize: Number(e.target.value) });
                  setListingPage(1);
                }}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 outline-none cursor-pointer"
              >
                <option value={10}>10 / trang</option>
                <option value={20}>20 / trang</option>
                <option value={50}>50 / trang</option>
              </select>
            </div>
          </div>
          </div>
        </div>
      )}
      {/* Quick Add Brand Modal */}
      {showAddBrandModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <TagIcon className="h-5 w-5 text-sky-600" />
                Thêm Brand Mới
              </h3>
              <button
                type="button"
                onClick={() => setShowAddBrandModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            {localBrands.length > 0 && (
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-2">Brand hiện có</label>
                <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                  {localBrands.map((b) => (
                    <div key={b.id} className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5 border border-slate-200 text-xs">
                      <span className="font-semibold text-slate-800">{b.name}</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteBrand(b.id)}
                        className="text-rose-500 hover:text-rose-700 text-xs font-bold px-2 py-0.5 rounded hover:bg-rose-50 transition"
                        title="Xóa brand này"
                      >
                        <span className="flex items-center gap-1"><XIcon className="h-3 w-3" /> Xóa</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <form onSubmit={handleAddBrand} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tên brand *</label>
                <input
                  type="text"
                  required
                  value={newBrandName}
                  onChange={(e) => setNewBrandName(e.target.value)}
                  placeholder="Ví dụ: Limima Premium"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs text-slate-900 focus:border-sky-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Hướng dẫn brand (Guidelines)</label>
                <textarea
                  rows={3}
                  value={newBrandGuidelines}
                  onChange={(e) => setNewBrandGuidelines(e.target.value)}
                  placeholder="Mô tả quy tắc viết title, tone giọng hoặc từ khóa cấm..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs text-slate-900 focus:border-sky-500 outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddBrandModal(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={addingBrand || !newBrandName.trim()}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-sky-700 disabled:opacity-50 flex items-center gap-2"
                >
                  {addingBrand && <SpinnerIcon className="h-4 w-4 animate-spin" />}
                  Tạo Brand
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add / Manage Template Modal */}
      {showAddTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-6xl overflow-y-auto rounded-2xl border border-slate-200 bg-white px-6 pb-0 shadow-2xl animate-in fade-in zoom-in duration-150">
            <div className="sticky top-0 z-10 -mx-6 mb-4 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4">
              <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <FileXlsIcon className="h-5 w-5 text-emerald-600" />
                Quản lý Template Listing Lẻ · {salesChannel ?? "FBA"}
              </h3>
              <button
                type="button"
                data-tour="lst-template-modal-close"
                onClick={() => {
                  templateScanRequestRef.current += 1;
                  setScanningTemplate(false);
                  setShowAddTemplateModal(false);
                }}
                aria-label="Đóng"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            {/* Chọn Brand áp dụng */}
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Brand áp dụng *
                </label>
                {detectedTemplateBrand && (
                  <span className="flex items-center gap-1 text-xs font-extrabold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full">
                    ✓ Tự động nhận diện từ file: {detectedTemplateBrand}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={brandProfileId}
                  onChange={(e) => {
                    chooseBrand(e.target.value);
                    setPendingTemplateUpdate(null);
                    setDuplicatingTemplate(false);
                    setDetectedTemplateBrand("");
                  }}
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-emerald-500"
                >
                  <option value="">-- Chọn Brand --</option>
                  {localBrands.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowAddBrandModal(true)}
                  className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-bold text-sky-700 hover:bg-sky-100 transition shrink-0 cursor-pointer shadow-2xs"
                  title="Tạo Brand mới"
                >
                  + Thêm Brand
                </button>
              </div>
            </div>

            {/* Danh sách Template của Brand đang chọn */}
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-extrabold text-slate-500 uppercase tracking-wider">
                  Danh sách Template {selectedBrandName ? `(${selectedBrandName})` : ""}
                </span>
                {destinationTemplates.length > 0 && (
                  <span className="text-xs font-bold text-slate-400">
                    {destinationTemplates.length} template
                  </span>
                )}
              </div>

              {!selectedBrandName ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-sm text-slate-400">
                  Hãy chọn Brand ở trên để xem danh sách template.
                </div>
              ) : destinationTemplates.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-sm text-slate-400">
                  Brand này chưa có template nào. Hãy nhập tên phôi và tải file bên dưới.
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2 pr-1 thin-scrollbar">
                  {destinationTemplates.map((t) => {
                    const ready = isTemplateReady(t);
                    const active = !autoTemplate && t.id === templateId && ready;
                    return (
                      <div
                        key={t.id}
                        className={`rounded-xl border p-2.5 bg-white transition shadow-2xs ${
                          active
                            ? "border-emerald-400 ring-2 ring-emerald-200 bg-emerald-50/30"
                            : ready
                              ? "border-emerald-200 bg-emerald-50/20"
                              : "border-amber-300 bg-amber-50/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className={`flex h-5 w-5 items-center justify-center rounded-full shrink-0 ${
                                ready
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-amber-100 text-amber-800"
                              }`}>
                                {ready ? (
                                  <CheckIcon className="h-3 w-3" weight="bold" />
                                ) : (
                                  <WarningCircleIcon className="h-3.5 w-3.5 text-amber-700" weight="fill" />
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => prepareTemplateUpdate(t)}
                                title="Sửa giá trị trong template"
                                className="truncate text-left text-sm font-bold text-slate-900 underline-offset-2 hover:text-emerald-700 hover:underline cursor-pointer"
                              >
                                {t.name}
                              </button>
                            </div>
                            <p className="mt-0.5 ml-7 text-xs font-medium text-slate-500 truncate" title={t.original_filename}>
                              File: {t.original_filename}
                              {t.metadata?.variation && ` · Biến thể ${t.metadata.variation.theme}`}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!active && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase tracking-wider ${
                                  ready
                                    ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                                    : "bg-amber-100 text-amber-900 border border-amber-300"
                                }`}
                              >
                                {ready ? "Sẵn sàng" : "Chưa cấu hình"}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => prepareTemplateUpdate(t)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer"
                              title="Sửa giá trị đang lưu, không cần nạp lại file"
                            >
                              <PencilSimpleIcon className="h-3 w-3" weight="bold" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => prepareTemplateUpdate(t, "duplicate")}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 transition cursor-pointer"
                              title="Tạo template mới từ các giá trị của template này"
                            >
                              <CopyIcon className="h-3 w-3" weight="bold" />
                              Nhân bản
                            </button>
                            <a
                              href={`/api/templates/${encodeURIComponent(t.id)}/download`}
                              download
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition"
                              title={`Tải file Excel`}
                            >
                              <DownloadSimpleIcon className="h-3 w-3" weight="bold" />
                              Tải
                            </a>
                            <button
                              type="button"
                              onClick={() => prepareTemplateUpdate(t, "replace")}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 transition cursor-pointer"
                              title="Nạp đè file Excel mới cho template này"
                            >
                              <ArrowsClockwiseIcon className="h-3 w-3" weight="bold" />
                              Nạp lại
                            </button>
                            {ready && !active && (
                              <button
                                type="button"
                                onClick={() => {
                                  selectDestination(t.id);
                                  setShowAddTemplateModal(false);
                                }}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700 transition cursor-pointer shadow-2xs"
                              >
                                Chọn dùng
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteTemplate(t)}
                              className="rounded-lg bg-rose-50 border border-rose-200 px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                              title="Xóa template này"
                            >
                              Xóa
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <form onSubmit={handleAddTemplate} className="space-y-4">
              {pendingTemplateUpdate && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-black uppercase tracking-wider text-blue-700">{duplicatingTemplate ? "Nhân bản từ" : "Đang sửa template"}</p>
                      <p className="mt-0.5 truncate text-sm font-bold text-slate-900">{pendingTemplateUpdate.name}</p>
                      <p className="mt-1 text-xs font-medium leading-4 text-slate-600">
                        {duplicatingTemplate
                          ? "Đặt tên phôi mới, sửa giá trị cần khác rồi lưu. Template gốc giữ nguyên."
                          : "Sửa giá trị bên dưới rồi lưu. Chỉ áp dụng cho listing tạo sau khi lưu."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingTemplateUpdate(null);
                        setDuplicatingTemplate(false);
                        setNewTemplateFile(null);
                        setNewTemplatePhoiName("");
                        setTemplateRequiredFields(null);
                        setTemplateFieldValues({});
                        setTemplateScanError("");
                        if (templateFileInputRef.current) templateFileInputRef.current.value = "";
                      }}
                      className="shrink-0 rounded-lg p-1 text-blue-500 hover:bg-blue-100 hover:text-blue-700 cursor-pointer"
                      aria-label="Bỏ chế độ cập nhật template"
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                <div>
                  <label htmlFor="new-template-phoi-name" className="block text-sm font-bold text-slate-700 mb-1">
                    Tên Phôi *
                  </label>
                  <input
                    id="new-template-phoi-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={newTemplatePhoiName}
                    readOnly={Boolean(pendingTemplateUpdate) && !duplicatingTemplate}
                    onChange={(e) => setNewTemplatePhoiName(e.target.value)}
                    placeholder={duplicatingTemplate ? `Tên mới, ví dụ: ${pendingTemplateUpdate?.phoi_name} 2` : "Ví dụ: Glass Ornament hoặc Suncatcher"}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none read-only:bg-slate-100 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  />
                  {salesChannel === "FBM" && (!pendingTemplateUpdate || duplicatingTemplate) && (
                    <p className="mt-1 text-[13px] font-medium text-slate-700">
                      Gõ đúng tên nhãn phôi trên thẻ Trello để thẻ tự nhận template này.
                    </p>
                  )}
                </div>

                {editsSharedPhoi && (
                  <div>
                    <label htmlFor="template-shared-phoi" className="block text-sm font-bold text-slate-700 mb-1">
                      Phôi khác dùng chung template này
                    </label>
                    <input
                      id="template-shared-phoi"
                      type="text"
                      value={templateSharedPhoi}
                      onChange={(e) => setTemplateSharedPhoi(e.target.value)}
                      placeholder="Ví dụ: Suncatcher, Glass Ornament"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                    />
                    <p className="mt-1 text-[13px] font-medium text-slate-700">
                      Gõ đúng tên nhãn phôi trên thẻ Trello, cách nhau bằng dấu phẩy.
                    </p>
                  </div>
                )}

                <div className={duplicatingTemplate ? "hidden" : undefined}>
                  <label htmlFor="new-template-file" className="block text-sm font-bold text-slate-700 mb-1">
                    {pendingTemplateUpdate ? "Thay bằng file mới (.xlsx, .xlsm), không bắt buộc" : "Tải lên Blank Template (.xlsx, .xlsm) *"}
                  </label>
                  <input
                    ref={templateFileInputRef}
                    id="new-template-file"
                    type="file"
                    required={!pendingTemplateUpdate}
                    accept=".xlsx,.xlsm"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      setNewTemplateFile(file);
                      setTemplateRequiredFields(null);
                      setTemplateFieldValues({});
                      setTemplateScanError("");
                      const source = file || pendingTemplateUpdate;
                      if (source) void scanTemplate(source);
                    }}
                    className="w-full text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-emerald-50 file:px-4 file:py-2 file:text-sm file:font-bold file:text-emerald-700 hover:file:bg-emerald-100 cursor-pointer"
                  />
                </div>

                {scanningTemplate && (
                  <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-800" role="status">
                    <SpinnerIcon className="h-4 w-4 animate-spin" />
                    Đang quét ô viền đỏ và danh sách lựa chọn trong file Excel...
                  </div>
                )}

                {templateScanError && (
                  <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm font-semibold text-rose-700" role="alert">
                    {templateScanError}
                  </p>
                )}

                {templateRequiredFields !== null && !scanningTemplate && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    {templateRequiredFields.length > 0 && templateRequiredFields.every((f) => Boolean(f.default_value && f.default_value.trim())) ? (
                      <div className="mb-3 flex items-center gap-2 text-sm font-bold text-emerald-700 bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200">
                        <CheckIcon className="h-4 w-4 text-emerald-600 shrink-0" weight="bold" />
                        <span>Đã nạp sẵn {templateRequiredFields.length} giá trị. Bạn có thể sửa hoặc xác nhận.</span>
                      </div>
                    ) : (
                      <div className="mb-3">
                        <p className="text-sm font-extrabold text-slate-800">
                          {templateRequiredFields.some((field) => !field.optional)
                            ? `Cấu hình ${templateRequiredFields.filter((field) => !field.optional).length} trường bắt buộc:`
                            : templateRequiredFields.length > 0 ? "Thông tin phôi:" : "Không có trường nào cần điền thêm"}
                        </p>
                      </div>
                    )}

                    {templateRequiredFields.length > 0 && (
                      <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 md:grid-cols-2 lg:grid-cols-3">
                        {templateRequiredFields.map((field) => {
                          const fieldValue = templateFieldValues[field.id] || "";
                          const hasValue = Boolean(fieldValue.trim());
                          const fieldStateClassName = hasValue
                            ? "border-emerald-300 bg-emerald-50/60 hover:border-emerald-400"
                            : "border-slate-300 bg-white hover:border-slate-400";

                          return (
                            <div key={field.id} className="space-y-1">
                              <label
                                htmlFor={`template-field-${field.column}`}
                                className="flex min-h-4 items-center justify-between gap-2 text-[13px] font-bold text-slate-700"
                              >
                                <span>
                                  {field.label}{" "}
                                  {field.optional
                                    ? <span className="font-medium text-slate-500">(không bắt buộc)</span>
                                    : <span className="font-semibold text-rose-600">*</span>}
                                </span>
                                {hasValue && (
                                  <span className="shrink-0 text-emerald-700" title="Đã nhập">
                                    <CheckIcon className="h-4 w-4" weight="bold" aria-hidden="true" />
                                  </span>
                                )}
                              </label>
                              <TemplateFieldControl
                                id={`template-field-${field.column}`}
                                field={field}
                                options={dependentOptions[field.id]?.length ? dependentOptions[field.id] : field.options}
                                required={!field.optional}
                                value={fieldValue}
                                onChange={(value) => void changeTemplateField(field.id, value)}
                                className={fieldStateClassName}
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {templateRequiredFields !== null && !scanningTemplate && salesChannel === "FBM" && variationThemes.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-extrabold text-slate-800">
                      <input
                        type="checkbox"
                        checked={templateVariation !== null}
                        onChange={(event) => setTemplateVariation(
                          event.target.checked ? { theme: variationThemes[0] } : null,
                        )}
                        className="h-4 w-4 accent-emerald-600"
                      />
                      Cho phép listing parent/child
                    </label>
                    {templateVariation && (
                      <>
                        <label className="mt-3 block max-w-sm space-y-1 text-[13px] font-bold text-slate-700">
                          <span>Kiểu biến thể</span>
                          <select
                            value={templateVariation.theme}
                            onChange={(event) => setTemplateVariation({ theme: event.target.value })}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                          >
                            {variationThemes.map((theme) => <option key={theme} value={theme}>{theme}</option>)}
                          </select>
                        </label>
                        <p className="mt-2 text-[13px] font-medium text-slate-600">
                          Khi chạy, các thẻ cùng phần đầu SKU tự thành một bộ, thẻ đứng một mình là listing lẻ.{" "}
                          Ô Color tự điền bằng SKU.
                          {!/^COLOR(?:_NAME)?$/i.test(templateVariation.theme) &&
                            ` Bạn tự điền ${templateVariation.theme.split("/").filter((token) => !/^COLOR/i.test(token)).join(", ")} ở các ô màu vàng.`}
                        </p>
                      </>
                    )}
                  </div>
                )}

                {templateRequiredFields !== null && !scanningTemplate && optionalPrefilledFields.length > 0 && (
                  <details open={Boolean(pendingTemplateUpdate)} className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <summary className="cursor-pointer text-sm font-extrabold text-slate-800">
                      Dữ liệu có sẵn trong file ({optionalPrefilledFields.length} ô, không bắt buộc sửa)
                    </summary>
                    <p className="mb-3 mt-2 text-[13px] font-medium text-slate-600">
                      Giá trị ở đây ghi vào mọi SKU dùng template này. Để trống nếu không muốn ghi.
                    </p>
                    <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 md:grid-cols-2 lg:grid-cols-3">
                      {optionalPrefilledFields.map((field) => (
                        <div key={field.id} className="space-y-1">
                          <label htmlFor={`template-field-${field.column}`} className="block text-[13px] font-bold text-slate-700">
                            {field.label}
                          </label>
                          <TemplateFieldControl
                            id={`template-field-${field.column}`}
                            field={field}
                                options={dependentOptions[field.id]?.length ? dependentOptions[field.id] : field.options}
                            value={templateFieldValues[field.id] ?? ""}
                            onChange={(value) => void changeTemplateField(field.id, value)}
                            className="border-slate-300 bg-white hover:border-slate-400"
                          />
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
              <div className="sticky bottom-0 z-10 -mx-6 flex justify-end gap-2 border-t border-slate-100 bg-white px-6 py-4">
                <button
                  type="button"
                  onClick={() => {
                    templateScanRequestRef.current += 1;
                    setScanningTemplate(false);
                    setShowAddTemplateModal(false);
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={addingTemplate || scanningTemplate || !(newTemplateFile || pendingTemplateUpdate) || !templateFieldsComplete || newTemplatePhoiName.trim().length < 2}
                  className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white shadow-xs hover:bg-emerald-700 active:translate-y-px disabled:opacity-50 cursor-pointer"
                >
                  {addingTemplate && <SpinnerIcon className="h-4 w-4 animate-spin" />}
                  {duplicatingTemplate ? "Tạo bản sao" : pendingTemplateUpdate ? "Cập nhật Template Lẻ" : "Lưu Template Lẻ"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch History & Download Files Modal */}
      {showBatchHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col max-h-[85vh] overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-6 py-4 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
                  <ArchiveIcon size={20} weight="bold" />
                </span>
                <div>
                  <h3 className="text-base font-black text-slate-900">Lịch Sử Batch Listing & Tải File</h3>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <LarkListingNotifyButton />
                {batchHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={clearBatchHistory}
                    className="whitespace-nowrap text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1.5 rounded-lg font-bold transition cursor-pointer"
                  >
                    Xóa lịch sử
                  </button>
                )}
                <button
                  type="button"
                  data-tour="lst-history-modal-close"
                  onClick={() => setShowBatchHistoryModal(false)}
                  className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer"
                >
                  <XIcon size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body: History List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3.5 thin-scrollbar">
              {batchHistory.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center text-slate-400">
                  <div className="h-14 w-14 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-300 mb-3">
                    <ClockCounterClockwiseIcon size={32} weight="duotone" />
                  </div>
                  <p className="text-sm font-bold text-slate-700">Chưa có đợt chạy Batch nào trong lịch sử</p>
                  <p className="text-xs text-slate-400 max-w-sm mt-1">
                    Khi bạn chọn các thẻ và nhấn <strong>Batch Tạo Listing</strong>, hệ thống sẽ lưu file trên Trello và cho phép tải lại cả batch tại đây.
                  </p>
                </div>
              ) : (
                batchHistory.map((batch, index) => {
                  const dateStr = new Date(batch.createdAt).toLocaleString("vi-VN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                  });
                  const isDownloadingThis = downloadingZipBatchId === batch.id;
                  const isDownloadingExcel = downloadingExcelBatchId === batch.id;
                  const cardTemplates = batchCardTemplates({ ...batch, templateId: batch.templateId || templateId }, templates);
                  const files = [...new Set(Object.values(cardTemplates))].map((id): PhoiFile => {
                    const template = templates.find((item) => item.id === id);
                    return {
                      templateId: id,
                      name: template?.phoi_name || template?.name || "Template đã xoá",
                      cardIds: batch.cardIds.filter((cardId) => cardTemplates[cardId] === id),
                    };
                  });
                  const isDownloading = Boolean(downloadingZipBatchId || downloadingExcelBatchId);
                  // Lấy file server đã dựng sẵn lúc chạy xong. Lô lớn luôn đi đường này vì dựng tại chỗ sẽ quá thời gian chờ của trình duyệt.
                  const prebuilt = batch.salesChannel === "FBM"
                    && Boolean(batch.hasReadyFile || (batch.cardIds.length > 30 && batch.cardTemplateIds?.some(Boolean)));
                  const nothingToDownload = batch.successCount === 0;

                  return (
                    <div
                      key={batch.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs hover:shadow-xs hover:border-emerald-300 transition flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="rounded-md bg-emerald-50 px-2.5 py-0.5 text-xs font-black text-emerald-800 border border-emerald-200">
                            Batch #{batchHistory.length - index}
                          </span>
                          <span className="text-xs text-slate-400 font-semibold">• {dateStr}</span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                            {files.length > 1 ? `${files.length} phôi` : batch.templateName || batch.shopName}
                          </span>
                        </div>

                        <div className="text-xs font-semibold text-slate-800">
                          Thành công <span className="font-bold text-emerald-600">{batch.successCount}</span> / {batch.total} thẻ
                        </div>
                        {batch.failureReasons?.map((reason) => (
                          <p key={reason} className="text-xs font-semibold text-rose-700">{reason}</p>
                        ))}

                        {files.length > 1 && (
                          <PhoiFileList
                            files={files}
                            disabled={nothingToDownload || isDownloading}
                            onDownload={(file) => void downloadBatchZip(file.cardIds, batch.id, batch.shopId || shopId, file.templateId, cardTemplates)}
                          />
                        )}

                        {/* List of SKUs */}
                        {files.length < 2 && <div className="flex flex-wrap gap-1">
                          {batch.skus.slice(0, 8).map((sku, sIdx) => (
                            <span
                              key={sIdx}
                              className="font-mono text-[10px] font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200"
                            >
                              {sku}
                            </span>
                          ))}
                          {batch.skus.length > 8 && (
                            <span className="text-[10px] text-slate-400 font-bold self-center">
                              +{batch.skus.length - 8} thẻ khác
                            </span>
                          )}
                        </div>}
                      </div>

                      {/* Batch download actions */}
                      <div className="shrink-0 flex flex-col items-stretch gap-2">
                        {/* FBM: ZIP đã gộp mỗi phôi một file. FBA: ZIP là file từng thẻ nên còn cần bản gộp. */}
                        {batch.salesChannel !== "FBM" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await downloadBatchExcel(batch.cardIds, batch.id, batch.shopId || shopId, batch.templateId || templateId);
                          }}
                          disabled={nothingToDownload || Boolean(downloadingExcelBatchId || downloadingZipBatchId)}
                          className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-50"
                        >
                          {isDownloadingExcel ? (
                            <SpinnerIcon className="h-4 w-4 animate-spin" />
                          ) : (
                            <FileXlsIcon className="h-4 w-4" weight="bold" />
                          )}
                          <span>{isDownloadingExcel ? "Đang tạo Excel..." : "Tải Excel Tổng Hợp"}</span>
                        </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            if (prebuilt) window.open(`/api/trello/batch-jobs/${batch.id}/excel`, "_blank", "noopener");
                            else await downloadBatchZip(batch.cardIds, batch.id, batch.shopId || shopId, batch.templateId || templateId, cardTemplates);
                          }}
                          disabled={nothingToDownload || Boolean(downloadingZipBatchId || downloadingExcelBatchId)}
                          className="flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 text-xs font-black shadow-xs transition cursor-pointer disabled:opacity-50"
                        >
                          {isDownloadingThis ? (
                            <SpinnerIcon className="h-4 w-4 animate-spin" />
                          ) : (
                            <ArchiveIcon className="h-4 w-4" weight="bold" />
                          )}
                          <span>{isDownloadingThis ? "Đang tạo file..." : files.length > 1 ? `Tải tất cả (${files.length} file)` : batch.salesChannel === "FBM" || batch.cardIds.length === 1 ? "Tải File Excel" : "Tải 1 File ZIP"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="border-t border-slate-100 px-6 py-3.5 bg-slate-50 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                Lưu tối đa 30 đợt chạy Batch gần nhất
              </span>
              <button
                type="button"
                onClick={() => setShowBatchHistoryModal(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTab === "listing" && (
        <GuideAssistant
          screen="listing"
          title="Trợ lý hướng dẫn Listing"
          tours={LISTING_TOURS}
          context={{ page: "Bảng Trello Kanban · Tool Listing" }}
          contextChips={[
            selectedBrandName || "Chưa chọn Brand",
            selectedTemplate?.name || "Chưa chọn Template",
            `Mô hình AI: ${selectedModel}`,
          ]}
          suggestions={[
            "Quy trình tạo listing từ đầu tới cuối thế nào?",
            "Làm sao để chạy batch tạo listing nhiều thẻ?",
            "Template cần cấu hình là gì và sửa thế nào?",
            "Tải file Excel listing ở đâu?",
          ]}
        />
      )}
    </div>
  );
}
