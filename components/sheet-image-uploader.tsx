"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  ClipboardTextIcon,
  CloudArrowUpIcon,
  CopyIcon,
  ImageSquareIcon,
  LinkSimpleIcon,
  SpinnerGapIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";

interface SheetImageRecord {
  id: string;
  fileName: string;
  url: string;
  formula: string;
  width: number | null;
  height: number | null;
  size: number;
  uploadedAt: string;
}

interface PendingUpload {
  id: string;
  fileName: string;
  previewUrl: string;
  status: "uploading" | "error";
  error?: string;
}

const HISTORY_STORAGE_KEY = "nce_sheet_image_history_v1";
const AUTO_COPY_STORAGE_KEY = "nce_sheet_image_autocopy_v1";
const MAX_HISTORY_ITEMS = 30;

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function SheetImageUploader() {
  const [items, setItems] = useState<SheetImageRecord[]>([]);
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [autoCopyFormula, setAutoCopyFormula] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setItems(parsed.slice(0, MAX_HISTORY_ITEMS));
        }
        const savedAutoCopy = localStorage.getItem(AUTO_COPY_STORAGE_KEY);
        if (savedAutoCopy === "0") setAutoCopyFormula(false);
      } catch {
        // Bỏ qua lỗi đọc localStorage
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const persistItems = useCallback((next: SheetImageRecord[]) => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next.slice(0, MAX_HISTORY_ITEMS)));
    } catch {
      // Bỏ qua lỗi ghi localStorage
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3200);
  }, []);

  const markCopied = useCallback((key: string, message: string) => {
    setCopiedKey(key);
    showToast(message);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 2000);
  }, [showToast]);

  const uploadSingleFile = useCallback(
    async (file: File, autoCopyOnSuccess: boolean) => {
      const tempId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = URL.createObjectURL(file);
      const displayName = file.name || `anh-mockup-${new Date().toLocaleTimeString("vi-VN")}.png`;

      setPending((prev) => [
        { id: tempId, fileName: displayName, previewUrl, status: "uploading" },
        ...prev,
      ]);

      try {
        const formData = new FormData();
        formData.append("file", file, displayName);

        const response = await fetch("/api/sheet-image-upload", {
          method: "POST",
          body: formData,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data?.error || `Lỗi upload (${response.status})`);
        }

        const record: SheetImageRecord = {
          id: tempId,
          fileName: data.fileName || displayName,
          url: data.url,
          formula: data.formula,
          width: data.width ?? null,
          height: data.height ?? null,
          size: data.size ?? file.size,
          uploadedAt: new Date().toISOString(),
        };

        URL.revokeObjectURL(previewUrl);
        setPending((prev) => prev.filter((item) => item.id !== tempId));
        setItems((prev) => {
          const deduped = prev.filter((x) => x.url !== record.url);
          const next = [record, ...deduped].slice(0, MAX_HISTORY_ITEMS);
          persistItems(next);
          return next;
        });

        if (autoCopyOnSuccess) {
          const copied = await copyText(record.formula);
          if (copied) {
            markCopied(
              `formula:${record.id}`,
              "Đã tự động copy =IMAGE(...) — dán thẳng vào ô Google Sheet!",
            );
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Upload thất bại";
        setPending((prev) =>
          prev.map((item) =>
            item.id === tempId ? { ...item, status: "error", error: message } : item,
          ),
        );
      }
    },
    [markCopied, persistItems],
  );

  const handleFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter((file) =>
        file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name),
      );
      if (files.length === 0) {
        showToast("Vui lòng chọn tệp ảnh PNG, JPG hoặc WEBP.");
        return;
      }
      const shouldAutoCopy = autoCopyFormula && files.length === 1;
      for (const file of files) {
        void uploadSingleFile(file, shouldAutoCopy);
      }
    },
    [autoCopyFormula, showToast, uploadSingleFile],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const clipboardItems = event.clipboardData?.items;
      if (!clipboardItems) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(clipboardItems)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        event.preventDefault();
        handleFiles(imageFiles);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleFiles]);

  const handleCopy = async (key: string, text: string, message: string) => {
    const ok = await copyText(text);
    if (ok) {
      markCopied(key, message);
    } else {
      showToast("Trình duyệt không cho phép copy tự động, hãy bôi đen và Ctrl+C.");
    }
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      persistItems(next);
      return next;
    });
  };

  const handleClearAll = () => {
    setItems([]);
    persistItems([]);
  };

  const dismissPending = (id: string) => {
    setPending((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/80">
            <LinkSimpleIcon size={22} weight="duotone" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
              Up ảnh lấy link dán Google Sheet
            </h1>
            <p className="mt-0.5 text-[13px] font-medium text-slate-500">
              Up ảnh lên để lấy công thức <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-bold text-emerald-700">=IMAGE(&quot;...&quot;)</code> — dán thẳng vào ô Sheet là tự hiện ảnh ngay.
            </p>
          </div>
        </div>

        <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-bold text-slate-700 hover:bg-slate-100">
          <input
            type="checkbox"
            checked={autoCopyFormula}
            onChange={(e) => {
              const checked = e.target.checked;
              setAutoCopyFormula(checked);
              try {
                localStorage.setItem(AUTO_COPY_STORAGE_KEY, checked ? "1" : "0");
              } catch {
                // ignore
              }
            }}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          <span>Tự copy =IMAGE() khi up 1 ảnh</span>
        </label>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-[13px] font-bold text-white shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-150">
          <CheckIcon size={16} weight="bold" className="text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Dropzone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            handleFiles(e.dataTransfer.files);
          }
        }}
        className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all ${
          isDragging
            ? "border-emerald-500 bg-emerald-50/70 scale-[1.005]"
            : "border-slate-300 bg-white hover:border-emerald-400 hover:bg-emerald-50/30"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              handleFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/80 transition-transform group-hover:scale-105">
          <CloudArrowUpIcon size={30} weight="duotone" />
        </div>
        <p className="mt-3.5 text-[15px] font-extrabold text-slate-800">
          Kéo thả ảnh vào đây, bấm để chọn file, hoặc <span className="text-emerald-600">Ctrl+V / Cmd+V</span> để dán ảnh
        </p>
        <p className="mt-1 text-[12px] font-medium text-slate-500">
          Hỗ trợ PNG, JPG, WEBP (tối đa 20 MB/ảnh). Có thể chọn nhiều ảnh cùng lúc.
        </p>
      </div>

      {/* Pending / Uploading */}
      {pending.length > 0 && (
        <div className="space-y-2">
          {pending.map((item) => (
            <div
              key={item.id}
              className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${
                item.status === "error"
                  ? "border-rose-200 bg-rose-50/70"
                  : "border-slate-200 bg-white"
              }`}
            >
              <img
                src={item.previewUrl}
                alt={item.fileName}
                className="h-12 w-12 rounded-xl object-cover border border-slate-200 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-bold text-slate-800">{item.fileName}</p>
                {item.status === "uploading" ? (
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-600">
                    <SpinnerGapIcon size={14} className="animate-spin" />
                    Đang tải ảnh lên R2...
                  </p>
                ) : (
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-rose-600">
                    <WarningCircleIcon size={14} weight="fill" />
                    {item.error}
                  </p>
                )}
              </div>
              {item.status === "error" && (
                <button
                  type="button"
                  onClick={() => dismissPending(item.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-100 hover:text-rose-600 cursor-pointer"
                  title="Đóng"
                >
                  <TrashIcon size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Uploaded List */}
      {items.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImageSquareIcon size={18} weight="duotone" className="text-slate-600" />
              <h2 className="text-sm font-extrabold text-slate-800">
                Ảnh đã lấy link ({items.length})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {items.length >= 2 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "all-formulas",
                        items.map((x) => x.formula).join("\n"),
                        `Đã copy ${items.length} công thức =IMAGE(...) — dán vào cột Image trên Sheet!`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[12px] font-extrabold text-white shadow-xs transition hover:bg-emerald-700 cursor-pointer"
                  >
                    {copiedKey === "all-formulas" ? <CheckIcon size={14} weight="bold" /> : <ClipboardTextIcon size={14} weight="bold" />}
                    <span>Copy tất cả =IMAGE() ({items.length} dòng)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "all-urls",
                        items.map((x) => x.url).join("\n"),
                        `Đã copy ${items.length} link ảnh!`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                  >
                    {copiedKey === "all-urls" ? <CheckIcon size={14} weight="bold" className="text-emerald-600" /> : <CopyIcon size={14} />}
                    <span>Copy tất cả Link</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              >
                <TrashIcon size={14} />
                <span>Xoá lịch sử</span>
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {items.map((item) => {
              const formulaCopied = copiedKey === `formula:${item.id}`;
              const urlCopied = copiedKey === `url:${item.id}`;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs sm:flex-row sm:items-center"
                >
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
                    title="Mở ảnh gốc trong tab mới"
                  >
                    <img
                      src={item.url}
                      alt={item.fileName}
                      className="h-full w-full object-contain transition-transform group-hover:scale-105"
                    />
                  </a>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="truncate text-[13px] font-extrabold text-slate-900">
                        {item.fileName}
                      </p>
                      <span className="text-[11px] font-semibold text-slate-400">
                        {item.width && item.height ? `${item.width}×${item.height}px • ` : ""}
                        {formatBytes(item.size)}
                      </span>
                    </div>

                    {/* Formula row (Primary for Google Sheets) */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={item.formula}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-1.5 font-mono text-[12px] font-semibold text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            `formula:${item.id}`,
                            item.formula,
                            "Đã copy =IMAGE(...) — dán thẳng vào ô Google Sheet!",
                          )
                        }
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-extrabold transition cursor-pointer ${
                          formulaCopied
                            ? "bg-emerald-700 text-white"
                            : "bg-emerald-600 text-white hover:bg-emerald-700"
                        }`}
                      >
                        {formulaCopied ? <CheckIcon size={14} weight="bold" /> : <ClipboardTextIcon size={14} weight="bold" />}
                        <span>{formulaCopied ? "Đã copy!" : "Copy =IMAGE()"}</span>
                      </button>
                    </div>

                    {/* Raw URL row */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={item.url}
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-600 focus:outline-none focus:ring-2 focus:ring-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            `url:${item.id}`,
                            item.url,
                            "Đã copy link ảnh!",
                          )
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                      >
                        {urlCopied ? <CheckIcon size={14} weight="bold" className="text-emerald-600" /> : <CopyIcon size={14} />}
                        <span>{urlCopied ? "Đã copy" : "Copy Link"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        className="rounded-xl p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        title="Xoá khỏi danh sách"
                      >
                        <TrashIcon size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
