"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RequestActor } from "@/lib/auth";

/** Tên mặc định khi tài khoản chưa lưu: phần trước @ của email, hoặc chữ đầu của tên hiển thị. */
export function defaultLauncherName(actor?: RequestActor): string {
  const raw = actor?.displayName?.trim();
  if (!raw) return "Loan";
  const part = raw.includes("@")
    ? raw.split("@")[0].replace(/[^a-zA-Z0-9]/g, "")
    : raw.replace(/[^a-zA-Z0-9\s]/g, "").trim().split(/\s+/)[0];
  return part ? part.charAt(0).toUpperCase() + part.slice(1) : "Loan";
}

function legacyKey(actor?: RequestActor): string {
  const id = (actor?.userId || actor?.displayName || "default").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return `ppc_sale_kw_username_${id}`;
}

function readLegacy(actor?: RequestActor): string {
  try {
    return localStorage.getItem(legacyKey(actor))?.trim() || "";
  } catch {
    return "";
  }
}

function saveToServer(name: string) {
  return fetch("/api/ppc/launch-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ launcherName: name }),
  }).catch(() => undefined);
}

/**
 * Ô "Người làm" trong tên camp, lưu theo tài khoản trên server (đổi máy / trình duyệt vẫn giữ).
 * Tên đã lưu ở trình duyệt từ trước (localStorage) được chuyển lên server ở lần mở đầu tiên.
 */
export function useLauncherName(actor?: RequestActor) {
  const userKey = actor?.userId || actor?.displayName || "";
  const [name, setNameState] = useState(() => (typeof window === "undefined" ? "" : readLegacy(actor)) || defaultLauncherName(actor));
  const editedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    editedRef.current = false;
    const legacy = readLegacy(actor);
    fetch("/api/ppc/launch-settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { launcherName?: string } | null) => {
        if (cancelled || editedRef.current || !data) return;
        const saved = String(data.launcherName || "").trim();
        if (saved) {
          setNameState(saved);
          try { localStorage.setItem(legacyKey(actor), saved); } catch { }
        } else if (legacy) {
          void saveToServer(legacy);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const setName = useCallback((value: string) => {
    editedRef.current = true;
    setNameState(value);
    try { localStorage.setItem(legacyKey(actor), value); } catch { }
    if (timerRef.current) clearTimeout(timerRef.current);
    // Ô trống thì không lưu đè: tên camp tự quay về tên mặc định
    if (!value.trim()) return;
    timerRef.current = setTimeout(() => { void saveToServer(value); }, 600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userKey]);

  return [name, setName] as const;
}
