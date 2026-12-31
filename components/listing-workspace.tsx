"use client";

import { PpcH10UpdatedNote } from "@/components/ppc/ppc-h10-updated-note";
import { GuideAssistant } from "@/components/guide/guide-assistant";
import { ThemeImage, UiTab, useUiThemeAssets } from "@/components/ui-theme";
import { NICHE_RESEARCH_TOURS } from "@/lib/guide/niche-research-tours";
import { canUseNicheResearch } from "@/lib/niche-research/access";
import {
  EyeIcon,
  FilePdfIcon,
  GearIcon,
  ShieldCheckIcon,
  ImageSquareIcon,
  KanbanIcon,
  LightningIcon,
  BinocularsIcon,
  WarningCircleIcon,
  XIcon,
  ChartLineUpIcon,
  TargetIcon,
  CaretDownIcon,
  ReceiptIcon,
  SquaresFourIcon,
  StorefrontIcon,
  PackageIcon,
  UploadSimpleIcon,
  WalletIcon,
  ChatCircleDotsIcon,
  FolderSimpleIcon,
  ListIcon,
  CalculatorIcon,
  CalendarBlankIcon,
  CalendarDotsIcon,
  CalendarIcon,
  TruckIcon,
  ShoppingBagIcon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { AccBlackGrid } from "@/components/accounting/acc-black-grid";
import { financialsGroupOf, type FinancialsGroup } from "@/components/accounting/financials-groups";
import { AccountMenu } from "@/components/account-menu";
import { SidebarAdminSettings } from "@/components/sidebar-admin-settings";
import { AccountingFreshnessTarget } from "@/components/accounting/accounting-freshness";
import { GlobalListingBatchBar } from "@/components/global-listing-batch-bar";
import type { RequestActor } from "@/lib/auth";
import type { SystemSchedules } from "@/lib/admin/system-schedules";
import { ADMIN_TABS, parseAdminTab, type AdminTab } from "@/lib/admin/admin-tabs";
import { canAccessFulfill } from "@/lib/fulfill/access";
import { SHOPIFY_GROUPS, SHOPIFY_SECTIONS, isShopifySection, shopifyGroupOf, type ShopifySection } from "@/lib/shopify/types";
import type { BrandProfile } from "@/lib/types";

function ViewLoading() {
  return (
    <div className="h-full w-full bg-slate-50 p-3 sm:p-5 md:p-6 space-y-4 font-sans select-none animate-in fade-in duration-150" role="status" aria-label="Đang nạp dữ liệu...">
      {/* Top Bar Skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-40 rounded-lg bg-slate-200/80 acc-shimmer" />
          <div className="h-5 w-20 rounded-full bg-slate-200/60 acc-shimmer" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-8 w-24 rounded-lg bg-slate-200/70 acc-shimmer" />
          <div className="h-8 w-32 rounded-lg bg-slate-200/70 acc-shimmer" />
        </div>
      </div>
      {/* KPI Cards Placeholder */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs space-y-2">
            <div className="h-3 w-16 rounded bg-slate-200/60 acc-shimmer" />
            <div className="h-6 w-24 rounded bg-slate-200/80 acc-shimmer" />
          </div>
        ))}
      </div>
      {/* Main Panel Skeleton */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="h-4 w-36 rounded bg-slate-200/70 acc-shimmer" />
          <div className="h-7 w-48 rounded-lg bg-slate-200/60 acc-shimmer" />
        </div>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 py-2 border-b border-slate-50">
            <div className="h-3.5 w-8 rounded bg-slate-200/60 acc-shimmer" />
            <div className="h-3.5 w-36 rounded bg-slate-200/70 acc-shimmer" />
            <div className="h-3.5 w-48 rounded bg-slate-200/50 acc-shimmer" />
            <div className="ml-auto h-3.5 w-20 rounded bg-slate-200/60 acc-shimmer" />
          </div>
        ))}
      </div>
    </div>
  );
}

const TrelloBoardView = dynamic(
  () => import("@/components/trello-board-view").then((module) => module.TrelloBoardView),
  { loading: ViewLoading },
);
const SellerSpriteKeywordMiner = dynamic(
  () => import("@/components/sellersprite-keyword-miner").then((module) => module.SellerSpriteKeywordMiner),
  { loading: ViewLoading },
);
const NicheResearchView = dynamic(
  () => import("@/components/niche-research/niche-research-view").then((module) => module.NicheResearchView),
  { loading: ViewLoading },
);
const ScanRequestsPage = dynamic(
  () => import("@/components/niche-research/scan-requests-page").then((module) => module.ScanRequestsPage),
  { loading: ViewLoading },
);
const StoreRequestsPage = dynamic(
  () => import("@/components/niche-research/store-requests-page").then((module) => module.StoreRequestsPage),
  { loading: ViewLoading },
);
const NewReleasesView = dynamic(
  () => import("@/components/niche-research/new-releases-view").then((module) => module.NewReleasesView),
  { loading: ViewLoading },
);
const FavoritesView = dynamic(
  () => import("@/components/niche-research/favorites-view").then((module) => module.FavoritesView),
  { loading: ViewLoading },
);
const RndView = dynamic(
  () => import("@/components/niche-research/rnd-view").then((module) => module.RndView),
  { loading: ViewLoading },
);
const NicheScanAdmin = dynamic(
  () => import("@/components/niche-research/scan-admin").then((module) => module.ScanAdmin),
  { loading: ViewLoading },
);
const PpcDashboard = dynamic(
  () => import("@/components/ppc/ppc-dashboard").then((module) => module.PpcDashboard),
  { loading: ViewLoading },
);
const PpcCostMasterStandalone = dynamic(
  () => import("@/components/ppc/ppc-settings-tab").then((module) => module.PpcCostMasterStandalone),
  { loading: ViewLoading },
);
const PpcNewCampView = dynamic(
  () => import("@/components/ppc/ppc-new-camp-view").then((module) => module.PpcNewCampView),
  { loading: ViewLoading },
);
const PpcRuleManagerStandalone = dynamic(
  () => import("@/components/ppc/ppc-settings-tab").then((module) => module.PpcRuleManagerStandalone),
  { loading: ViewLoading },
);
const AccountingWorkspace = dynamic(
  () => import("@/components/accounting/accounting-workspace").then((module) => module.AccountingWorkspace),
  { loading: ViewLoading },
);
const ShopifyWorkspace = dynamic(
  () => import("@/components/shopify/shopify-workspace").then((module) => module.ShopifyWorkspace),
  { loading: ViewLoading },
);
const KanbanBoard = dynamic(
  () => import("@/components/kanban/kanban-board").then((module) => module.KanbanBoard),
  { loading: ViewLoading },
);
const AdminConsole = dynamic(
  () => import("@/components/admin-console").then((module) => module.AdminConsole),
  { ssr: false },
);
const FulfillView = dynamic(
  () => import("@/components/fulfill/fulfill-view").then((module) => module.FulfillView),
  { loading: ViewLoading },
);

interface SystemGuideItem {
  id: string;
  title: string;
  description: string;
  filename: string;
  byteSize: number;
  createdAt: string;
}

interface ListingWorkspaceProps {
  initialBrands?: BrandProfile[];
  actor?: RequestActor;
  initialView?: WorkspaceView;
  /** ?section= và ?run= của Nghiên cứu ngách: server dựng đúng mục ngay, không hiện Khám phá ngách trước rồi mới nhảy. */
  initialNicheSection?: string;
  initialNicheRunOpen?: boolean;
  /** Sidebar nền tối có ảnh — lưu theo từng tài khoản (ui_prefs trong app_settings). */
  initialSidebarDark?: boolean;
  /** Màn Cài đặt (admin): tab mở đầu (?tab=) và lịch tự động của hệ thống (đọc ở server). */
  initialSettingsTab?: AdminTab;
  systemSchedules?: SystemSchedules;
}

/** Các mục thuộc System Admin của Accounting — chỉ Admin / Kế toán thấy. */
const ACCOUNTING_ADMIN_SECTIONS = new Set<string>([
  "admin", "files", "stores", "orders", "import", "reports", "pnl", "settlements", "access",
]);

type WorkspaceView = "listing" | "mockups" | "sellersprite" | "niche" | "ppc" | "accounting" | "shopify" | "kanban" | "fulfill" | "settings";
/**
 * Mục con của Nghiên cứu ngách. Sidebar chỉ có 2 mục: Khám phá ngách (tab Thị trường / Danh sách ngách) và
 * Quản lý quét (tab Theo dõi / Cấu hình / Từ điển); NicheSection = tab đang mở, ghi lên URL ?section=.
 */
type NicheSection = "explore" | "list" | "requests" | "stores" | "favorites" | "rnd" | "newreleases" | "scanner" | "nrscan" | "runs" | "settings" | "dictionary";
const NICHE_NAV: ReadonlyArray<{ key: NicheSection; label: string; sections: readonly NicheSection[] }> = [
  { key: "explore", label: "Khám phá ngách", sections: ["explore"] },
  { key: "newreleases", label: "New Releases", sections: ["newreleases"] },
  { key: "requests", label: "Ngách của tôi", sections: ["requests"] },
  { key: "stores", label: "Khám phá store", sections: ["stores"] },
  { key: "favorites", label: "Yêu thích", sections: ["favorites"] },
  { key: "rnd", label: "AI R&D", sections: ["rnd"] },
  { key: "scanner", label: "Quản lý quét", sections: ["scanner", "list", "nrscan", "runs", "settings", "dictionary"] },
];
const NICHE_SECTION_KEYS: readonly NicheSection[] = ["explore", "list", "requests", "stores", "favorites", "rnd", "newreleases", "scanner", "nrscan", "runs", "settings", "dictionary"];
const toNicheSection = (value: string | null): NicheSection | null =>
  // "manage" = link cũ của trang Danh sách ngách
  value === "manage" ? "list" : NICHE_SECTION_KEYS.includes(value as NicheSection) ? (value as NicheSection) : null;
// "list" (Danh sách ngách) nay là tab của Quản lý quét — thêm ngách / hàng chờ quét ở Ngách của tôi
const isExploreSection = (section: NicheSection) => section === "explore";
type PpcSection = "dashboard" | "negative_keyword" | "sale_kw" | "new_camp" | "auto_bid" | "manual_bid" | "phoi" | "rules";
type PpcDashboardTab = "overview" | "portfolios" | "campaigns" | "targets" | "search_terms" | "skus" | "st_campaigns";
type AccountingSection =
  | "overview"
  | "stores"
  | "inventory"
  | "files"
  | "orders"
  | "import"
  | "financials"
  | "kqkd"
  | "kpi"
  | "estimator"
  | "reports"
  | "admin"
  | "access"
  | "dashboard"
  | "revenue"
  | "costs"
  | "amazon_fees"
  | "ads"
  | "pnl"
  | "settlements";

const FINANCIALS_SIDEBAR_ITEMS: { group: FinancialsGroup; label: string; Icon: typeof CalendarBlankIcon; iconColor: string }[] = [
  { group: "day", label: "Day", Icon: CalendarBlankIcon, iconColor: "text-sky-600" },
  { group: "week", label: "Week", Icon: CalendarDotsIcon, iconColor: "text-blue-600" },
  { group: "month", label: "Month", Icon: CalendarIcon, iconColor: "text-indigo-600" },
];

const SHOPIFY_GROUP_ICONS: Record<(typeof SHOPIFY_GROUPS)[number]["key"], { icon: typeof CalendarBlankIcon; color: string }> = {
  dashboard: { icon: SquaresFourIcon, color: "text-sky-600" },
  financials: { icon: WalletIcon, color: "text-emerald-600" },
  import: { icon: UploadSimpleIcon, color: "text-blue-600" },
  skumap: { icon: PackageIcon, color: "text-amber-600" },
};

