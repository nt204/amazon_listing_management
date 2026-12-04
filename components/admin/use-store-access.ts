"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * Quyền theo store PPC của từng nhân viên (Hỏi đáp Lark, nhận thông báo Action PPC).
 * Dữ liệu từ /api/admin/ppc-store-access; sửa trên bộ nhớ rồi lưu một lần (PUT thay toàn bộ grants).
 */
export type StoreAccessStore = { id: string; name: string };
export type StoreAccessGrant = {
  storeId: string;
  actorId: string;
  canAskLark: boolean;
  receiveActionNotifications: boolean;
};
export type StoreAccessField = "canAskLark" | "receiveActionNotifications";

const grantKey = (storeId: string, actorId: string) => `${storeId}:${actorId}`;

const emptyGrant = (storeId: string, actorId: string): StoreAccessGrant => ({
  storeId,
  actorId,
  canAskLark: false,
  receiveActionNotifications: false,
});

export function storeShortName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 6) return trimmed.toUpperCase();
  const match = trimmed.match(/^([A-Za-z0-9]{3,6})/);
  return (match ? match[1] : trimmed.slice(0, 5)).toUpperCase();
}

export function useStoreAccess() {
  const [stores, setStores] = useState<StoreAccessStore[]>([]);
  const [grants, setGrants] = useState<Map<string, StoreAccessGrant>>(new Map());
  const [initialGrants, setInitialGrants] = useState<Map<string, StoreAccessGrant>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/ppc-store-access", { cache: "no-store" });
      const body = (await response.json()) as { stores?: StoreAccessStore[]; grants?: StoreAccessGrant[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Không thể tải phân quyền store.");
      const map = new Map((body.grants || []).map((grant) => [grantKey(grant.storeId, grant.actorId), { ...grant }]));
      setStores(body.stores || []);
      setGrants(map);
      setInitialGrants(new Map(map));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Không thể tải phân quyền store.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const getGrant = useCallback(
    (storeId: string, actorId: string) => grants.get(grantKey(storeId, actorId)) ?? emptyGrant(storeId, actorId),
    [grants],
  );

  /** Số store đang bật từng quyền của một người. */
  const summaryFor = useCallback(
    (actorId: string) => {
      let lark = 0;
      let action = 0;
      for (const store of stores) {
        const grant = grants.get(grantKey(store.id, actorId));
        if (grant?.canAskLark) lark += 1;
        if (grant?.receiveActionNotifications) action += 1;
      }
      return { lark, action, total: stores.length };
    },
    [grants, stores],
  );

  const toggle = useCallback((storeId: string, actorId: string, field: StoreAccessField) => {
    setGrants((current) => {
      const next = new Map(current);
      const key = grantKey(storeId, actorId);
      const prev = next.get(key) ?? emptyGrant(storeId, actorId);
      next.set(key, { ...prev, [field]: !prev[field] });
      return next;
    });
  }, []);

  /** Bật/tắt một quyền (hoặc cả hai khi field = null) ở mọi store cho một người. */
  const setAllForUser = useCallback(
    (actorId: string, field: StoreAccessField | null, value: boolean) => {
      setGrants((current) => {
        const next = new Map(current);
        for (const store of stores) {
          const key = grantKey(store.id, actorId);
          const prev = next.get(key) ?? emptyGrant(store.id, actorId);
          next.set(
            key,
            field ? { ...prev, [field]: value } : { ...prev, canAskLark: value, receiveActionNotifications: value },
          );
        }
        return next;
      });
    },
    [stores],
  );

  const copyFromUser = useCallback(
    (sourceId: string, targetId: string) => {
      setGrants((current) => {
        const next = new Map(current);
        for (const store of stores) {
          const source = current.get(grantKey(store.id, sourceId)) ?? emptyGrant(store.id, sourceId);
          next.set(grantKey(store.id, targetId), {
            storeId: store.id,
            actorId: targetId,
            canAskLark: source.canAskLark,
            receiveActionNotifications: source.receiveActionNotifications,
          });
        }
        return next;
      });
    },
    [stores],
  );

  const changedCount = useMemo(() => {
    let diffs = 0;
    for (const key of new Set([...grants.keys(), ...initialGrants.keys()])) {
      const a = grants.get(key);
      const b = initialGrants.get(key);
      if (Boolean(a?.canAskLark) !== Boolean(b?.canAskLark) || Boolean(a?.receiveActionNotifications) !== Boolean(b?.receiveActionNotifications)) {
        diffs += 1;
      }
    }
    return diffs;
  }, [grants, initialGrants]);

  useEffect(() => {
    if (changedCount === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changedCount]);

  const save = useCallback(async () => {
    setSaving(true);
    setError("");
    try {
      const payload = Array.from(grants.values()).filter((g) => g.canAskLark || g.receiveActionNotifications);
      const response = await fetch("/api/admin/ppc-store-access", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grants: payload }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Không thể lưu phân quyền store.");
      setInitialGrants(new Map(grants));
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Không thể lưu phân quyền store.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [grants]);

  const reset = useCallback(() => setGrants(new Map(initialGrants)), [initialGrants]);

  return { stores, loading, saving, error, getGrant, summaryFor, toggle, setAllForUser, copyFromUser, changedCount, save, reset, reload: load };
}
