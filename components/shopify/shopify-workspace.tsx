"use client";

import { useState } from "react";
import {
  CalendarBlankIcon, ChartLineUpIcon, PackageIcon, ReceiptIcon, ShoppingCartIcon, TableIcon, WalletIcon, type Icon,
} from "@phosphor-icons/react";
import { AccBlackGrid } from "@/components/accounting/acc-black-grid";
import { AnimatedTabPill } from "@/components/accounting/accounting-skeleton";
import { SHOPIFY_SECTIONS, shopifyGroupOf, type ShopifyDailyData, type ShopifySection } from "@/lib/shopify/types";
import { ShopifyDailyView } from "./shopify-daily-view";
import { ShopifyDashboardView } from "./shopify-dashboard-view";
import { ErrorNote, useShopifyJson } from "./shopify-shared";
import { ShopifySkuView } from "./shopify-sku-view";
import { ShopifyTableView, type TablePreset } from "./shopify-table-view";

const TAB_ICONS: Partial<Record<ShopifySection, Icon>> = {
  daily: CalendarBlankIcon, skus: TableIcon, fees: ReceiptIcon,
  orders: ShoppingCartIcon, transactions: WalletIcon, ads: ChartLineUpIcon, basecost: PackageIcon,
};

/** Thanh tab ngang, cùng kiểu Accounting → Financials. */
function SectionTabs({ section, onChange }: { section: ShopifySection; onChange: (section: ShopifySection) => void }) {
  const { sections } = shopifyGroupOf(section);
  if (sections.length < 2) return null;
  return (
    <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-300 bg-slate-200/80 px-2.5 py-1.5">
      {sections.map((key) => {
        const active = key === section;
        const TabIcon = TAB_ICONS[key];
        return (
          <button
            key={key}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => onChange(key)}
            className={`acc-interactive-btn relative cursor-pointer select-none whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-bold uppercase tracking-wide ${
              active ? "border-sky-700 text-white" : "border-transparent text-slate-700 hover:bg-slate-300/70 hover:text-slate-900"
            }`}
          >
            {active && <AnimatedTabPill layoutId="shopify-tab-indicator" />}
            <span className="relative z-10 flex items-center gap-1.5">
              {TabIcon && <TabIcon size={14} weight="bold" />}
              {SHOPIFY_SECTIONS.find((s) => s.key === key)?.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ShopifyWorkspace({ section, onSectionChange }: { section: ShopifySection; onSectionChange: (section: ShopifySection) => void }) {
  const [refreshKey, setRefreshKey] = useState(0);
  // Bấm "thiếu n đơn" ở Tổng hợp → mở Basecost-Fee đúng kỳ đó, chỉ đơn thiếu base cost
  const [preset, setPreset] = useState<{ value: TablePreset; id: number } | null>(null);
  const { data, error } = useShopifyJson<Pick<ShopifyDailyData, "stores">>("/api/shopify/stores");
  const refresh = () => setRefreshKey((k) => k + 1);

  if (section === "dashboard") return <ShopifyDashboardView refreshKey={refreshKey} onRefresh={refresh} />;
  return (
    <AccBlackGrid className="flex h-full min-h-[480px] w-full flex-col gap-2 text-slate-900">
      <SectionTabs section={section} onChange={onSectionChange} />
      {error && <ErrorNote>{error}</ErrorNote>}
      {section === "daily" ? (
        <ShopifyDailyView
          refreshKey={refreshKey}
          onRefresh={refresh}
          onOpenMissing={(range, storeId) => {
            setPreset((p) => ({ value: { range, storeId, missing: true }, id: (p?.id ?? 0) + 1 }));
            onSectionChange("fees");
          }}
        />
      ) : !data ? null : section === "skus" ? (
        <ShopifySkuView stores={data.stores} refreshKey={refreshKey} onRefresh={refresh} />
      ) : (
        <ShopifyTableView
          key={section === "fees" ? `fees-${preset?.id ?? 0}` : section}
          tab={section}
          stores={data.stores}
          preset={section === "fees" ? preset?.value ?? null : null}
          refreshKey={refreshKey}
          onChanged={refresh}
        />
      )}
    </AccBlackGrid>
  );
}
