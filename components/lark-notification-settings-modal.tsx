"use client";

import {
  BellRingingIcon,
  CheckCircleIcon,
  LinkBreakIcon,
  LinkSimpleIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";

type Category = "listing" | "mockups" | "ppc" | "accounting";

type Snapshot = {
  botName: string;
  allowedCategories: Category[];
  personal: { linked: boolean };
  personalRules: Record<Category, boolean>;
};

const categories: Array<{ id: Category; label: string; hint: string }> = [
  { id: "listing", label: "Listing", hint: "Khi listing xử lý xong" },
  { id: "mockups", label: "Mockup", hint: "Khi mockup tạo xong" },
  { id: "ppc", label: "PPC", hint: "Khi action PPC bạn làm chạy xong" },
  { id: "accounting", label: "Kế toán", hint: "Thông báo của mảng kế toán" },
];

// Liên kết Lark bằng Lark OAuth (app/lark/connect/route.ts): bấm → Lark hỏi Đồng ý → tự liên kết.
const LARK_CONNECT_PATH = "/lark/connect";

const emptySnapshot: Snapshot = {
  botName: "",
  allowedCategories: [],
  personal: { linked: false },
  personalRules: { listing: false, mockups: false, ppc: false, accounting: false },
};

type SettingsResponse = {
  botName?: string;
  allowedCategories?: Category[];
  personal?: { linked?: boolean };
  personalRules?: Partial<Record<Category, boolean>>;
};

function readSnapshot(body: SettingsResponse, fallbackCategories: Category[], fallbackBotName = ""): Snapshot {
  return {
    botName: body.botName || fallbackBotName,
    allowedCategories: Array.isArray(body.allowedCategories) && body.allowedCategories.length > 0
      ? body.allowedCategories
      : fallbackCategories,
    personal: { linked: Boolean(body.personal?.linked) },
    personalRules: {
      listing: Boolean(body.personalRules?.listing),
      mockups: Boolean(body.personalRules?.mockups),
      ppc: Boolean(body.personalRules?.ppc),
      accounting: Boolean(body.personalRules?.accounting),
    },
  };
}

export function LarkNotificationSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [settings, setSettings] = useState<Snapshot>(emptySnapshot);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/lark", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Không thể tải cài đặt.");
      setSettings(readSnapshot(body, categories.map((c) => c.id)));
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Không thể tải cài đặt." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, open]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, open]);

  // Chỉ mở sau tương tác trên client → lúc render server luôn là null, không lệch hydrate.
  if (!open || typeof document === "undefined") return null;

  const visibleCategories = categories.filter((category) => settings.allowedCategories.includes(category.id));
  const linked = settings.personal.linked;

  // Tích / bỏ tích loại thông báo → lưu ngay.
  const saveRules = async (personalRules: Snapshot["personalRules"]) => {
    const previous = settings;
    setSettings((current) => ({ ...current, personalRules }));
    setNotice(null);
    try {
      const response = await fetch("/api/settings/lark", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ personalRules }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Không thể lưu cài đặt.");
      setSettings((current) => readSnapshot(body, current.allowedCategories, current.botName));
    } catch (error) {
      setSettings(previous);
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Không thể lưu cài đặt." });
    }
  };

  const unlink = async () => {
    if (!window.confirm("Huỷ liên kết Lark? Bot sẽ không nhận ra bạn và bạn sẽ không nhận thông báo qua Lark nữa.")) return;
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/lark", { method: "DELETE" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Không huỷ được liên kết.");
      setSettings((current) => readSnapshot(body, current.allowedCategories, current.botName));
      setNotice({ type: "success", text: "Đã huỷ liên kết Lark." });
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : "Không huỷ được liên kết." });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lark-settings-title"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
              <BellRingingIcon size={20} weight="duotone" />
            </span>
            <h2 id="lark-settings-title" className="text-base font-black text-slate-900">
              Cài đặt thông báo Lark
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <XIcon size={18} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {notice && (
            <div
              className={`mb-4 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
                notice.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {notice.type === "success" ? <CheckCircleIcon size={18} weight="fill" /> : <WarningCircleIcon size={18} weight="fill" />}
              <span>{notice.text}</span>
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs font-medium text-slate-500">Đang tải cấu hình...</div>
          ) : (
            <div className="space-y-5">
              {/* 1. Tài khoản Lark: trạng thái + Liên kết / Huỷ liên kết */}
              <section>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Tài khoản Lark</h3>
                <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 px-4 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${
                        linked ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"
                      }`}
                    >
                      {linked ? <CheckCircleIcon size={22} weight="fill" /> : <WarningCircleIcon size={22} weight="fill" />}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900">{linked ? "Đã liên kết" : "Chưa liên kết"}</p>
                      <p className="text-xs text-slate-500">
                        {linked
                          ? `Hỏi dữ liệu và nhận thông báo qua bot ${settings.botName || "Lark"}.`
                          : `Bấm Liên kết rồi chọn Đồng ý trên Lark. Bot ${settings.botName || "Lark"} sẽ nhắn báo khi xong.`}
                      </p>
                    </div>
                  </div>
                  {linked ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void unlink()}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                    >
                      <LinkBreakIcon size={15} weight="bold" /> {busy ? "Đang huỷ..." : "Huỷ liên kết"}
                    </button>
                  ) : (
                    <a
                      href={`${LARK_CONNECT_PATH}?return=${encodeURIComponent(window.location.pathname + window.location.search)}`}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3.5 text-xs font-bold text-white transition hover:bg-indigo-700"
                    >
                      <LinkSimpleIcon size={15} weight="bold" /> Liên kết Lark
                    </a>
                  )}
                </div>
              </section>

              {/* 2. Loại thông báo bot nhắn riêng (bật/tắt là lưu ngay) */}
              {linked ? (
                <section>
                  <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Nhận thông báo</h3>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {visibleCategories.map((category) => {
                      const isOn = Boolean(settings.personalRules?.[category.id]);
                      return (
                        <label
                          key={category.id}
                          className="flex cursor-pointer select-none items-center justify-between gap-4 px-4 py-3 transition hover:bg-slate-50"
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-800">{category.label}</span>
                            <span className="block text-xs text-slate-500">{category.hint}</span>
                          </span>
                          <input
                            type="checkbox"
                            role="switch"
                            checked={isOn}
                            onChange={(event) =>
                              void saveRules({ ...settings.personalRules, [category.id]: event.target.checked })
                            }
                            className="peer sr-only"
                          />
                          <span
                            aria-hidden="true"
                            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-300 ${
                              isOn ? "bg-indigo-600" : "bg-slate-300"
                            }`}
                          >
                            <span
                              className={`absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                                isOn ? "translate-x-[22px]" : "translate-x-[2px]"
                              }`}
                            />
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
