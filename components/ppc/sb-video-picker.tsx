"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MagnifyingGlass, UploadSimple, CircleNotch, Play, X } from "@phosphor-icons/react";

interface BrandAsset {
  assetId: string;
  assetName: string;
  assetUrl: string;
}
interface SearchResult {
  brandEntityId: string;
  brandName: string;
  assets: BrandAsset[];
  totalVideos: number;
  updatedAt: string | null;
  /** Dữ liệu cũ hơn 2 ngày (tính lúc tải kết quả) */
  stale?: boolean;
}

const sameAsset = (a: string, b: string) => !!a && !!b && a.split(":")[0].toLowerCase() === b.split(":")[0].toLowerCase();

// Tra tên video đang dùng: nhớ kết quả theo store + ID để nhiều SKU / nhiều lần mở không gọi lại
const lookupCache = new Map<string, Promise<BrandAsset | null>>();
function lookupVideo(store: string, id: string): Promise<BrandAsset | null> {
  const key = `${store}|${id.split(":")[0].toLowerCase()}`;
  let hit = lookupCache.get(key);
  if (!hit) {
    hit = fetchVideos(store, "", [id], 0).then((r) => r?.assets.find((a) => sameAsset(a.assetId, id)) ?? null);
    hit.then((v) => v ?? lookupCache.delete(key), () => lookupCache.delete(key));
    lookupCache.set(key, hit);
  }
  return hit;
}

async function fetchVideos(store: string, q: string, ids: string[], limit: number): Promise<SearchResult | null> {
  const params = new URLSearchParams({ store, q, limit: String(limit) });
  if (ids.length) params.set("ids", ids.join(","));
  const res = await fetch(`/api/ppc/brand-assets?${params}`, { cache: "no-store" });
  const json = await res.json().catch(() => null);
  if (!json?.success) return null;
  const data = json.data as SearchResult;
  return { ...data, stale: data.updatedAt ? Date.now() - new Date(data.updatedAt).getTime() > 2 * 86_400_000 : false };
}

/**
 * Ô "Video Media IDs" của SB05: sửa tay, hoặc tìm theo tên video trong thư viện Brand Asset của store (nạp từ bulk file),
 * xem trước video đang dùng. Giá trị chỉ dùng cho lần lên camp này (không ghi vào BẢNG MÃ).
 */
