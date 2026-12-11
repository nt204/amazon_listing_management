"use client";

import { useCallback, useEffect, useState } from "react";
import type { NicheResearchRow } from "./types";

const FAV_API = "/api/niche-research/favorites";
const FAV_EVENT = "nce:asin-favorites-changed";
export const FAV_SYNCED_EVENT = "nce:asin-favorites-synced";

let cachedSet: Set<string> | null = null;
let inflight: Promise<Set<string>> | null = null;

async function fetchFavIds(): Promise<Set<string>> {
  if (inflight) return inflight;
  inflight = fetch(`${FAV_API}?ids=1`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { asins: [] }))
    .then((body: { asins?: string[] }) => {
      const next = new Set(body.asins ?? []);
      cachedSet = next;
      return next;
    })
    .catch(() => cachedSet ?? new Set<string>())
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function useFavoriteAsins() {
  const [favSet, setFavSet] = useState<Set<string>>(() => cachedSet ?? new Set());
  const [busyAsin, setBusyAsin] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchFavIds().then((next) => {
      if (!cancelled) setFavSet(new Set(next));
    });
    const onChange = () => {
      if (cachedSet) setFavSet(new Set(cachedSet));
    };
    window.addEventListener(FAV_EVENT, onChange);
    return () => {
      cancelled = true;
      window.removeEventListener(FAV_EVENT, onChange);
    };
  }, []);

  const toggleFavorite = useCallback(async (row: NicheResearchRow) => {
    const asin = row.hit.asin;
    const prev = cachedSet ?? new Set<string>();
    const nextVal = !prev.has(asin);
    const optimistic = new Set(prev);
    if (nextVal) optimistic.add(asin);
    else optimistic.delete(asin);
    cachedSet = optimistic;
    setFavSet(optimistic);
    window.dispatchEvent(new Event(FAV_EVENT));

    setBusyAsin(asin);
    try {
      const res = await fetch(FAV_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asin, favorite: nextVal, row: nextVal ? row : undefined }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      window.dispatchEvent(new Event(FAV_SYNCED_EVENT));
    } catch {
      cachedSet = prev;
      setFavSet(new Set(prev));
      window.dispatchEvent(new Event(FAV_EVENT));
    } finally {
      setBusyAsin(null);
    }
  }, []);

  const clearFavorites = useCallback(async (asins?: string[]) => {
    const prev = cachedSet ?? new Set<string>();
    const targets = asins?.length ? asins : Array.from(prev);
    cachedSet = new Set();
    setFavSet(new Set());
    window.dispatchEvent(new Event(FAV_EVENT));
    try {
      const res = await fetch(FAV_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear: true }),
      });
      if (!res.ok) {
        // Fallback nếu dev server chưa hot-reload route.ts mới
        const results = await Promise.all(
          targets.map((asin) =>
            fetch(FAV_API, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ asin, favorite: false }),
            }),
          ),
        );
        if (results.some((r) => !r.ok)) throw new Error(`HTTP ${res.status}`);
      }
      window.dispatchEvent(new Event(FAV_SYNCED_EVENT));
    } catch {
      cachedSet = prev;
      setFavSet(new Set(prev));
      window.dispatchEvent(new Event(FAV_EVENT));
    }
  }, []);

  return { favSet, busyAsin, toggleFavorite, clearFavorites };
}
