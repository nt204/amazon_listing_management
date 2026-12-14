"use client";

import { useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { WarningCircleIcon, XIcon } from "@phosphor-icons/react";

const STORAGE_KEY = "acc_available_alert_v1";
const CHANGE_EVENT = "acc-available-alert-changed";
const API_URL = "/api/accounting/financials/available-alert";

export interface AvailableAlertConfig {
  globalThreshold: number | null;
  skuThresholds: Record<string, number>;
}

const EMPTY_CONFIG: AvailableAlertConfig = {
  globalThreshold: null,
  skuThresholds: {},
};

export type AvailableAlertTarget =
  | { mode: "global" }
  | { mode: "sku"; sku: string; availableNow: number };

let cachedRaw: string | null | undefined;
let cachedConfig: AvailableAlertConfig = EMPTY_CONFIG;
let remoteFetchPromise: Promise<void> | null = null;
let hasLocalMutation = false;

function skuKey(storeId: string, sku: string): string {
  return `${storeId}:${sku}`;
}

export function loadAvailableAlertConfig(): AvailableAlertConfig {
  if (typeof window === "undefined") return EMPTY_CONFIG;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedConfig;
    cachedRaw = raw;
    if (!raw) {
      cachedConfig = EMPTY_CONFIG;
      return cachedConfig;
    }
    const parsed = JSON.parse(raw);
    const globalThreshold =
      typeof parsed?.globalThreshold === "number" && Number.isFinite(parsed.globalThreshold) && parsed.globalThreshold >= 0
        ? parsed.globalThreshold
        : null;
    const skuThresholds: Record<string, number> = {};
    if (parsed?.skuThresholds && typeof parsed.skuThresholds === "object") {
      for (const [k, v] of Object.entries(parsed.skuThresholds)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          skuThresholds[k] = v;
        }
      }
    }
    cachedConfig = { globalThreshold, skuThresholds };
    return cachedConfig;
  } catch {
    return EMPTY_CONFIG;
  }
}