export function SbVideoPicker({
  storeName,
  value,
  fromTable = false,
  tableValue = "",
  onChange,
  onReset,
  clearable = true,
  notify,
  inputCls,
}: {
  storeName: string;
  /** Giá trị đang dùng (đã tính ghi đè hoặc BẢNG MÃ) */
  value: string;
  /** Có phải đang lấy từ BẢNG MÃ (chưa ghi đè) */
  fromTable?: boolean;
  /** Giá trị video trong BẢNG MÃ (để quay về sau khi đổi / xoá) */
  tableValue?: string;
  onChange: (v: string) => void;
  /** Bỏ ghi đè, dùng lại BẢNG MÃ */
  onReset?: () => void;
  /** false: ẩn dấu X (video đang lấy từ BẢNG MÃ, chỉ cho đổi sang video khác hoặc quay về BẢNG MÃ) */
  clearable?: boolean;
  notify: (message: string, type?: "success" | "error") => void;
  inputCls: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [currentRaw, setCurrent] = useState<BrandAsset | null>(null);
  const [loading, setLoading] = useState(false);
  // Giá trị đổi sang video khác thì kết quả tra cũ không còn đúng
  const current = currentRaw && sameAsset(currentRaw.assetId, value.split(",")[0]?.trim() ?? "") ? currentRaw : null;
  const [uploading, setUploading] = useState(false);
  const [uploadedAt, setUploadedAt] = useState(0);
  const [preview, setPreview] = useState<BrandAsset | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [previewCurrent, setPreviewCurrent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Tra tên / link xem trước của video đang dùng
  useEffect(() => {
    const id = value.split(",")[0]?.trim();
    if (!id || !storeName) return;
    let cancelled = false;
    // Chờ ngừng gõ rồi mới tra (ID chưa gõ xong thì khỏi gọi)
    const t = setTimeout(() => void lookupVideo(storeName, id).then((a) => !cancelled && setCurrent(a)), 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [value, storeName, uploadedAt]);

  const search = useCallback(
    async (text: string) => {
      setLoading(true);
      setResult(await fetchVideos(storeName, text, [], 30));
      setLoading(false);
    },
    [storeName],
  );

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void search(q), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [open, q, search]);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/ppc/brand-assets", { method: "POST", body: form });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error || json?.message || "Không nạp được file.");
      const brands = json.data.brands as Array<{ brandName: string; videos: number }>;
      notify(`Đã nạp Brand Asset: ${brands.map((b) => `${b.brandName || "brand"} ${b.videos} video`).join(", ")}`, "success");
      lookupCache.clear();
      setUploadedAt(Date.now());
      await search(q);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Không nạp được file.", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="col-span-2 min-w-0">
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-bold text-slate-700">
            Video Media IDs {fromTable && value ? <span className="font-normal text-slate-400">· từ BẢNG MÃ</span> : null}
          </span>
          <div className="relative">
            <input
              value={value}
              placeholder="amzn1.assetlibrary.asset1…"
              onChange={(e) => onChange(e.target.value)}
              className={`${inputCls} w-full pr-7 font-mono text-xs ${value.trim() ? "" : "border-rose-300"}`}
            />
            {value && clearable && (
              <button
                type="button"
                title="Xoá video"
                onClick={() => {
                  onChange("");
                  setPreviewCurrent(false);
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 cursor-pointer hover:bg-slate-100 hover:text-slate-700"
              >
                <X size={12} weight="bold" />
              </button>
            )}
          </div>
        </label>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 cursor-pointer hover:bg-indigo-100"
        >
          <MagnifyingGlass size={13} weight="bold" /> Tìm video
        </button>
      </div>

      {onReset && !fromTable && tableValue && value.trim() !== tableValue.trim() && (
        <button type="button" onClick={onReset} className="mt-1 text-xs text-indigo-600 cursor-pointer hover:underline">
          ↺ Dùng lại video trong BẢNG MÃ
        </button>
      )}
      {value.trim() && (
        <div className="mt-1.5 flex items-center gap-2 text-xs">
          {current ? (
            <>
              <span className="min-w-0 truncate font-semibold text-slate-700" title={current.assetName}>🎬 {current.assetName}</span>
              <button type="button" onClick={() => setPreviewCurrent((p) => !p)} className="flex shrink-0 items-center gap-0.5 text-indigo-600 cursor-pointer hover:underline">
                <Play size={11} weight="fill" /> {previewCurrent ? "Ẩn" : "Xem trước"}
              </button>
            </>
          ) : (
            <span className="text-slate-400">Không thấy video này trong thư viện Brand Asset của store (hoặc chưa nạp file).</span>
          )}
        </div>
      )}
      {previewCurrent && current && <video src={current.assetUrl} controls preload="metadata" className="mt-1.5 max-h-56 rounded-lg bg-black" />}

      {open &&
        createPortal(
          // Cửa sổ nổi ra body: không bị khung cuộn của bảng / drawer cắt mất
          <div className="fixed inset-0 z-[400] flex items-center justify-center bg-slate-900/50 p-4" onMouseDown={() => setOpen(false)}>
            <div
              className="flex max-h-[86vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 border-b border-slate-100 p-3">
                <span className="shrink-0 text-sm font-extrabold text-slate-800">Chọn video SB05</span>
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Tìm theo tên video (asset name)…"
                  className={`${inputCls} min-w-0 flex-1 py-1 text-xs`}
                />
                <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  title="Tải bulk file (bulk-….xlsx) từ Amazon Ads có sheet Brand Assets Data"
                  className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600 cursor-pointer hover:bg-slate-50 disabled:opacity-50"
                >
                  {uploading ? <CircleNotch size={12} className="animate-spin" /> : <UploadSimple size={12} weight="bold" />} Tải file Brand Asset
                </button>
                <button type="button" title="Đóng" onClick={() => setOpen(false)} className="shrink-0 rounded p-1 text-slate-400 cursor-pointer hover:bg-slate-100 hover:text-slate-700">
                  <X size={16} weight="bold" />
                </button>
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 md:grid-cols-[1fr_20rem]">
                <div className="min-h-[12rem] overflow-y-auto md:max-h-[60vh]">
                  {loading && !result ? (
                    <div className="py-6 text-center text-xs text-slate-400">Đang tìm…</div>
                  ) : result && !result.brandEntityId ? (
                    <div className="py-6 text-center text-xs text-amber-700">Store chưa có Brand Entity ID — điền ở phần “Brand Entity ID &amp; Logo theo store” trước.</div>
                  ) : result && result.totalVideos === 0 ? (
                    <div className="py-6 text-center text-xs text-amber-700">Chưa có video nào của {result.brandName || "brand"} — bấm “Tải file Brand Asset” để nạp bulk file.</div>
                  ) : result && result.assets.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">Không có video nào khớp (brand có {result.totalVideos} video).</div>
                  ) : (
                    result?.assets.map((a) => (
                      <div
                        key={a.assetId}
                        className={`flex items-center gap-2 rounded px-1.5 py-1 hover:bg-indigo-50 ${sameAsset(a.assetId, value) ? "bg-indigo-50" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (preview?.assetId !== a.assetId) setVideoLoading(true);
                            setPreview(a);
                          }}
                          className={`min-w-0 flex-1 truncate text-left text-xs cursor-pointer ${preview?.assetId === a.assetId ? "font-bold text-indigo-700" : "text-slate-800"}`}
                          title={`${a.assetName} — bấm để xem trước`}
                        >
                          {a.assetName}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onChange(a.assetId);
                            setOpen(false);
                          }}
                          className="shrink-0 rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer hover:bg-indigo-700"
                        >
                          Chọn
                        </button>
                      </div>
                    ))
                  )}
                </div>
                <div className="min-w-0 rounded-xl bg-slate-50 p-2">
                  {preview ? (
                    <>
                      <div className="relative">
                        <video
                          key={preview.assetId}
                          src={preview.assetUrl}
                          controls
                          autoPlay
                          preload="auto"
                          onLoadedData={() => setVideoLoading(false)}
                          onError={() => setVideoLoading(false)}
                          className="max-h-[50vh] w-full rounded-lg bg-black"
                        />
                        {videoLoading && (
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 text-xs font-semibold text-white">
                            <CircleNotch size={18} className="mr-1.5 animate-spin" /> Đang tải video…
                          </div>
                        )}
                      </div>
                      <div className="mt-1.5 break-all text-[11px] font-semibold text-slate-600">{preview.assetName}</div>
                      <button
                        type="button"
                        onClick={() => {
                          onChange(preview.assetId);
                          setOpen(false);
                        }}
                        className="mt-2 w-full rounded-lg bg-indigo-600 py-1.5 text-xs font-bold text-white cursor-pointer hover:bg-indigo-700"
                      >
                        Chọn video này
                      </button>
                    </>
                  ) : (
                    <div className="py-10 text-center text-xs text-slate-400">Bấm tên một video để xem trước, bấm “Chọn” để dùng</div>
                  )}
                </div>
              </div>
              {result && result.totalVideos > 0 && (
                <div className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
                  {result.brandName} · {result.totalVideos} video · chọn để điền Video Media IDs (chỉ lần này)
                  {result.updatedAt && (
                    <span className={result.stale ? "ml-2 font-semibold text-amber-600" : "ml-2"}>
                      · Cập nhật {new Date(result.updatedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      {result.stale ? " (đã cũ, video mới có thể chưa có)" : ""}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
