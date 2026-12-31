"use client";
// Lựa chọn FBA/FBM của Nghiên cứu ngách nhớ theo tài khoản (/api/settings/ui-preferences): nút Thường / FBM ở hộp thêm
// yêu cầu quét, bộ lọc FBA/FBM ở Khám phá ngách, nút tích "Chỉ hiện có số bán" ở trang chi tiết ngách.
import { useCallback, useEffect, useRef, useState } from "react";

export interface NichePrefs {
  nicheScanFbm: boolean;
  nicheFulfillment: "" | "fba" | "fbm";
  nicheWithSalesOnly: boolean;
  nichePersonalizedOnly: boolean;
}

const URL = "/api/settings/ui-preferences";
let saved: Promise<Partial<NichePrefs>> | null = null;

function loadPrefs(): Promise<Partial<NichePrefs>> {
  saved ??= fetch(URL, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((b: { preferences?: Partial<NichePrefs> }) => b.preferences ?? {})
    .catch(() => {
      saved = null; // lần mở sau thử lại
      return {};
    });
  return saved;
}

/** Như useState, nhưng lấy lựa chọn đã lưu khi mở màn và lưu lại mỗi lần đổi. */
export function useNichePref<K extends keyof NichePrefs>(key: K, initial: NichePrefs[K]): [NichePrefs[K], (v: NichePrefs[K]) => void] {
  const [value, setValue] = useState<NichePrefs[K]>(initial);
  // Người dùng đã bấm chọn trước khi tải xong → giữ lựa chọn vừa bấm
  const touched = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void loadPrefs().then((p) => {
      const v = p[key];
      if (!cancelled && !touched.current && v !== undefined) setValue(v as NichePrefs[K]);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const change = useCallback(
    (v: NichePrefs[K]) => {
      touched.current = true;
      setValue(v);
      saved = loadPrefs().then((p) => ({ ...p, [key]: v }));
      // Lưu lỗi thì chỉ mất phần nhớ, lựa chọn đang bấm vẫn dùng được
      fetch(URL, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: v }) }).catch(() => {});
    },
    [key],
  );
  return [value, change];
}