const SIDEBAR_ACCENT_PILL = "bg-gradient-to-r from-[var(--ui-accent)] to-[var(--ui-accent-2)] shadow-sm shadow-[var(--ui-accent-2)]/20 tet:ring-1 tet:ring-inset tet:ring-amber-300";
const SIDEBAR_ACCENT_SUB_ACTIVE = "ui-lixi bg-gradient-to-r from-[var(--ui-accent)] to-[var(--ui-accent-2)] text-white font-bold shadow-sm shadow-[var(--ui-accent-2)]/20 tet:ring-1 tet:ring-inset tet:ring-amber-300";
const SIDEBAR_ACCENT_DOT = "bg-white ring-2 ring-white/40 tet:bg-amber-300 tet:ring-amber-200/50";

interface SidebarSubItemProps {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<any>;
  label: string;
  indent?: boolean;
  iconColor?: string;
}

function SidebarSubItem({
  active,
  onClick,
  icon: Icon,
  label,
  indent = false,
  iconColor = "text-slate-400",
}: SidebarSubItemProps) {
  return (
    <motion.button
      type="button"
      whileHover={{ x: 2 }}
      whileTap={{ scale: 0.96 }}
      transition={{ type: "spring", stiffness: 500, damping: 25 }}
      onClick={onClick}
      className={`relative flex w-full items-center gap-2.5 rounded-xl text-left acc-sidebar-item cursor-pointer ${indent ? "py-1.5 pl-7 pr-2.5" : "px-2.5 py-2"
        } ${active
          ? `${SIDEBAR_ACCENT_PILL} ui-lixi text-white font-bold`
          : "text-slate-600 font-medium transition-colors hover:bg-slate-50 hover:text-slate-900"
        }`}
    >
      {active && (
        <span
          className={`absolute ${indent ? "left-2.5" : "left-1"} top-2 bottom-2 w-1 rounded-full bg-white/90 shadow-xs z-10 tet:bg-amber-300`}
        />
      )}
      <motion.div
        className="relative z-10 shrink-0"
        whileHover={{ scale: 1.15, rotate: -3 }}
        animate={active ? { scale: [1, 1.25, 0.95, 1], rotate: [0, -6, 3, 0] } : { scale: 1, rotate: 0 }}
        transition={{ duration: 0.28, ease: "easeOut" }}
      >
        <Icon
          size={indent ? 16 : 17}
          weight={active ? "fill" : "duotone"}
          className={`shrink-0 transition-colors ${active ? "text-white" : iconColor}`}
        />
      </motion.div>
      <div className="relative z-10 flex min-w-0 flex-1 flex-col leading-tight">
        <span className="text-[13px]">{label}</span>
      </div>
    </motion.button>
  );
}

interface WorkspaceSidebarProps {
  actor?: RequestActor;
  sidebarTab: string;
  viewMode: string;
  activeView: WorkspaceView;
  hasUnreadBatch: boolean;
  markBatchAsRead: () => void;
  selectView: (v: WorkspaceView) => void;
  selectNicheSection: (s: NicheSection) => void;
  nicheSection: NicheSection;
  /** Số yêu cầu quét của tài khoản đã xong mà chưa xem (chấm số ở mục "Yêu cầu quét"). */
  nicheUnseen: number;
  storeUnseen: number;
  selectPpcSection: (s: PpcSection) => void;
  selectPpcDashboardTab: (t: PpcDashboardTab) => void;
  ppcSection: PpcSection;
  ppcDashboardTab: PpcDashboardTab;
  selectAccountingSection: (s: AccountingSection, subTab?: string) => void;
  selectShopifySection: (s: ShopifySection) => void;
  shopifySection: ShopifySection;
  accountingSection: AccountingSection;
  /** Mục con đang mở của section (Financials: day / week / month) */
  accountingSubTab?: string;
  kanbanPendingCount: number;
  loadingGuides: boolean;
  handleOpenGuides: () => void;
  isMobile?: boolean;
  onClose?: () => void;
  dark: boolean;
  onToggleDark: () => void;
  /** Tab Cài đặt đang mở (null = không ở màn Cài đặt). */
  settingsTab: AdminTab | null;
  selectSettingsTab: (tab: AdminTab) => void;
}

