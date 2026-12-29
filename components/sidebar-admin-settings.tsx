"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  BellRingingIcon,
  CaretDownIcon,
  CloudArrowDownIcon,
  GearSixIcon,
  HardDrivesIcon,
  LinkSimpleIcon,
  RobotIcon,
  SignOutIcon,
  TelegramLogoIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { logoutNceHub, usePendingUserCount } from "@/components/account-menu";
import { LarkNotificationSettingsModal } from "@/components/lark-notification-settings-modal";
import type { AdminTab } from "@/lib/admin/admin-tabs";

const SUB_ITEM_CLASS =
  "flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-600 transition-all cursor-pointer hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60";
const SUB_ITEM_ACTIVE_CLASS =
  "ui-lixi flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-bold transition-all cursor-pointer bg-gradient-to-r from-[var(--ui-accent)] to-[var(--ui-accent-2)] text-white shadow-sm shadow-[var(--ui-accent-2)]/20 tet:ring-1 tet:ring-inset tet:ring-amber-300";

function PendingBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-black leading-none text-white shadow-xs"
      title={`${count} người dùng chờ duyệt`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Nhóm "Cài đặt" của admin trong sidebar. Bấm "Cài đặt" → mở màn phân quyền (/?view=settings, sidebar vẫn giữ)
 * và xổ nhóm con: Phân quyền, Crawl H10, Hệ thống (sức khỏe server + lưu trữ + CheapKey), AI Agent, Thông báo Lark, Bot Telegram, Đăng xuất.
 * Chỉ render cho admin; user thường vẫn dùng menu góc.
 */
export function SidebarAdminSettings({
  activeTab,
  onSelectTab,
  onNavigate,
}: {
  /** Tab Cài đặt đang mở; null khi đang ở màn khác. */
  activeTab: AdminTab | null;
  onSelectTab: (tab: AdminTab) => void;
  onNavigate?: () => void;
}) {
  const pendingUserCount = usePendingUserCount(true);
  const [open, setOpen] = useState(activeTab !== null);
  const active = activeTab !== null;
  const go = (tab: AdminTab) => {
    onSelectTab(tab);
    onNavigate?.();
  };
  const [larkSettingsOpen, setLarkSettingsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  return (
    <div className="space-y-1">
      <div className="relative flex items-center">
        <motion.button
          type="button"
          whileHover={{ x: 2 }}
          whileTap={{ scale: 0.97 }}
          transition={{ type: "spring", stiffness: 500, damping: 25 }}
          onClick={() => {
            setOpen(true);
            go("quyen");
          }}
          title="Phân quyền cho mọi người"
          className={`relative flex min-w-0 flex-1 items-center justify-between rounded-xl py-2.5 pl-3 pr-9 text-[13px] font-bold transition-colors duration-150 cursor-pointer acc-sidebar-item ${active
            ? "bg-gradient-to-r from-[var(--ui-accent)] to-[var(--ui-accent-2)] text-white font-extrabold shadow-sm shadow-[var(--ui-accent-2)]/20 tet:ring-1 tet:ring-inset tet:ring-amber-300"
            : open ? "text-[var(--ui-accent-text)]" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <GearSixIcon size={17} weight={active || open ? "fill" : "duotone"} className={`shrink-0 ${active ? "text-white" : open ? "text-[var(--ui-accent-text)]" : "text-slate-600"}`} />
            <span className="truncate">Cài đặt</span>
          </span>
          {!open ? <PendingBadge count={pendingUserCount} /> : null}
        </motion.button>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-label={open ? "Thu gọn mục cài đặt" : "Mở các mục cài đặt"}
          className={`absolute right-1 grid h-7 w-7 cursor-pointer place-items-center rounded-lg ${active ? "hover:bg-white/15" : "hover:bg-slate-100"}`}
        >
          <motion.span animate={{ rotate: open ? 0 : -90 }} transition={{ duration: 0.2, ease: "easeOut" }} className="grid">
            <CaretDownIcon size={12} weight="bold" className={active ? "text-white" : open ? "text-[var(--ui-accent-text)]" : "text-slate-400"} />
          </motion.span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="settings-submenu"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
            className="overflow-hidden ml-3 pl-2.5 border-l-2 border-indigo-100 tet:border-amber-300 space-y-0.5 pt-0.5"
          >
            <button
              type="button"
              onClick={() => go("quyen")}
              title="Tài khoản, quyền chức năng, quyền store PPC"
              className={activeTab === "quyen" ? SUB_ITEM_ACTIVE_CLASS : SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <UsersThreeIcon size={15} weight="duotone" className="shrink-0 text-indigo-600" />
                <span className="truncate">Phân quyền</span>
              </span>
              <PendingBadge count={pendingUserCount} />
            </button>
            <button type="button" onClick={() => go("h10")} className={activeTab === "h10" ? SUB_ITEM_ACTIVE_CLASS : SUB_ITEM_CLASS}>
              <span className="flex min-w-0 items-center gap-2">
                <CloudArrowDownIcon size={15} weight="duotone" className="shrink-0 text-amber-600" />
                <span className="truncate">Crawl H10</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => go("he-thong")}
              title="Sức khỏe server, lưu trữ ảnh, CheapKey AI"
              className={activeTab === "he-thong" ? SUB_ITEM_ACTIVE_CLASS : SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <HardDrivesIcon size={15} weight="duotone" className="shrink-0 text-rose-600" />
                <span className="truncate">Hệ thống</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => go("agent")}
              title="Bật tắt agent, đặt hạn mức, xem câu trả lời"
              className={activeTab === "agent" ? SUB_ITEM_ACTIVE_CLASS : SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <RobotIcon size={15} weight="duotone" className="shrink-0 text-violet-600" />
                <span className="truncate">AI Agent</span>
              </span>
            </button>
            <Link
              href="/sheet-image"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onNavigate?.()}
              className={SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <LinkSimpleIcon size={15} weight="duotone" className="shrink-0 text-emerald-600" />
                <span className="truncate">Link ảnh Sheet</span>
              </span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setLarkSettingsOpen(true);
                onNavigate?.();
              }}
              className={SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <BellRingingIcon size={15} weight="duotone" className="shrink-0 text-indigo-600" />
                <span className="truncate">Thông báo Lark</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => go("telegram")}
              title="Bật tắt bot, chọn ai nhận tin nào"
              className={activeTab === "telegram" ? SUB_ITEM_ACTIVE_CLASS : SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <TelegramLogoIcon size={15} weight="duotone" className="shrink-0 text-sky-600" />
                <span className="truncate">Bot Telegram</span>
              </span>
            </button>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => {
                setLoggingOut(true);
                void logoutNceHub();
              }}
              className={`${SUB_ITEM_CLASS} !text-rose-600 hover:!bg-rose-50`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <SignOutIcon size={15} className="shrink-0" />
                <span className="truncate">{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
              </span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <LarkNotificationSettingsModal open={larkSettingsOpen} onClose={() => setLarkSettingsOpen(false)} />
    </div>
  );
}
