"use client";

import { BellRingingIcon, BellSlashIcon, LinkSimpleIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";

type LarkState = { linked: boolean; listing: boolean };
type SettingsResponse = {
  error?: string;
  personal?: { linked?: boolean };
  personalRules?: { listing?: boolean };
};

async function requestSettings(init?: RequestInit): Promise<LarkState> {
  const response = await fetch("/api/settings/lark", { cache: "no-store", ...init });
  const body = (await response.json().catch(() => ({}))) as SettingsResponse;
  if (!response.ok) throw new Error(body.error || "Không thể tải hoặc lưu cài đặt Lark.");
  return { linked: Boolean(body.personal?.linked), listing: Boolean(body.personalRules?.listing) };
}

// Chỉ gửi mục listing: server giữ nguyên các loại thông báo khác.
const saveListingRule = (listing: boolean) =>
  requestSettings({
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ personalRules: { listing } }),
  });

/** Nhận tin Lark khi listing xong. Cùng cài đặt với mục Listing trong "Cài đặt thông báo Lark". */
export function LarkListingNotifyButton() {
  const [state, setState] = useState<LarkState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    requestSettings()
      .then((next) => active && setState(next))
      .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, []);

  const handleClick = async () => {
    setBusy(true);
    setError(null);
    try {
      const current = state ?? (await requestSettings());
      setState(current);
      if (!current.linked) {
        // Bật sẵn mục Listing để liên kết xong là nhận tin ngay, không phải bấm thêm lần nữa.
        await saveListingRule(true);
        const returnPath = window.location.pathname + window.location.search;
        // Route này chuyển hướng sang trang Lark nên phải tải cả trang, không dùng router.push.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(`/lark/connect?return=${encodeURIComponent(returnPath)}`);
      } else if (state) {
        // Chưa tải được trạng thái thì lần bấm này chỉ tải lại, không đổi cài đặt.
        setState(await saveListingRule(!current.listing));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể lưu cài đặt Lark.");
    }
    setBusy(false);
  };

  if (!state && !error) return null;

  const isOn = Boolean(state?.linked && state.listing);
  const Icon = !state?.linked ? LinkSimpleIcon : isOn ? BellRingingIcon : BellSlashIcon;
  const label = !state ? "Thử lại Lark" : !state.linked ? "Kết nối Lark" : isOn ? "Báo Lark: Bật" : "Báo Lark: Tắt";

  return (
    <div className="flex flex-col items-end">
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={busy}
        aria-pressed={state?.linked ? isOn : undefined}
        title="Nhận tin nhắn Lark khi listing chạy xong hoặc bị lỗi"
        className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
          isOn
            ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
        }`}
      >
        <Icon size={15} weight="bold" />
        {label}
      </button>
      {error && <span role="alert" className="mt-1 max-w-48 text-right text-[11px] font-semibold text-rose-600">{error}</span>}
    </div>
  );
}