function WorkspaceSidebar({
  actor,
  sidebarTab,
  viewMode,
  activeView,
  hasUnreadBatch,
  markBatchAsRead,
  selectView,
  selectNicheSection,
  nicheSection,
  nicheUnseen,
  storeUnseen,
  selectPpcSection,
  selectPpcDashboardTab,
  ppcSection,
  ppcDashboardTab,
  selectAccountingSection,
  selectShopifySection,
  shopifySection,
  accountingSection,
  accountingSubTab,
  kanbanPendingCount,
  loadingGuides,
  handleOpenGuides,
  isMobile,
  onClose,
  dark,
  onToggleDark,
  settingsTab,
  selectSettingsTab,
}: WorkspaceSidebarProps) {
  const themeAssets = useUiThemeAssets();
  // Nhóm (Nghiên cứu ngách / PPC / Accounting) người dùng đã bấm thu vào.
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (group: string) =>
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  const expandGroup = (group: string) =>
    setCollapsedGroups((current) => {
      if (!current.has(group)) return current;
      const next = new Set(current);
      next.delete(group);
      return next;
    });
  return (
    <div className={`relative flex flex-col justify-between ${isMobile ? "min-h-full shrink-0" : "h-full"}`}>
      {/* Ảnh nền theo theme mùa phía sau vùng logo; ngày thường để trống */}
      <ThemeImage
        slot="sidebarHeader"
        className="pointer-events-none absolute -inset-x-3.5 -top-3.5 z-0 h-[82px] w-[calc(100%+1.75rem)] max-w-none object-cover object-[100%_0%] max-lg:-inset-x-4 max-lg:-top-4 max-lg:w-[calc(100%+2rem)]"
      />
      <div className="relative z-10">
        {/* Logo & App Info */}
        <div className="mb-6 flex items-center justify-between px-1 pt-1.5">
          <div className="flex items-center gap-2.5 rounded-xl">
            <div className={`flex h-10 shrink-0 items-center justify-center ${dark && !themeAssets.sidebarHeader ? "rounded-xl bg-white/95 px-1.5 py-0.5 shadow-xs" : ""}`}>
              <ThemeImage
                slot="logo"
                alt="NCE HUB Logo"
                className="h-9 w-auto object-contain drop-shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>
            <div>
              <h1 className={`text-sm font-black tracking-tight leading-tight ${themeAssets.sidebarHeader ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] tet:text-[#0f172a] tet:drop-shadow-none" : "text-slate-900"}`}>NCE HUB</h1>
            </div>
          </div>
          {isMobile && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="relative z-10 flex h-8 w-8 items-center justify-center rounded-xl border border-white/50 bg-white/90 text-slate-700 hover:bg-white transition cursor-pointer"
              title="Đóng menu"
            >
              <XIcon size={16} weight="bold" />
            </button>
          )}
        </div>

        {/* Navigation Menu List */}
        <nav className="space-y-1.5">
          {/* Listing Tab */}
          {(actor?.allowedFeatures?.includes("listing") ?? true) && (
            <motion.button
              type="button"
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              onClick={() => {
                selectView("listing");
                markBatchAsRead();
                onClose?.();
              }}
              className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${sidebarTab === "trello" && viewMode === "trello"
                ? `${SIDEBAR_ACCENT_PILL} ui-lixi text-white font-extrabold`
                : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                }`}
            >
              <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                <motion.div
                  whileHover={{ scale: 1.15, rotate: -3 }}
                  animate={sidebarTab === "trello" && viewMode === "trello" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="shrink-0"
                >
                  <KanbanIcon
                    size={17}
                    className={sidebarTab === "trello" && viewMode === "trello" ? "text-white" : "text-blue-600"}
                    weight={sidebarTab === "trello" && viewMode === "trello" ? "fill" : "duotone"}
                  />
                </motion.div>
                <span>Listing</span>
              </div>
              {/* Chấm đỏ thông báo khi có Batch chạy xong */}
              {hasUnreadBatch && (
                <span className="relative z-10 flex h-2.5 w-2.5 shrink-0" title="Có Batch Listing vừa hoàn tất!">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 ring-2 ring-white"></span>
                </span>
              )}
            </motion.button>
          )}

          {/* Mockups Tab */}
          {(actor?.allowedFeatures?.includes("mockups") ?? true) && (
            <motion.button
              type="button"
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              onClick={() => {
                selectView("mockups");
                onClose?.();
              }}
              className={`relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${sidebarTab === "mockups" && viewMode === "trello"
                ? `${SIDEBAR_ACCENT_PILL} ui-lixi text-white font-extrabold`
                : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                }`}
            >
              <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                <motion.div
                  whileHover={{ scale: 1.15, rotate: -3 }}
                  animate={sidebarTab === "mockups" && viewMode === "trello" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="shrink-0"
                >
                  <ImageSquareIcon
                    size={17}
                    className={sidebarTab === "mockups" && viewMode === "trello" ? "text-white" : "text-purple-600"}
                    weight={sidebarTab === "mockups" && viewMode === "trello" ? "fill" : "duotone"}
                  />
                </motion.div>
                <span>Mockup design</span>
              </div>
            </motion.button>
          )}

          {/* SellerSprite Tab */}
          {(actor?.allowedFeatures?.includes("sellersprite") ?? true) && (
            <motion.button
              type="button"
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: "spring", stiffness: 500, damping: 25 }}
              onClick={() => {
                selectView("sellersprite");
                onClose?.();
              }}
              className={`relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${viewMode === "sellersprite"
                ? `${SIDEBAR_ACCENT_PILL} ui-lixi text-white font-extrabold`
                : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                }`}
            >
              <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                <motion.div
                  whileHover={{ scale: 1.15, rotate: -3 }}
                  animate={viewMode === "sellersprite" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="shrink-0"
                >
                  <LightningIcon
                    size={17}
                    className={viewMode === "sellersprite" ? "text-white" : "text-amber-600"}
                    weight={viewMode === "sellersprite" ? "fill" : "duotone"}
                  />
                </motion.div>
                <span>Đào Keyword</span>
              </div>
            </motion.button>
          )}

          {/* Nghiên cứu ngách (Beta): quyền Đào Keyword + email trong danh sách Beta */}
          {(actor?.allowedFeatures?.includes("niche") ?? true) && canUseNicheResearch(actor) && (
            <div className="space-y-1">
              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 500, damping: 25 }}
                onClick={() => {
                  // Đang ở nhóm này: bấm để thu vào / mở ra. Ở nhóm khác: chuyển sang và mở.
                  if (viewMode === "niche") {
                    toggleGroup("niche");
                    return;
                  }
                  expandGroup("niche");
                  selectNicheSection("explore");
                  onClose?.();
                }}
                className={`relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${viewMode === "niche"
                  ? `${SIDEBAR_ACCENT_PILL} text-white font-extrabold`
                  : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                  }`}
              >
                <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <motion.div
                    whileHover={{ scale: 1.15, rotate: -3 }}
                    animate={viewMode === "niche" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    className="shrink-0"
                  >
                    <BinocularsIcon
                      size={17}
                      className={viewMode === "niche" ? "text-white" : "text-teal-600"}
                      weight={viewMode === "niche" ? "fill" : "duotone"}
                    />
                  </motion.div>
                  <span className="whitespace-nowrap">Nghiên cứu ngách</span>
                </div>
                {/* Nhãn Beta nhỏ ở góc trên phải: tên mục dài, đặt cạnh chữ sẽ bị chật */}
                <span
                  className={`absolute right-1.5 top-1 z-10 text-[8.5px] leading-none font-extrabold px-1 py-[2px] rounded border transition-colors ${viewMode === "niche"
                    ? "bg-white/20 text-white border-white/35"
                    : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                >
                  BETA
                </span>
              </motion.button>

              {/* Mục con của Nghiên cứu ngách */}
              <AnimatePresence initial={false}>
                {viewMode === "niche" && !collapsedGroups.has("niche") && (
                  <motion.div
                    key="niche-submenu"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
                    className="overflow-hidden ml-3 pl-2.5 border-l-2 border-[var(--ui-accent-line)] space-y-0.5 pt-0.5"
                  >
                    {NICHE_NAV.map(({ key, label, sections }) => {
                      const active = sections.includes(nicheSection);
                      return (
                        <button
                          key={key}
                          data-tour={
                            key === "explore"
                              ? "nav-niche-explore"
                              : key === "newreleases"
                                ? "nav-niche-newreleases"
                                : undefined
                          }
                          type="button"
                          onClick={() => {
                            // Bấm lại mục đang mở thì giữ tab hiện tại
                            if (!active) selectNicheSection(key);
                            onClose?.();
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${active
                            ? SIDEBAR_ACCENT_SUB_ACTIVE
                            : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                            }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 transition-colors ${active ? SIDEBAR_ACCENT_DOT : "bg-slate-300"
                              }`}
                          />
                          <span className="truncate">{label}</span>
                          {key === "rnd" && (
                            <span className="ml-auto rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-800">
                              BETA
                            </span>
                          )}
                          {key === "requests" && nicheUnseen > 0 && (
                            <span
                              className="ml-auto rounded-full bg-[#2563EB] px-1.5 text-[11px] font-bold tabular-nums text-white"
                              aria-label={`${nicheUnseen} yêu cầu quét mới xong`}
                            >
                              {nicheUnseen > 99 ? "99+" : nicheUnseen}
                            </span>
                          )}
                          {key === "stores" && storeUnseen > 0 && (
                            <span
                              className="ml-auto rounded-full bg-[#2563EB] px-1.5 text-[11px] font-bold tabular-nums text-white"
                              aria-label={`${storeUnseen} store mới quét xong`}
                            >
                              {storeUnseen > 99 ? "99+" : storeUnseen}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Amazon PPC Analytics Group */}
          {(actor?.allowedFeatures?.includes("ppc") ?? true) && (
            <div className="space-y-1">
              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 500, damping: 25 }}
                onClick={() => {
                  // Đang ở nhóm này: bấm để thu vào / mở ra. Ở nhóm khác: chuyển sang và mở.
                  if (viewMode === "ppc") {
                    toggleGroup("ppc");
                    return;
                  }
                  expandGroup("ppc");
                  selectPpcSection("dashboard");
                  onClose?.();
                }}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${viewMode === "ppc"
                  ? `${SIDEBAR_ACCENT_PILL} text-white font-extrabold`
                  : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                  }`}
              >
                <div className="relative z-10 flex items-center gap-2.5">
                  <motion.div
                    whileHover={{ scale: 1.15, rotate: -3 }}
                    animate={viewMode === "ppc" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    className="shrink-0"
                  >
                    <ChartLineUpIcon
                      size={17}
                      weight={viewMode === "ppc" ? "fill" : "duotone"}
                      className={viewMode === "ppc" ? "text-white" : "text-emerald-600"}
                    />
                  </motion.div>
                  <span className="whitespace-nowrap">PPC Analytics</span>
                </div>
                <div className="relative z-10 flex items-center gap-1.5">
                  <motion.div
                    animate={{ rotate: viewMode === "ppc" && !collapsedGroups.has("ppc") ? 0 : -90 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="shrink-0"
                  >
                    <CaretDownIcon
                      size={12}
                      weight="bold"
                      className={viewMode === "ppc" ? "text-white" : "text-slate-400"}
                    />
                  </motion.div>
                </div>
              </motion.button>

              {/* Sub-items under PPC Analytics */}
              <AnimatePresence initial={false}>
                {viewMode === "ppc" && !collapsedGroups.has("ppc") && (
                  <motion.div
                    key="ppc-submenu"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
                    className="overflow-hidden ml-3 pl-2.5 border-l-2 border-[var(--ui-accent-line)] space-y-0.5 pt-0.5"
                  >
                    {/* Mục 1: PPC Dashboard */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("dashboard");
                        selectPpcDashboardTab("overview");
                        onClose?.();
                      }}
                      className={`flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "overview"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : ppcSection === "dashboard"
                          ? "text-[var(--ui-accent-text)] font-semibold hover:bg-[var(--ui-accent-soft)]/50"
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "overview" ? SIDEBAR_ACCENT_DOT : ppcSection === "dashboard" ? "bg-[var(--ui-accent-2)] ring-2 ring-[var(--ui-accent-line)]" : "bg-slate-300"
                            }`}
                        />
                        <span className="truncate">PPC Dashboard</span>
                      </div>
                      <CaretDownIcon
                        size={11}
                        weight="bold"
                        className={`rotate-0 shrink-0 ${ppcSection === "dashboard" && ppcDashboardTab === "overview" ? "text-white" : "text-[var(--ui-accent-text)]"}`}
                      />
                    </button>

                    {/* Sub-items under PPC Dashboard - giữ cố định mở luôn */}
                    <div className="ml-2 pl-2 border-l border-[var(--ui-accent-line)] space-y-0.5 py-0.5">
                      {/* Mục: Portfolio */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("portfolios");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "portfolios"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "portfolios" ? SIDEBAR_ACCENT_DOT : "bg-violet-300"
                            }`}
                        />
                        <span className="truncate">Portfolio</span>
                      </button>

                      {/* Mục: Campaign */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("campaigns");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "campaigns"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "campaigns" ? SIDEBAR_ACCENT_DOT : "bg-blue-300"
                            }`}
                        />
                        <span className="truncate">Campaign</span>
                      </button>

                      {/* Mục: Target */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("targets");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "targets"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "targets" ? SIDEBAR_ACCENT_DOT : "bg-amber-300"
                            }`}
                        />
                        <span className="truncate">Target</span>
                      </button>

                      {/* Mục: Search Term */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("search_terms");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "search_terms"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "search_terms" ? SIDEBAR_ACCENT_DOT : "bg-emerald-300"
                            }`}
                        />
                        <span className="truncate">Search Term</span>
                      </button>

                      {/* Mục: SKU */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("skus");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "skus"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "skus" ? SIDEBAR_ACCENT_DOT : "bg-pink-300"
                            }`}
                        />
                        <span className="truncate">SKU</span>
                      </button>

                      {/* Mục: Đối Soát ST */}
                      <button
                        type="button"
                        onClick={() => {
                          selectPpcDashboardTab("st_campaigns");
                          onClose?.();
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "dashboard" && ppcDashboardTab === "st_campaigns"
                          ? SIDEBAR_ACCENT_SUB_ACTIVE
                          : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                          }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 transition-colors ${ppcSection === "dashboard" && ppcDashboardTab === "st_campaigns" ? SIDEBAR_ACCENT_DOT : "bg-cyan-300"
                            }`}
                        />
                        <span className="truncate">Đối Soát ST</span>
                      </button>
                    </div>

                    {/* Mục 2: Negative Keyword */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("negative_keyword");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "negative_keyword"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "negative_keyword" ? SIDEBAR_ACCENT_DOT : "bg-rose-300"
                          }`}
                      />
                      <span>Negative Keyword</span>
                    </button>

                    {/* Mục 3: Lên Camp Sale KW */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("sale_kw");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "sale_kw"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "sale_kw" ? SIDEBAR_ACCENT_DOT : "bg-emerald-300"
                          }`}
                      />
                      <span>Lên Camp Sale KW</span>
                    </button>

                    {/* Mục 3b: Lên camp SKU mới (tool NCE-Campaign-Auto) */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("new_camp");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "new_camp"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "new_camp" ? SIDEBAR_ACCENT_DOT : "bg-teal-300"
                          }`}
                      />
                      <span>Lên Camp SKU Mới</span>
                    </button>

                    {/* Mục 4: Đề Xuất & Auto Bid */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("auto_bid");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "auto_bid"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "auto_bid" ? SIDEBAR_ACCENT_DOT : "bg-indigo-300"
                          }`}
                      />
                      <span>Đề Xuất &amp; Auto Bid</span>
                    </button>

                    {/* Mục 5: Manual Bid */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("manual_bid");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "manual_bid"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "manual_bid" ? SIDEBAR_ACCENT_DOT : "bg-blue-300"
                          }`}
                      />
                      <span>Manual Bid</span>
                    </button>

                    {/* Phân cách danh mục cấu hình */}
                    <div className="h-px bg-slate-200/70 my-1 mx-1" />

                    {/* Mục con 1: Quản lý Phôi */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("phoi");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "phoi"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "phoi" ? SIDEBAR_ACCENT_DOT : "bg-amber-300"
                          }`}
                      />
                      <span>Quản lý Phôi</span>
                    </button>

                    {/* Mục con 2: Quản lý Rule */}
                    <button
                      type="button"
                      onClick={() => {
                        selectPpcSection("rules");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-all cursor-pointer ${ppcSection === "rules"
                        ? SIDEBAR_ACCENT_SUB_ACTIVE
                        : "text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ml-0.5 shrink-0 transition-colors ${ppcSection === "rules" ? SIDEBAR_ACCENT_DOT : "bg-purple-300"
                          }`}
                      />
                      <span>Quản lý Rule</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Accounting Group (cùng cấp với PPC Analytics) */}
          {(actor?.allowedFeatures?.includes("accounting") ?? true) && (
            <div className="space-y-1">
              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 500, damping: 25 }}
                onClick={() => {
                  // Đang ở nhóm này: bấm để thu vào / mở ra. Ở nhóm khác: chuyển sang và mở.
                  if (viewMode === "accounting") {
                    toggleGroup("accounting");
                    return;
                  }
                  expandGroup("accounting");
                  selectAccountingSection("overview");
                  onClose?.();
                }}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${viewMode === "accounting"
                  ? `${SIDEBAR_ACCENT_PILL} text-white font-extrabold`
                  : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                  }`}
              >
                <div className="relative z-10 flex items-center gap-2.5">
                  <motion.div
                    whileHover={{ scale: 1.15, rotate: -3 }}
                    animate={viewMode === "accounting" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    className="shrink-0"
                  >
                    <ReceiptIcon
                      size={17}
                      weight={viewMode === "accounting" ? "fill" : "duotone"}
                      className={viewMode === "accounting" ? "text-white" : "text-indigo-600"}
                    />
                  </motion.div>
                  <span>Accounting</span>
                </div>
                <motion.div
                  animate={{ rotate: viewMode === "accounting" && !collapsedGroups.has("accounting") ? 0 : -90 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="relative z-10 shrink-0"
                >
                  <CaretDownIcon
                    size={12}
                    weight="bold"
                    className={viewMode === "accounting" ? "text-white" : "text-slate-400"}
                  />
                </motion.div>
              </motion.button>

              {/* Sub-items under Accounting: 6 main groups + System Admin */}
              <AnimatePresence initial={false}>
                {viewMode === "accounting" && !collapsedGroups.has("accounting") && (
                  <motion.div
                    key="accounting-submenu"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
                    className="overflow-hidden ml-3 pl-2.5 border-l-2 border-indigo-200 tet:border-amber-300 space-y-0.5 pt-1"
                  >
                    {/* 1. Dashboard */}
                    <SidebarSubItem
                      active={accountingSection === "overview" || accountingSection === "dashboard"}
                      onClick={() => {
                        selectAccountingSection("overview");
                        onClose?.();
                      }}
                      icon={SquaresFourIcon}
                      iconColor="text-sky-600"
                      label="Dashboard"
                    />

                    {/* 3. Inventory */}
                    <SidebarSubItem
                      active={accountingSection === "inventory"}
                      onClick={() => {
                        selectAccountingSection("inventory");
                        onClose?.();
                      }}
                      icon={PackageIcon}
                      iconColor="text-amber-600"
                      label="Inventory"
                    />

                    {/* 4. Đi hàng (tạm khoá để phát triển, xem lib/fulfill/access.ts) */}
                    {canAccessFulfill(actor) && (
                      <SidebarSubItem
                        active={false}
                        onClick={() => {
                          window.location.href = "/fulfill";
                          onClose?.();
                        }}
                        icon={TruckIcon}
                        iconColor="text-teal-600"
                        label="Fulfill"
                      />
                    )}

                    {/* 5. Financials */}
                    <motion.button
                      type="button"
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.96 }}
                      transition={{ type: "spring", stiffness: 500, damping: 25 }}
                      onClick={() => {
                        selectAccountingSection("financials", "day");
                        onClose?.();
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer acc-sidebar-item ${accountingSection === "financials" ||
                        accountingSection === "revenue" ||
                        accountingSection === "costs" ||
                        accountingSection === "amazon_fees" ||
                        accountingSection === "ads"
                        ? "text-[var(--ui-accent-text)] font-bold hover:bg-[var(--ui-accent-soft)]/50"
                        : "text-slate-600 font-medium hover:bg-slate-50 hover:text-slate-900"
                        }`}
                    >
                      <motion.div
                        whileHover={{ scale: 1.15, rotate: -3 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                        className="shrink-0"
                      >
                        <WalletIcon
                          size={17}
                          weight={
                            accountingSection === "financials" ||
                              accountingSection === "revenue" ||
                              accountingSection === "costs" ||
                              accountingSection === "amazon_fees" ||
                              accountingSection === "ads"
                              ? "fill"
                              : "duotone"
                          }
                          className={`shrink-0 transition-colors ${accountingSection === "financials" ||
                            accountingSection === "revenue" ||
                            accountingSection === "costs" ||
                            accountingSection === "amazon_fees" ||
                            accountingSection === "ads"
                            ? "text-[var(--ui-accent-text)]"
                            : "text-emerald-600"
                            }`}
                        />
                      </motion.div>
                      <div className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="text-[13px]">Financials</span>
                      </div>
                    </motion.button>

                    {/* 5.1–5.3 Financials theo kỳ: Day / Week / Month */}
                    <div className="ml-3 pl-2 border-l border-[var(--ui-accent-line)] space-y-0.5 py-0.5">
                      {FINANCIALS_SIDEBAR_ITEMS.map(({ group, label, Icon, iconColor }) => {
                        const active =
                          (accountingSection === "financials" ||
                            accountingSection === "revenue" ||
                            accountingSection === "costs" ||
                            accountingSection === "amazon_fees" ||
                            accountingSection === "ads") &&
                          financialsGroupOf(accountingSubTab) === group;
                        return (
                          <SidebarSubItem
                            key={group}
                            active={active}
                            onClick={() => {
                              selectAccountingSection("financials", group);
                              onClose?.();
                            }}
                            icon={Icon}
                            iconColor={iconColor}
                            label={label}
                          />
                        );
                      })}
                    </div>

                    {/* 6. KQKD SKU — báo cáo kết quả kinh doanh SKU Testing (mục riêng) */}
                    <SidebarSubItem
                      active={accountingSection === "kqkd"}
                      onClick={() => {
                        selectAccountingSection("kqkd");
                        onClose?.();
                      }}
                      icon={ChartLineUpIcon}
                      iconColor="text-violet-600"
                      label="SKU Testing"
                    />

                    {/* 7. KPI kinh doanh — KPI tháng của team (Tổng quan, SKU phát triển, SKU test) */}
                    <SidebarSubItem
                      active={accountingSection === "kpi"}
                      onClick={() => {
                        selectAccountingSection("kpi");
                        onClose?.();
                      }}
                      icon={TargetIcon}
                      iconColor="text-rose-600"
                      label="KPI kinh doanh"
                    />

                    {/* 8. Estimator — nhập thông tin phôi, ước lượng phí FBA */}
                    <SidebarSubItem
                      active={accountingSection === "estimator"}
                      onClick={() => {
                        selectAccountingSection("estimator");
                        onClose?.();
                      }}
                      icon={CalculatorIcon}
                      iconColor="text-amber-600"
                      label="Estimator"
                    />

                    {/* System Admin (Stores, Import, Payout, Phân quyền) — chỉ Admin / Kế toán */}
                    {(actor?.role === "admin" || actor?.role === "accountant") && (
                      <>
                        {/* Subtle Divider before System Admin */}
                        <div className="my-1.5 border-t border-slate-100" />

                        {/* 7. System Admin */}
                        <SidebarSubItem
                          active={accountingSection === "admin" || accountingSection === "files"}
                          onClick={() => {
                            selectAccountingSection("admin");
                            onClose?.();
                          }}
                          icon={GearIcon}
                          iconColor="text-slate-600"
                          label="System Admin"
                        />

                        {/* 7.1–7.4 Stores, Import, Payout Amount, Phân quyền (trong System Admin) */}
                        <div className="ml-3 pl-2 border-l border-indigo-200 tet:border-amber-300 space-y-0.5 py-0.5">
                          <SidebarSubItem
                            active={accountingSection === "stores"}
                            onClick={() => {
                              selectAccountingSection("stores");
                              onClose?.();
                            }}
                            icon={StorefrontIcon}
                            iconColor="text-teal-600"
                            label="Stores"
                          />

                          <SidebarSubItem
                            active={accountingSection === "orders" || accountingSection === "import"}
                            onClick={() => {
                              selectAccountingSection("orders");
                              onClose?.();
                            }}
                            icon={UploadSimpleIcon}
                            iconColor="text-blue-600"
                            label="Import"
                          />

                          <SidebarSubItem
                            active={
                              accountingSection === "reports" ||
                              accountingSection === "pnl" ||
                              accountingSection === "settlements"
                            }
                            onClick={() => {
                              selectAccountingSection("reports");
                              onClose?.();
                            }}
                            icon={WalletIcon}
                            iconColor="text-amber-600"
                            label="Payout Amount"
                          />

                          <SidebarSubItem
                            active={accountingSection === "access"}
                            onClick={() => {
                              selectAccountingSection("access");
                              onClose?.();
                            }}
                            icon={ShieldCheckIcon}
                            iconColor="text-indigo-600"
                            label="Phân quyền"
                          />
                        </div>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Shopify — kế toán Shopify, các mục như sheet của kế toán */}
          {(actor?.allowedFeatures?.includes("shopify") ?? true) && (
            <div className="space-y-1">
              <motion.button
                type="button"
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 500, damping: 25 }}
                aria-expanded={viewMode === "shopify" && !collapsedGroups.has("shopify")}
                onClick={() => {
                  if (viewMode === "shopify") {
                    toggleGroup("shopify");
                    return;
                  }
                  expandGroup("shopify");
                  selectShopifySection("dashboard");
                  onClose?.();
                }}
                className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${viewMode === "shopify"
                  ? `${SIDEBAR_ACCENT_PILL} text-white font-extrabold`
                  : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
                  }`}
              >
                <div className="relative z-10 flex items-center gap-2.5">
                  <ShoppingBagIcon
                    size={17}
                    weight={viewMode === "shopify" ? "fill" : "duotone"}
                    className={`shrink-0 ${viewMode === "shopify" ? "text-white" : "text-lime-700"}`}
                  />
                  <span>Shopify</span>
                </div>
                <CaretDownIcon
                  size={12}
                  weight="bold"
                  className={`relative z-10 shrink-0 transition-transform duration-200 ${viewMode === "shopify" ? "text-white" : "text-slate-400"} ${viewMode === "shopify" && !collapsedGroups.has("shopify") ? "" : "-rotate-90"}`}
                />
              </motion.button>
              <AnimatePresence initial={false}>
                {viewMode === "shopify" && !collapsedGroups.has("shopify") && (
                  <motion.div
                    key="shopify-submenu"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
                    className="overflow-hidden ml-3 pl-2.5 border-l-2 border-lime-200 tet:border-amber-300 space-y-0.5 pt-1"
                  >
                    {SHOPIFY_GROUPS.map((item) => (
                      <SidebarSubItem
                        key={item.key}
                        active={shopifyGroupOf(shopifySection).key === item.key}
                        onClick={() => {
                          selectShopifySection(item.sections[0]);
                          onClose?.();
                        }}
                        icon={SHOPIFY_GROUP_ICONS[item.key].icon}
                        iconColor={SHOPIFY_GROUP_ICONS[item.key].color}
                        label={item.label}
                      />
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Kanban Feedback Tab */}
          <motion.button
            type="button"
            whileHover={{ x: 2 }}
            whileTap={{ scale: 0.97 }}
            transition={{ type: "spring", stiffness: 500, damping: 25 }}
            onClick={() => {
              selectView("kanban");
              onClose?.();
            }}
            className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold cursor-pointer acc-sidebar-item ${activeView === "kanban"
              ? `${SIDEBAR_ACCENT_PILL} ui-lixi text-white font-extrabold`
              : "text-slate-600 transition-colors duration-150 hover:bg-slate-50 hover:text-slate-900"
              }`}
          >
            <div className="relative z-10 flex items-center gap-2.5 min-w-0">
              <motion.div
                whileHover={{ scale: 1.15, rotate: -3 }}
                animate={activeView === "kanban" ? { scale: [1, 1.25, 0.95, 1] } : { scale: 1 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="shrink-0"
              >
                <ChatCircleDotsIcon
                  size={17}
                  weight={activeView === "kanban" ? "fill" : "duotone"}
                  className={activeView === "kanban" ? "text-white" : "text-rose-600"}
                />
              </motion.div>
              <span className="truncate">Kanban góp ý</span>
            </div>
            {kanbanPendingCount > 0 && (
              <span
                className="relative z-10 ml-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-black text-white shadow-xs leading-none shrink-0 animate-in fade-in zoom-in-75 duration-150"
                title={`${kanbanPendingCount} góp ý / báo lỗi chưa xử lý`}
              >
                {kanbanPendingCount > 99 ? "99+" : kanbanPendingCount}
              </span>
            )}
          </motion.button>

          {/* Cài đặt của admin (Phân quyền, Crawl H10, Hệ thống) — user thường không thấy, vẫn dùng menu góc như cũ */}
          {actor?.role === "admin" && (
            <SidebarAdminSettings activeTab={settingsTab} onSelectTab={selectSettingsTab} onNavigate={onClose} />
          )}
        </nav>
      </div>

      {/* SIDEBAR BOTTOM WIDGETS */}
      <div className={`space-y-3 ${themeAssets.supportTop ? "pt-[42px] tet:pt-[56px]" : "pt-4"}`}>
        {/* Need Help Box */}
        <div className={`relative rounded-2xl border border-sky-200/80 bg-gradient-to-br from-sky-50/70 via-white to-indigo-50/60 px-3 shadow-2xs tet:rounded-3xl tet:border-amber-200/70 tet:bg-gradient-to-b tet:from-sky-100 tet:via-white tet:to-amber-50 ${themeAssets.supportTop ? "pb-[34px] pt-[36px] tet:pt-[40px]" : "py-3"}`}>
          {/* Linh vật ló đầu trên mép thẻ */}
          <ThemeImage slot="supportTop" className="pointer-events-none absolute -top-[36px] inset-x-0 z-[1] w-full h-auto object-contain tet:-top-[50px]" />

          <div className="relative z-[2]">
            <div className="flex items-center gap-2 mb-1.5">
              <div className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-500 text-white text-[10px] font-bold shadow-xs">
                ?
              </div>
              <h4 className="text-[13px] font-extrabold text-slate-900">Cần hỗ trợ?</h4>
            </div>
            <p className="text-[12px] font-medium leading-relaxed text-slate-500 mb-2.5">
              Xem hướng dẫn hoặc liên hệ team hỗ trợ.
            </p>
            <button
              type="button"
              disabled={loadingGuides}
              onClick={() => {
                void handleOpenGuides();
                onClose?.();
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-full border border-indigo-200 bg-white/95 px-3 py-1.5 text-[12px] font-extrabold text-indigo-700 shadow-2xs transition cursor-pointer hover:bg-indigo-50/80 hover:border-indigo-300 disabled:opacity-60"
            >
              <span>{loadingGuides ? "Đang mở..." : "📖 Xem hướng dẫn"}</span>
            </button>
          </div>

          {/* Trang trí dưới đáy thẻ */}
          <ThemeImage slot="supportBottom" className="pointer-events-none absolute bottom-0 inset-x-0 z-0 w-full h-auto rounded-b-2xl object-contain tet:rounded-b-3xl" />
        </div>
      </div>
    </div>
  );
}

export function ListingWorkspace({
  initialBrands = [],
  actor,
  initialView = "listing",
  initialNicheSection,
  initialNicheRunOpen = false,
  initialSidebarDark = false,
  initialSettingsTab = "quyen",
  systemSchedules,
}: ListingWorkspaceProps) {
  const allowedFeatureSet = useMemo(
    () => {
      const features = (actor?.allowedFeatures as WorkspaceView[] | undefined) ?? ["listing", "mockups", "sellersprite", "niche", "ppc", "accounting", "shopify"];
      return new Set<WorkspaceView>([
        ...features.filter((f) => f !== "niche"),
        ...(features.includes("niche") && canUseNicheResearch(actor) ? (["niche"] as const) : []),
        "kanban",
        "fulfill",
        ...(actor?.role === "admin" ? (["settings"] as const) : []),
      ]);
    },
    [actor],
  );
  const hasTrelloAccess = allowedFeatureSet.has("listing") || allowedFeatureSet.has("mockups");
  const [brands, setBrands] = useState<BrandProfile[]>(initialBrands);
  const [activeView, setActiveView] = useState<WorkspaceView>(initialView);
  const [nicheSection, setNicheSection] = useState<NicheSection>(() => toNicheSection(initialNicheSection ?? null) ?? "explore");
  const [visitedNicheSections, setVisitedNicheSections] = useState<Record<string, true>>({});
  /** Đang xem chi tiết một ngách mở từ Quản lý quét (?section=scanner&run=…) — ở lại Quản lý quét, không sang Khám phá. */
  const [scannerRunOpen, setScannerRunOpen] = useState(initialNicheRunOpen && !isExploreSection(nicheSection));
  const [nicheUnseen, setNicheUnseen] = useState(0);
  const [storeUnseen, setStoreUnseen] = useState(0);
  const [ppcSection, setPpcSection] = useState<PpcSection>("dashboard");
  const [ppcDashboardTab, setPpcDashboardTab] = useState<PpcDashboardTab>("overview");
  const [ppcNavNonce, setPpcNavNonce] = useState(0);
  const [accountingSection, setAccountingSection] = useState<AccountingSection>("overview");
  const [shopifySection, setShopifySection] = useState<ShopifySection>("dashboard");
  const [accountingSubTab, setAccountingSubTab] = useState<string | undefined>(undefined);
  const [accountingFreshnessTarget, setAccountingFreshnessTarget] = useState<HTMLDivElement | null>(null);
  const [settingsTab, setSettingsTab] = useState<AdminTab>(initialSettingsTab);
  const sidebarTab = activeView === "mockups" ? "mockups" : "trello";
  const viewMode =
    activeView === "sellersprite" || activeView === "niche" || activeView === "ppc" || activeView === "accounting" || activeView === "shopify" || activeView === "kanban" || activeView === "fulfill" || activeView === "settings"
      ? activeView
      : "trello";
  const [showTrelloConfigModal, setShowTrelloConfigModal] = useState(false);
  const [showGuidesModal, setShowGuidesModal] = useState(false);
  const [guides, setGuides] = useState<SystemGuideItem[]>([]);
  const [loadingGuides, setLoadingGuides] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [kanbanPendingCount, setKanbanPendingCount] = useState<number>(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  // Menu điện thoại và nền tối chạy cùng nhịp; đóng nhanh hơn mở một chút
  const navEnter = { duration: reduceMotion ? 0 : 0.25, ease: [0.23, 1, 0.32, 1] as const };
  const navExit = { ...navEnter, duration: reduceMotion ? 0 : 0.2 };
  const [sidebarDark, setSidebarDark] = useState(initialSidebarDark);
  // Bấm logo NCE: đổi ngay trên giao diện rồi lưu vào tài khoản; lưu lỗi thì trả lại như cũ.
  const toggleSidebarDark = useCallback(() => {
    const next = !sidebarDark;
    setSidebarDark(next);
    fetch("/api/settings/ui-preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sidebarDark: next }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      })
      .catch(() => setSidebarDark(!next));
  }, [sidebarDark]);

  const fetchKanbanCount = useCallback(async () => {
    try {
      // Chỉ lấy số góp ý / báo lỗi chưa xong (chưa chuyển sang done), không tải cả bảng
      const res = await fetch("/api/kanban?summary=pending", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { pendingCount?: number };
      if (typeof data.pendingCount === "number") setKanbanPendingCount(data.pendingCount);
    } catch {
      // Bỏ qua lỗi mạng nền
    }
  }, []);

  useEffect(() => {
    void fetchKanbanCount();
    const timer = setInterval(() => {
      if (!document.hidden) void fetchKanbanCount();
    }, 30000); // Tự động làm mới mỗi 30s (bỏ qua khi tab đang ẩn)
    const handleUpdate = () => {
      void fetchKanbanCount();
    };
    window.addEventListener("kanban-count-updated", handleUpdate);
    return () => {
      clearInterval(timer);
      window.removeEventListener("kanban-count-updated", handleUpdate);
    };
  }, [fetchKanbanCount]);

  // Số yêu cầu quét ngách của tài khoản đã xong mà chưa xem (mục "Yêu cầu quét"); trang đó tự báo về 0 khi mở
  const nicheAllowed = allowedFeatureSet.has("niche");
  useEffect(() => {
    if (!nicheAllowed) return;
    const load = async () => {
      try {
        const res = await fetch("/api/niche-research/scan-requests?summary=unseen", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { unseen?: number };
        if (typeof data.unseen === "number") setNicheUnseen(data.unseen);
      } catch {
        // Bỏ qua lỗi mạng nền
      }
    };
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60_000);
    return () => clearInterval(timer);
  }, [nicheAllowed]);

  const notify = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  }, []);

  // Quay về từ liên kết Lark (/api/lark/oauth/callback thêm ?lark=linked): báo thành công rồi bỏ tham số khỏi URL.
  // Đọc ngay lúc render đầu: effect của component con chạy trước và có thể đã viết lại URL.
  const [larkLinkedOnLoad] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("lark") === "linked",
  );
  useEffect(() => {
    if (!larkLinkedOnLoad) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("lark")) {
      url.searchParams.delete("lark");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    const timer = window.setTimeout(() => notify("Đã liên kết Lark. Bot Report Hub vừa nhắn riêng cho bạn trên Lark."), 0);
    return () => window.clearTimeout(timer);
  }, [larkLinkedOnLoad, notify]);

  const selectView = useCallback((view: WorkspaceView) => {
    if (!allowedFeatureSet.has(view)) return;
    setActiveView(view);
    try {
      localStorage.setItem("nce_last_active_view", view);
    } catch { }
    const url = new URL(window.location.href);
    if (view === "listing") {
      url.searchParams.delete("view");
      url.searchParams.delete("section");
    } else {
      url.searchParams.set("view", view);
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [allowedFeatureSet]);

  // Màn Cài đặt (chỉ admin): không ghi vào nce_last_active_view để lần sau mở app không rơi vào Cài đặt.
  const selectSettingsTab = useCallback((tab: AdminTab) => {
    if (!allowedFeatureSet.has("settings")) return;
    setActiveView("settings");
    setSettingsTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set("view", "settings");
    url.searchParams.delete("section");
    url.searchParams.delete("subtab");
    if (tab === "quyen") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [allowedFeatureSet]);

  useEffect(() => {
    if (activeView !== "niche") return;
    // Trang chi tiết mở từ mục khác dùng chung khung Khám phá ngách → đã dựng thì giữ luôn
    setVisitedNicheSections((cur) =>
      cur[nicheSection] && (cur.explore || !scannerRunOpen)
        ? cur
        : { ...cur, [nicheSection]: true, ...(scannerRunOpen ? { explore: true as const } : {}) },
    );
  }, [activeView, nicheSection, scannerRunOpen]);

  const selectNicheSection = useCallback((section: NicheSection) => {
    if (!allowedFeatureSet.has("niche")) return;
    setActiveView("niche");
    setNicheSection(section);
    try {
      localStorage.setItem("nce_last_active_view", "niche");
      localStorage.setItem("nce_last_niche_section", section);
    } catch { }
    const url = new URL(window.location.href);
    url.searchParams.set("view", "niche");
    if (section === "explore") url.searchParams.delete("section");
    else url.searchParams.set("section", section);
    // Đổi mục ở thanh bên thì đóng trang chi tiết ngách đang mở (của Khám phá hoặc Quản lý quét)
    const hadRun = url.searchParams.has("run");
    url.searchParams.delete("run");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    setScannerRunOpen(false);
    if (hadRun) window.dispatchEvent(new CustomEvent("nce:niche-open-run"));
  }, [allowedFeatureSet]);

  // Từ Quản lý quét bấm vào một ngách → mở trang chi tiết ngay trong Quản lý quét (giữ ?section=…, nút Quay lại /
  // Back của trình duyệt về đúng danh sách Quản lý quét). Không chuyển sang Khám phá ngách.
  const openNicheRun = useCallback((runId: string) => {
    const url = new URL(window.location.href);
    // Bấm vào tên ngách chạy cả onClick của nút lẫn của dòng → chỉ ghi lịch sử một lần, kẻo phải bấm Back hai lần
    if (url.searchParams.get("run") === runId) return;
    url.searchParams.set("view", "niche");
    url.searchParams.set("run", runId);
    window.history.pushState({ nicheRun: runId }, "", `${url.pathname}${url.search}${url.hash}`);
    setScannerRunOpen(true);
    // Không phát PopStateEvent giả: state thiếu __NA của Next.js nên router Next sẽ tải lại cả trang.
    window.dispatchEvent(new CustomEvent("nce:niche-open-run", { detail: runId }));
  }, []);

  // Nút Back / Forward: đồng bộ mục con Nghiên cứu ngách theo ?section= (và trang chi tiết ngách mở từ Quản lý quét)
  useEffect(() => {
    const onPop = () => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("view") !== "niche") return;
      const section = toNicheSection(url.searchParams.get("section")) ?? "explore";
      setNicheSection(section);
      setScannerRunOpen(!isExploreSection(section) && url.searchParams.has("run"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const selectPpcDashboardTab = useCallback((tab: PpcDashboardTab) => {
    if (!allowedFeatureSet.has("ppc")) return;
    setActiveView("ppc");
    setPpcSection("dashboard");
    setPpcDashboardTab(tab);
    try {
      localStorage.setItem("nce_last_active_view", "ppc");
      localStorage.setItem("nce_last_ppc_section", "dashboard");
      localStorage.setItem("nce_ppc_last_tab", tab);
      const url = new URL(window.location.href);
      url.searchParams.set("view", "ppc");
      url.searchParams.delete("section");
      if (tab === "overview") {
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("tab", tab);
      }
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch { }
  }, [allowedFeatureSet]);

  const selectPpcSection = useCallback((section: PpcSection) => {
    if (!allowedFeatureSet.has("ppc")) return;
    setActiveView("ppc");
    setPpcSection(section);
    if (section === "dashboard") {
      setPpcDashboardTab("overview");
      setPpcNavNonce((prev) => prev + 1);
    }
    try {
      localStorage.setItem("nce_last_active_view", "ppc");
      localStorage.setItem("nce_last_ppc_section", section);
      const url = new URL(window.location.href);
      url.searchParams.set("view", "ppc");
      if (section === "dashboard") {
        url.searchParams.delete("section");
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("section", section);
        url.searchParams.delete("tab");
      }
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch { }
  }, [allowedFeatureSet]);

  const selectAccountingSection = useCallback(
    (section: AccountingSection = "overview", subTab?: string) => {
      if (!allowedFeatureSet.has("accounting")) return;
      setActiveView("accounting");
      setAccountingSection(section);
      setAccountingSubTab(subTab);
      try {
        localStorage.setItem("nce_last_active_view", "accounting");
        localStorage.setItem("nce_last_accounting_section", section);
        if (subTab) {
          localStorage.setItem("nce_last_accounting_subtab", subTab);
        } else {
          localStorage.removeItem("nce_last_accounting_subtab");
        }
        const url = new URL(window.location.href);
        url.searchParams.set("view", "accounting");
        if (section === "overview") {
          url.searchParams.delete("section");
          url.searchParams.delete("subtab");
        } else {
          url.searchParams.set("section", section);
          if (subTab) {
            url.searchParams.set("subtab", subTab);
          } else {
            url.searchParams.delete("subtab");
          }
        }
        url.searchParams.delete("tab");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { }
    },
    [allowedFeatureSet],
  );

  const selectShopifySection = useCallback(
    (section: ShopifySection) => {
      if (!allowedFeatureSet.has("shopify")) return;
      setActiveView("shopify");
      setShopifySection(section);
      try {
        localStorage.setItem("nce_last_active_view", "shopify");
        localStorage.setItem("nce_last_shopify_section", section);
        const url = new URL(window.location.href);
        url.search = "";
        url.searchParams.set("view", "shopify");
        if (section !== "dashboard") url.searchParams.set("section", section);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { }
    },
    [allowedFeatureSet],
  );

  // Các trang Accounting tự chuyển mục (vd bấm dòng phôi ở KPI → KQKD SKU)
  useEffect(() => {
    const go = (e: Event) => {
      const detail = (e as CustomEvent<{ section?: AccountingSection; subTab?: string }>).detail;
      if (detail?.section) selectAccountingSection(detail.section, detail.subTab);
    };
    window.addEventListener("acc_navigate_section", go);
    return () => window.removeEventListener("acc_navigate_section", go);
  }, [selectAccountingSection]);

  // Restore position on initial mount if not specified in SSR initialView
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const urlView = url.searchParams.get("view") as WorkspaceView | null;
      const rawSection = url.searchParams.get("section");
      const normalizedPpcSection = (rawSection === "scale_kw" ? "sale_kw" : rawSection) as PpcSection | null;
      const urlSection = normalizedPpcSection;
      const urlTab = url.searchParams.get("tab") as PpcDashboardTab | null;
      const savedView = localStorage.getItem("nce_last_active_view") as WorkspaceView | null;
      const savedSection = localStorage.getItem("nce_last_ppc_section") as PpcSection | null;
      const savedTab = localStorage.getItem("nce_ppc_last_tab") as PpcDashboardTab | null;

      const effectiveView = urlView || savedView;
      const validViews: WorkspaceView[] = ["listing", "mockups", "sellersprite", "niche", "ppc", "accounting", "shopify", "kanban", "fulfill"];
      const validPpcSections: PpcSection[] = ["dashboard", "negative_keyword", "sale_kw", "new_camp", "auto_bid", "manual_bid", "phoi", "rules"];
      const validDashboardTabs: PpcDashboardTab[] = ["overview", "portfolios", "campaigns", "targets", "search_terms", "skus", "st_campaigns"];
      const validAccountingSections: AccountingSection[] = [
        "overview",
        "stores",
        "inventory",
        "files",
        "orders",
        "import",
        "financials",
        "kqkd",
        "kpi",
        "estimator",
        "reports",
        "admin",
        "access",
        "dashboard",
        "revenue",
        "costs",
        "amazon_fees",
        "ads",
        "pnl",
        "settlements",
      ];
      if (urlView === "settings" && allowedFeatureSet.has("settings")) {
        setActiveView("settings");
        setSettingsTab(parseAdminTab(url.searchParams.get("tab") ?? undefined));
      } else if (effectiveView && validViews.includes(effectiveView) && allowedFeatureSet.has(effectiveView)) {
        setActiveView(effectiveView);
        if (effectiveView === "niche") {
          const savedNiche = toNicheSection(localStorage.getItem("nce_last_niche_section"));
          const fromUrl =
            urlView === "niche" ? (toNicheSection(rawSection) ?? (url.searchParams.get("run") ? "explore" : null)) : null;
          const initialSection = fromUrl ?? savedNiche ?? "explore";
          setNicheSection(initialSection);
          // Tải lại trang khi đang xem chi tiết ngách mở từ Quản lý quét → vẫn ở Quản lý quét
          setScannerRunOpen(urlView === "niche" && !isExploreSection(initialSection) && url.searchParams.has("run"));
        }
        if (effectiveView === "ppc") {
          const effectiveSection = urlSection || savedSection;
          if (effectiveSection && validPpcSections.includes(effectiveSection)) {
            setPpcSection(effectiveSection);
            if (effectiveSection === "dashboard") {
              const effectiveTab = urlTab || savedTab;
              if (effectiveTab && validDashboardTabs.includes(effectiveTab)) {
                setPpcDashboardTab(effectiveTab);
              }
            }
          }
        } else if (effectiveView === "shopify") {
          const saved = urlView === "shopify" ? (rawSection ?? "dashboard") : localStorage.getItem("nce_last_shopify_section");
          if (isShopifySection(saved)) setShopifySection(saved);
        } else if (effectiveView === "accounting") {
          const savedAccSection = localStorage.getItem("nce_last_accounting_section") as AccountingSection | null;
          const savedAccSubTab = localStorage.getItem("nce_last_accounting_subtab") || undefined;
          const urlSubTab = url.searchParams.get("subtab") || undefined;
          const effectiveAccSection = (urlSection as AccountingSection) || savedAccSection;
          if (effectiveAccSection && validAccountingSections.includes(effectiveAccSection)) {
            if (effectiveAccSection === "dashboard") {
              setAccountingSection("overview");
            } else if (
              effectiveAccSection === "revenue" ||
              effectiveAccSection === "costs" ||
              effectiveAccSection === "amazon_fees" ||
              effectiveAccSection === "ads" ||
              effectiveAccSection === "pnl" ||
              effectiveAccSection === "financials"
            ) {
              setAccountingSection("financials");
              // Financials chia theo kỳ (day / week / month, hoặc key tab cũ) — xem financials-groups.ts
              setAccountingSubTab(
                effectiveAccSection === "pnl" ? "fba" : effectiveAccSection === "financials" ? urlSubTab || savedAccSubTab : effectiveAccSection,
              );
            } else if (effectiveAccSection === "settlements") {
              setAccountingSection("reports");
              setAccountingSubTab(effectiveAccSection);
            } else {
              setAccountingSection(effectiveAccSection);
              setAccountingSubTab(urlSubTab || savedAccSubTab);
            }
          }
        }
      }
    } catch { }
  }, [allowedFeatureSet]);

  const handleOpenGuides = async () => {
    setLoadingGuides(true);
    try {
      const res = await fetch("/api/guides", { cache: "no-store" });
      const data = await res.json() as { guides?: SystemGuideItem[]; error?: string };
      if (!res.ok || !data.guides) throw new Error(data.error || "Không thể tải tài liệu.");
      const list = data.guides;
      setGuides(list);
      if (list.length === 0) {
        notify("Chưa có tài liệu hướng dẫn nào. Vui lòng liên hệ Quản trị viên.");
      } else if (list.length === 1) {
        window.open(`/api/guides/${list[0].id}`, "_blank");
      } else {
        setShowGuidesModal(true);
      }
    } catch {
      notify("Không thể tải danh sách tài liệu hướng dẫn.");
    } finally {
      setLoadingGuides(false);
    }
  };

  const refreshBrands = useCallback(async () => {
    try {
      const res = await fetch("/api/brands");
      if (res.ok) {
        const data = (await res.json()) as { brands: BrandProfile[] };
        setBrands(data.brands || []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void fetch("/api/auth/session");
    const timer = hasTrelloAccess
      ? window.setTimeout(() => void refreshBrands(), 0)
      : undefined;
    return () => window.clearTimeout(timer);
  }, [hasTrelloAccess, refreshBrands]);

  // Theo dõi thông báo chấm đỏ khi có batch hoàn tất cho riêng tài khoản hiện tại
  const [hasUnreadBatch, setHasUnreadBatch] = useState(false);
  const userBatchSeenKey = `trello_batch_last_seen_${actor?.userId || "anon"}`;

  const checkUnreadBatch = useCallback(async () => {
    try {
      const res = await fetch("/api/trello/batch-jobs/active", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.activeBatches)) return;

      const lastSeenStr = localStorage.getItem(userBatchSeenKey);
      const lastSeenTime = lastSeenStr ? Number(lastSeenStr) : 0;

      const hasNewCompleted = data.activeBatches.some((b: { status?: string; completed_at?: string; updated_at?: string }) => {
        if (b.status !== "completed" && b.status !== "failed") return false;
        const batchTime = new Date(b.completed_at || b.updated_at || 0).getTime();
        return batchTime > lastSeenTime;
      });

      setHasUnreadBatch(hasNewCompleted);
    } catch { }
  }, [userBatchSeenKey]);

  // Chấm đỏ "batch xong": khung chung của mọi mục nên chỉ hỏi 60s/lần khi tab đang mở (trước đây 6s kể cả tab ẩn —
  // hơn nửa số request của cả web); batch mới tạo / quay lại tab thì hỏi ngay.
  useEffect(() => {
    void checkUnreadBatch();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void checkUnreadBatch();
    }, 60000);

    const handleBatchUpdate = () => {
      void checkUnreadBatch();
    };
    const handleVisible = () => {
      if (document.visibilityState === "visible") void checkUnreadBatch();
    };
    window.addEventListener("batch-job-updated", handleBatchUpdate);
    document.addEventListener("visibilitychange", handleVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener("batch-job-updated", handleBatchUpdate);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [checkUnreadBatch]);

  const markBatchAsRead = useCallback(() => {
    try {
      localStorage.setItem(userBatchSeenKey, Date.now().toString());
    } catch { }
    setHasUnreadBatch(false);
  }, [userBatchSeenKey]);

  return (
    <div className="flex h-[100dvh] w-full max-w-full overflow-hidden bg-slate-50 text-slate-800 font-sans">
      {/* LEFT SIDEBAR NAVIGATION (Desktop: lg+) */}
      <aside
        className="border-slate-200/80 bg-white hidden lg:flex w-64 shrink-0 flex-col justify-between border-r p-3.5 shadow-xs select-none overflow-y-auto"
      >
        <WorkspaceSidebar
          actor={actor}
          sidebarTab={sidebarTab}
          viewMode={viewMode}
          activeView={activeView}
          hasUnreadBatch={hasUnreadBatch}
          markBatchAsRead={markBatchAsRead}
          selectView={selectView}
          selectNicheSection={selectNicheSection}
          nicheSection={nicheSection}
          nicheUnseen={nicheUnseen}
          storeUnseen={storeUnseen}
          selectPpcSection={selectPpcSection}
          selectPpcDashboardTab={selectPpcDashboardTab}
          ppcSection={ppcSection}
          ppcDashboardTab={ppcDashboardTab}
          selectAccountingSection={selectAccountingSection}
          selectShopifySection={selectShopifySection}
          shopifySection={shopifySection}
          accountingSection={accountingSection}
          accountingSubTab={accountingSubTab}
          kanbanPendingCount={kanbanPendingCount}
          loadingGuides={loadingGuides}
          handleOpenGuides={handleOpenGuides}
          dark={sidebarDark}
          onToggleDark={toggleSidebarDark}
          settingsTab={activeView === "settings" ? settingsTab : null}
          selectSettingsTab={selectSettingsTab}
        />
      </aside>

      {/* MOBILE SIDEBAR DRAWER OVERLAY (< lg) */}
      <AnimatePresence>
      {mobileNavOpen && (
        <motion.div key="mobile-nav" exit={{ pointerEvents: "none" }} className="fixed inset-0 z-[60] flex lg:hidden">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: navEnter }}
            exit={{ opacity: 0, transition: navExit }}
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <motion.aside
            initial={{ transform: "translateX(-100%)" }}
            animate={{ transform: "translateX(0%)", transition: navEnter }}
            exit={{ transform: "translateX(-100%)", transition: navExit }}
            className="bg-white relative flex h-full w-72 max-w-[85vw] flex-col p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl z-10 overflow-x-hidden overflow-y-auto overscroll-y-contain touch-pan-y [-webkit-overflow-scrolling:touch] select-none"
          >
            <WorkspaceSidebar
              actor={actor}
              sidebarTab={sidebarTab}
              viewMode={viewMode}
              activeView={activeView}
              hasUnreadBatch={hasUnreadBatch}
              markBatchAsRead={markBatchAsRead}
              selectView={selectView}
              selectNicheSection={selectNicheSection}
              nicheSection={nicheSection}
              nicheUnseen={nicheUnseen}
              storeUnseen={storeUnseen}
              selectPpcSection={selectPpcSection}
              selectPpcDashboardTab={selectPpcDashboardTab}
              ppcSection={ppcSection}
              ppcDashboardTab={ppcDashboardTab}
              selectAccountingSection={selectAccountingSection}
          selectShopifySection={selectShopifySection}
          shopifySection={shopifySection}
              accountingSection={accountingSection}
              accountingSubTab={accountingSubTab}
              kanbanPendingCount={kanbanPendingCount}
              loadingGuides={loadingGuides}
              handleOpenGuides={handleOpenGuides}
              isMobile={true}
              onClose={() => setMobileNavOpen(false)}
              dark={sidebarDark}
              onToggleDark={toggleSidebarDark}
              settingsTab={activeView === "settings" ? settingsTab : null}
              selectSettingsTab={selectSettingsTab}
            />
          </motion.aside>
        </motion.div>
      )}
      </AnimatePresence>

      {/* MAIN WORKSPACE AREA */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* TOP NAVBAR HEADER */}
        {/* new_camp: chỉ hiện header dưới lg để có nút mở menu; trên desktop màn này không có header */}
        {!(viewMode === "ppc" && !["phoi", "rules", "new_camp"].includes(ppcSection)) && (
          <>
          {/* iOS 26+ phủ lớp mờ lên mép trên của app mở từ MH chính, trừ khi có phần tử fixed nền đặc sát mép.
              Vì vậy dưới lg header là fixed, ô trống này giữ chỗ cho nó. */}
          <div aria-hidden="true" className="h-[calc(var(--spacing)*13+env(safe-area-inset-top))] shrink-0 lg:hidden" />
          <header className={`ui-season-strip flex h-[calc(var(--spacing)*13+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] shrink-0 items-center justify-between border-b border-slate-200/80 bg-white px-3 sm:px-5 shadow-2xs z-50 max-lg:fixed max-lg:inset-x-0 max-lg:top-0 lg:relative ${viewMode === "ppc" && ppcSection === "new_camp" ? "lg:hidden" : ""}`}>
            {/* Active View Title & Mobile Hamburger Button */}
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="flex lg:hidden h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
                title="Mở menu điều hướng"
                aria-label="Mở menu điều hướng"
              >
                <ListIcon size={18} weight="bold" />
              </button>
              <span className="hidden sm:flex h-2.5 w-2.5 rounded-full bg-indigo-600 ring-4 ring-indigo-100 shrink-0" />
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-800 truncate max-w-[150px] xs:max-w-[220px] sm:max-w-md md:max-w-none">
                {viewMode === "settings"
                  ? `Cài đặt - ${ADMIN_TABS.find((item) => item.id === settingsTab)?.label ?? ""}`
                  : viewMode === "sellersprite"
                    ? "Đào Keyword"
                    : viewMode === "niche"
                      ? `Nghiên cứu ngách - ${isExploreSection(nicheSection) ? "Khám phá ngách" : nicheSection === "newreleases" ? "New Releases" : nicheSection === "requests" ? "Ngách của tôi" : nicheSection === "stores" ? "Khám phá store" : nicheSection === "favorites" ? "Yêu thích" : nicheSection === "rnd" ? "AI R&D" : "Quản lý quét"}`
                      : viewMode === "ppc"
                        ? ppcSection === "phoi"
                          ? "Amazon PPC - Quản Lý Phôi (Cost Master)"
                          : ppcSection === "rules"
                            ? "Amazon PPC - Quản Lý Rule PPC"
                            : ppcSection === "negative_keyword"
                              ? "Amazon PPC - Negative Keyword (ST Optimization)"
                              : ppcSection === "sale_kw"
                                ? "Amazon PPC - Lên Campaign Sale KW"
                                : ppcSection === "new_camp"
                                  ? "Amazon PPC - Lên Camp SKU Mới"
                                  : ppcSection === "auto_bid"
                                    ? "Amazon PPC - Đề Xuất & Auto Bid"
                                    : ppcSection === "manual_bid"
                                      ? "Amazon PPC - Manual Bid"
                                      : ppcDashboardTab === "portfolios"
                                        ? "Amazon PPC - Portfolio"
                                        : ppcDashboardTab === "campaigns"
                                          ? "Amazon PPC - Quản Lý Campaign"
                                          : ppcDashboardTab === "targets"
                                            ? "Amazon PPC - Quản Lý Target & Keyword"
                                            : ppcDashboardTab === "search_terms"
                                              ? "Amazon PPC - Báo Cáo Search Terms"
                                              : ppcDashboardTab === "skus"
                                                ? "Amazon PPC - Hiệu Suất Theo SKU"
                                                : ppcDashboardTab === "st_campaigns"
                                                  ? "Amazon PPC - Đối Soát Search Term"
                                                  : "Amazon PPC Dashboard & Analytics"
                        : viewMode === "shopify"
                          ? `Shopify - ${SHOPIFY_SECTIONS.find((s) => s.key === shopifySection)?.label ?? ""}`
                        : viewMode === "accounting"
                          ? accountingSection === "stores"
                            ? "Accounting - Quản Lý Store"
                            : accountingSection === "overview" || accountingSection === "dashboard"
                              ? "Accounting - Overview & Dashboard"
                              : accountingSection === "inventory"
                                ? "Accounting - Quản Lý Inventory"
                                : accountingSection === "orders" || accountingSection === "import"
                                  ? "Accounting - Quản Lý Import Dữ Liệu"
                                  : accountingSection === "financials" ||
                                    accountingSection === "revenue" ||
                                    accountingSection === "costs" ||
                                    accountingSection === "amazon_fees" ||
                                    accountingSection === "ads"
                                    ? "Accounting - Financials (Tài Chính)"
                                    : accountingSection === "kqkd"
                                      ? "Accounting - SKU Testing"
                                      : accountingSection === "kpi"
                                        ? "Accounting - KPI kinh doanh"
                                        : accountingSection === "estimator"
                                          ? "Accounting - Estimator"
                                        : accountingSection === "reports" ||
                                          accountingSection === "pnl" ||
                                          accountingSection === "settlements"
                                          ? "Accounting - Payout Amount"
                                          : "Accounting - System Admin"
                          : sidebarTab === "mockups"
                            ? "Auto Mockup Generator"
                            : "Bảng Trello Kanban & Listing"}
              </h2>
            </div>

            {/* Right Header Items: Trello Config & User Avatar */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {viewMode === "accounting" && <div ref={setAccountingFreshnessTarget} className="empty:hidden" />}
              {hasTrelloAccess && viewMode !== "ppc" && viewMode !== "accounting" && viewMode !== "shopify" && viewMode !== "niche" && viewMode !== "settings" ? (
                <button
                  type="button"
                  data-tour="lst-btn-trello-config"
                  data-tour-safe
                  onClick={() => setShowTrelloConfigModal(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-extrabold text-slate-700 shadow-2xs hover:bg-slate-50 hover:border-slate-300 transition duration-150 cursor-pointer"
                  title="Cấu hình Board và các cột Trello"
                >
                  <GearIcon size={16} className="text-slate-500" weight="bold" />
                  <span className="hidden sm:inline">Cấu hình Trello</span>
                </button>
              ) : null}

              {actor ? (
                <AccountMenu actor={actor} adminItemsInSidebar />
              ) : (
                <AccountMenu
                  adminItemsInSidebar
                  actor={{
                    teamId: "default",
                    userId: "guest",
                    displayName: "User",
                    role: "admin",
                    ruleProfile: "",
                  }}
                />
              )}
            </div>
          </header>
          </>
        )}

        {/* ALERTS AND TOASTS */}
        {error ? (
          <div
            className="fixed left-1/2 top-16 z-50 flex w-[min(92vw,560px)] -translate-x-1/2 items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/95 p-3.5 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-150"
            role="alert"
          >
            <WarningCircleIcon className="mt-0.5 shrink-0 text-rose-600" size={19} weight="fill" />
            <p className="flex-1 text-xs font-bold text-rose-900">{error}</p>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setError(null)}
              className="text-rose-500 hover:text-rose-800 p-0.5 rounded-lg hover:bg-rose-100 transition cursor-pointer"
            >
              <XIcon size={16} />
            </button>
          </div>
        ) : null}

        {toast ? (
          <div
            className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-slate-900/95 backdrop-blur-md px-5 py-2.5 text-xs font-bold text-white shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200"
            role="status"
          >
            {toast}
          </div>
        ) : null}

        {/* BATCH LISTING RUNNER - CHỈ HIỂN THỊ KHI Ở TAB LISTING ĐỂ KHÔNG RỐI MẮT Ở CÁC MỤC KHÁC */}
        {viewMode === "trello" && sidebarTab === "trello" && <GlobalListingBatchBar />}

        {/* VIEW MODE CONTENT */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {viewMode === "settings" && actor ? (
            <div className="h-full w-full overflow-y-auto bg-slate-100 thin-scrollbar">
              <AdminConsole
                actor={actor}
                schedules={systemSchedules}
                tab={settingsTab}
              />
            </div>
          ) : viewMode === "kanban" ? (
            <div className="font-accounting-system h-full w-full overflow-hidden bg-slate-50">
              <KanbanBoard currentUser={actor ? { displayName: actor.displayName, email: actor.email } : undefined} />
            </div>
          ) : viewMode === "sellersprite" ? (
            <div className="h-full w-full overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-50 thin-scrollbar">
              <SellerSpriteKeywordMiner
                onImportKeywords={() => {
                  selectView("listing");
                  notify("Đã đào xong từ khóa SellerSprite.");
                }}
              />
            </div>
          ) : viewMode === "niche" ? (
            <>
              {/* Khám phá ngách: chỉ dựng khi mở lần đầu (bảng nặng), sau đó luôn giữ (ẩn khi sang mục khác) để quay lại
                  không mất bộ lọc / vị trí đang xem */}
              {/* Chi tiết ngách mở từ Quản lý quét cũng dùng khung này (tiêu đề "Quản lý quét / …"), danh sách
                  Quản lý quét chỉ ẩn đi nên quay lại vẫn giữ nguyên bộ lọc / vị trí */}
              {(isExploreSection(nicheSection) || scannerRunOpen || visitedNicheSections.explore) && <div
                hidden={!isExploreSection(nicheSection) && !scannerRunOpen}
                className="relative h-full w-full overflow-x-hidden overflow-y-auto bg-slate-50 thin-scrollbar"
              >
                <UiTab value="niche/explore">
                  <NicheResearchView
                    tab="market"
                    onTabChange={() => selectNicheSection("explore")}
                    origin={isExploreSection(nicheSection) ? "explore" : nicheSection === "requests" ? "requests" : nicheSection === "stores" ? "stores" : "scanner"}
                  />
                </UiTab>
              </div>}
              {(nicheSection === "requests" || visitedNicheSections.requests) && (
                <div hidden={scannerRunOpen || nicheSection !== "requests"} className="relative h-full w-full overflow-y-auto bg-slate-50 thin-scrollbar">
                  <UiTab value="niche/requests">
                    <ScanRequestsPage active={!scannerRunOpen && nicheSection === "requests"} onOpenRun={openNicheRun} onUnseenChange={setNicheUnseen} />
                  </UiTab>
                </div>
              )}
              {(nicheSection === "stores" || visitedNicheSections.stores) && (
                <div hidden={scannerRunOpen || nicheSection !== "stores"} className="relative h-full w-full overflow-y-auto bg-slate-50 thin-scrollbar">
                  <UiTab value="niche/stores">
                    <StoreRequestsPage onOpenRun={openNicheRun} onUnseenChange={setStoreUnseen} />
                  </UiTab>
                </div>
              )}
              {(nicheSection === "favorites" || visitedNicheSections.favorites) && (
                <div hidden={scannerRunOpen || nicheSection !== "favorites"} className="relative h-full w-full overflow-y-auto bg-slate-50 thin-scrollbar">
                  <UiTab value="niche/favorites">
                    <FavoritesView />
                  </UiTab>
                </div>
              )}
              {(nicheSection === "rnd" || visitedNicheSections.rnd) && (
                <div hidden={scannerRunOpen || nicheSection !== "rnd"} className="relative h-full w-full overflow-y-auto bg-slate-50 thin-scrollbar">
                  <UiTab value="niche/rnd">
                    <RndView />
                  </UiTab>
                </div>
              )}
              {(nicheSection === "newreleases" || visitedNicheSections.newreleases) && (
                <div hidden={scannerRunOpen || nicheSection !== "newreleases"} className="relative h-full w-full overflow-y-auto bg-slate-50 thin-scrollbar">
                  <UiTab value="niche/newreleases">
                    <NewReleasesView />
                  </UiTab>
                </div>
              )}
              {((!isExploreSection(nicheSection) && nicheSection !== "newreleases" && nicheSection !== "requests" && nicheSection !== "stores" && nicheSection !== "favorites" && nicheSection !== "rnd") ||
                visitedNicheSections.scanner ||
                visitedNicheSections.list ||
                visitedNicheSections.settings ||
                visitedNicheSections.dictionary ||
                visitedNicheSections.nrscan) && (
                  <div
                    hidden={
                      scannerRunOpen ||
                      isExploreSection(nicheSection) ||
                      nicheSection === "newreleases" ||
                      nicheSection === "requests" ||
                      nicheSection === "stores" ||
                      nicheSection === "favorites" ||
                      nicheSection === "rnd"
                    }
                    className="relative h-full w-full overflow-x-hidden overflow-y-auto bg-slate-50 thin-scrollbar"
                  >
                    <UiTab value="niche/scanner">
                      <NicheScanAdmin
                        tab={nicheSection === "settings" || nicheSection === "dictionary" || nicheSection === "nrscan" || nicheSection === "list" ? nicheSection : "scanner"}
                        onTabChange={selectNicheSection}
                        onOpenRun={openNicheRun}
                      />
                    </UiTab>
                  </div>
                )}
              <GuideAssistant
                screen="niche-research"
                title="Trợ lý Nghiên cứu ngách"
                tours={NICHE_RESEARCH_TOURS}
                context={{
                  page: `Nghiên cứu ngách · ${NICHE_NAV.find((n) => n.sections.includes(nicheSection))?.label ?? "Khám phá ngách"}`,
                }}
                contextChips={[NICHE_NAV.find((n) => n.sections.includes(nicheSection))?.label ?? "Khám phá ngách"]}
                suggestions={[
                  "Cách đọc các chỉ số trong Chi tiết ASIN?",
                  "Số Bán/tháng và Mới nổi tính từ đâu?",
                  "Đánh giá Tốt / Trung bình chấm theo tiêu chí nào?",
                  "Lên kệ trong 3/6/12 tháng ảnh hưởng tới những số nào?",
                  "Bộ lọc FBA/FBM ở Khám phá ngách và New Releases khác nhau thế nào?",
                ]}
              />
            </>
          ) : viewMode === "ppc" ? (
            <AccBlackGrid className="acc-grid-soft font-accounting-system h-full w-full overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-50 thin-scrollbar">
              {/* Các mục PPC không dùng header của PpcDashboard: tự gắn nhãn thời điểm Helium 10 lên trên cùng */}
              {ppcSection === "phoi" || ppcSection === "rules" || ppcSection === "new_camp" ? (
                <div className="mb-3 flex justify-end">
                  <PpcH10UpdatedNote />
                </div>
              ) : null}
              {ppcSection === "phoi" ? (
                <PpcCostMasterStandalone />
              ) : ppcSection === "rules" ? (
                <PpcRuleManagerStandalone />
              ) : ppcSection === "new_camp" ? (
                <PpcNewCampView />
              ) : (
                <PpcDashboard
                  isEmbedded={true}
                  actor={actor}
                  navNonce={ppcNavNonce}
                  onOpenMobileNav={() => setMobileNavOpen(true)}
                  standaloneTab={
                    ppcSection === "negative_keyword"
                      ? "st_optimization"
                      : ppcSection === "sale_kw"
                        ? "sale_kw"
                        : ppcSection === "auto_bid"
                          ? "recommendations"
                          : ppcSection === "manual_bid"
                            ? "manual_bid"
                            : undefined
                  }
                  initialTab={
                    ppcSection === "negative_keyword"
                      ? "st_optimization"
                      : ppcSection === "sale_kw"
                        ? "sale_kw"
                        : ppcSection === "auto_bid"
                          ? "recommendations"
                          : ppcSection === "manual_bid"
                            ? "manual_bid"
                            : ppcDashboardTab
                  }
                  activeTabProp={
                    ppcSection === "dashboard" ? ppcDashboardTab : undefined
                  }
                  onTabChange={(newTab) => {
                    if (ppcSection === "dashboard") {
                      if (["overview", "campaigns", "targets", "search_terms", "skus", "st_campaigns"].includes(newTab)) {
                        setPpcDashboardTab(newTab as PpcDashboardTab);
                      }
                    }
                  }}
                />
              )}
            </AccBlackGrid>
          ) : viewMode === "accounting" ? (
            <div className="font-accounting-system h-full w-full overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-50 thin-scrollbar">
              <AccountingFreshnessTarget.Provider value={accountingFreshnessTarget}>
                <AccountingWorkspace
                  activeSection={
                    // Mục System Admin chỉ dành cho Admin / Kế toán: link / localStorage cũ trỏ vào đó thì về Overview
                    actor?.role !== "admin" && actor?.role !== "accountant" && ACCOUNTING_ADMIN_SECTIONS.has(accountingSection)
                      ? "overview"
                      : accountingSection
                  }
                  activeSubTab={accountingSubTab}
                  onSectionChange={(s, tab) => selectAccountingSection(s, tab)}
                />
              </AccountingFreshnessTarget.Provider>
            </div>
          ) : viewMode === "shopify" ? (
            <div className="font-accounting-system h-full w-full overflow-y-auto p-3 sm:p-4 md:p-6 bg-slate-50 thin-scrollbar">
              <ShopifyWorkspace section={shopifySection} onSectionChange={selectShopifySection} />
            </div>
          ) : viewMode === "fulfill" ? (
            <div lang="en" className="fulfill-root h-full min-h-0 w-full overflow-y-auto px-4 py-6 lg:px-8">
              <FulfillView />
            </div>
          ) : (
            <div className="h-full w-full overflow-hidden">
              <TrelloBoardView
                brands={brands}
                activeTab={sidebarTab === "mockups" ? "mockups" : "listing"}
                showConfigModal={showTrelloConfigModal}
                onCloseConfigModal={() => setShowTrelloConfigModal(false)}
                onListingCreated={(listing) => {
                  notify(`Listing cho SKU ${listing.input.internal_name} đã được tạo.`);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* GUIDES MODAL */}
      {showGuidesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="max-h-[calc(100dvh-4rem)] w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-150 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 bg-slate-50/50">
              <div className="flex items-center gap-2.5">
                <div className="grid h-8 w-8 place-items-center rounded-xl bg-rose-50 text-rose-600 border border-rose-100">
                  <FilePdfIcon size={18} weight="fill" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Tài liệu Hướng dẫn sử dụng</h3>
                  <p className="text-[11px] font-medium text-slate-500">{guides.length} tài liệu PDF</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuidesModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <XIcon size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto max-h-96 space-y-2.5 thin-scrollbar">
              {guides.map((guide) => (
                <div
                  key={guide.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 hover:border-indigo-300 hover:bg-indigo-50/20 transition shadow-2xs"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-rose-50 text-rose-600 border border-rose-100 mt-0.5">
                      <FilePdfIcon size={20} weight="fill" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs font-extrabold text-slate-900 truncate">{guide.title}</h4>
                      {guide.description && (
                        <p className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{guide.description}</p>
                      )}
                      <p className="mt-0.5 text-[10px] text-slate-400 font-mono">
                        {guide.filename}
                      </p>
                    </div>
                  </div>
                  <a
                    href={`/api/guides/${guide.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 transition shrink-0 shadow-xs"
                  >
                    <EyeIcon size={14} weight="bold" />
                    Xem PDF
                  </a>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