export function saveAvailableAlertConfig(config: AvailableAlertConfig): void {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.stringify(config);
    localStorage.setItem(STORAGE_KEY, raw);
    cachedRaw = raw;
    cachedConfig = config;
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

async function fetchRemoteAlertConfig(): Promise<void> {
  if (typeof window === "undefined" || remoteFetchPromise) return remoteFetchPromise ?? undefined;
  remoteFetchPromise = (async () => {
    try {
      const res = await fetch(API_URL, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as AvailableAlertConfig;
      if (!hasLocalMutation) {
        saveAvailableAlertConfig(data);
      }
    } catch {
      // keep local cache on network error
    }
  })();
  return remoteFetchPromise;
}

function subscribeAlertConfig(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function getServerSnapshot(): AvailableAlertConfig {
  return EMPTY_CONFIG;
}

export function useAvailableAlertConfig() {
  const alertConfig = useSyncExternalStore(
    subscribeAlertConfig,
    loadAvailableAlertConfig,
    getServerSnapshot
  );

  useEffect(() => {
    void fetchRemoteAlertConfig();
  }, []);

  const updateAlertConfig = useCallback((updater: (prev: AvailableAlertConfig) => AvailableAlertConfig) => {
    hasLocalMutation = true;
    const next = updater(loadAvailableAlertConfig());
    saveAvailableAlertConfig(next);
    void fetch(API_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    }).catch((err) => {
      console.error("Failed to save available alert config:", err);
    });
  }, []);

  return { alertConfig, updateAlertConfig };
}

export function hasCustomAvailableThreshold(
  config: AvailableAlertConfig,
  storeId: string,
  sku: string
): boolean {
  return Object.prototype.hasOwnProperty.call(config.skuThresholds, skuKey(storeId, sku));
}

export function getEffectiveAvailableThreshold(
  config: AvailableAlertConfig,
  storeId: string,
  sku: string
): number | null {
  const key = skuKey(storeId, sku);
  if (Object.prototype.hasOwnProperty.call(config.skuThresholds, key)) {
    return config.skuThresholds[key];
  }
  return config.globalThreshold;
}

export function isAvailableAlert(
  config: AvailableAlertConfig,
  storeId: string,
  sku: string,
  availableNow: number
): boolean {
  const threshold = getEffectiveAvailableThreshold(config, storeId, sku);
  if (threshold === null || !Number.isFinite(threshold)) return false;
  return availableNow <= threshold;
}

interface AvailableAlertModalProps {
  target: AvailableAlertTarget | null;
  storeId: string;
  config: AvailableAlertConfig;
  onUpdate: (updater: (prev: AvailableAlertConfig) => AvailableAlertConfig) => void;
  onClose: () => void;
}

export function AvailableAlertModal({
  target,
  storeId,
  config,
  onUpdate,
  onClose,
}: AvailableAlertModalProps) {
  if (!target) return null;
  const modalKey = target.mode === "global" ? "global" : `${storeId}:${target.sku}`;
  return (
    <AvailableAlertModalBody
      key={modalKey}
      target={target}
      storeId={storeId}
      config={config}
      onUpdate={onUpdate}
      onClose={onClose}
    />
  );
}

function AvailableAlertModalBody({
  target,
  storeId,
  config,
  onUpdate,
  onClose,
}: Omit<AvailableAlertModalProps, "target"> & { target: AvailableAlertTarget }) {
  const isGlobal = target.mode === "global";
  const initialNum = isGlobal
    ? config.globalThreshold
    : config.skuThresholds[skuKey(storeId, target.sku)] ?? config.globalThreshold;
  const [value, setValue] = useState(initialNum !== null ? String(initialNum) : "20");
  const hasCustom = !isGlobal && hasCustomAvailableThreshold(config, storeId, target.sku);

  const handleSave = () => {
    const trimmed = value.trim();
    if (trimmed === "") {
      if (isGlobal) {
        onUpdate((prev) => ({ ...prev, globalThreshold: null }));
      } else {
        const key = skuKey(storeId, target.sku);
        onUpdate((prev) => {
          const nextSkus = { ...prev.skuThresholds };
          delete nextSkus[key];
          return { ...prev, skuThresholds: nextSkus };
        });
      }
      onClose();
      return;
    }

    const num = Math.floor(Number(trimmed));
    if (!Number.isFinite(num) || num < 0) return;

    if (isGlobal) {
      onUpdate((prev) => ({ ...prev, globalThreshold: num }));
    } else {
      const key = skuKey(storeId, target.sku);
      onUpdate((prev) => ({
        ...prev,
        skuThresholds: { ...prev.skuThresholds, [key]: num },
      }));
    }
    onClose();
  };

  const handleClear = () => {
    if (isGlobal) {
      onUpdate((prev) => ({ ...prev, globalThreshold: null }));
    } else {
      const key = skuKey(storeId, target.sku);
      onUpdate((prev) => {
        const nextSkus = { ...prev.skuThresholds };
        delete nextSkus[key];
        return { ...prev, skuThresholds: nextSkus };
      });
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <WarningCircleIcon size={16} className="text-rose-600" weight="bold" />
              <span>{isGlobal ? "Ngưỡng cảnh báo Available now" : "Ngưỡng cảnh báo riêng SKU"}</span>
            </h3>
            {!isGlobal && (
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                {target.sku} · Available: <strong className="text-slate-800">{target.availableNow}</strong>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <XIcon size={16} weight="bold" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700">
            Cảnh báo đỏ khi Available ≤ (units)
          </label>
          <input
            type="number"
            min={0}
            step={1}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSave();
              if (e.key === "Escape") onClose();
            }}
            placeholder="Ví dụ: 20"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-rose-500 focus:outline-hidden"
          />
          {!isGlobal && (
            <p className="text-[11px] text-slate-500">
              Ngưỡng chung hiện tại:{" "}
              {config.globalThreshold !== null ? `≤ ${config.globalThreshold} units` : "Chưa bật"}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
          {(isGlobal ? config.globalThreshold !== null : hasCustom) ? (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              {isGlobal ? "Tắt cảnh báo" : "Dùng ngưỡng chung"}
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer"
            >
              Lưu
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
