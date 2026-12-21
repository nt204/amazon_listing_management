"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "accounting_available_breakdown_expanded";

export function useAvailableBreakdownExpanded(enabled = true) {
  const [expanded, setExpanded] = useState<boolean>(() => {
    if (!enabled || typeof window === "undefined") return false;
    try {
      return localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/accounting/financials/table-prefs", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { availableBreakdownExpanded?: boolean };
        if (cancelled) return;
        const next = data?.availableBreakdownExpanded === true;
        setExpanded(next);
        try {
          localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
        } catch {
          // ignore
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const toggle = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      fetch("/api/accounting/financials/table-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availableBreakdownExpanded: next }),
      }).catch(() => {});
      return next;
    });
  }, []);

  return { expanded, toggle };
}
