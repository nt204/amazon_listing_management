"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwiseIcon,
  BellRingingIcon,
  CaretDownIcon,
  GearSixIcon,
  HeartbeatIcon,
  SignOutIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { logoutNceHub, usePendingUserCount } from "@/components/account-menu";
import { LarkNotificationSettingsModal } from "@/components/lark-notification-settings-modal";
import { ServerHealthModal } from "@/components/server-health-modal";

const SUB_ITEM_CLASS =
  "flex w-full items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-600 transition-all cursor-pointer hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60";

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
 * Nhóm "Cài đặt" của admin trong sidebar: thay cho menu ở góc phải (Quản trị, Sức khỏe server,
 * Thông báo Lark, Làm mới quyền, Đăng xuất). Chỉ render cho admin; user thường vẫn dùng menu góc.
 */
export function SidebarAdminSettings({ onNavigate }: { onNavigate?: () => void }) {
  const pendingUserCount = usePendingUserCount(true);
  const [open, setOpen] = useState(false);
  const [serverHealthOpen, setServerHealthOpen] = useState(false);
  const [larkSettingsOpen, setLarkSettingsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  return (
    <div className="space-y-1">
      <motion.button
        type="button"
        whileHover={{ x: 2 }}
        whileTap={{ scale: 0.97 }}
        transition={{ type: "spring", stiffness: 500, damping: 25 }}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-bold transition-colors duration-150 cursor-pointer acc-sidebar-item ${open ? "text-indigo-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <GearSixIcon size={17} weight={open ? "fill" : "duotone"} className={`shrink-0 ${open ? "text-indigo-600" : "text-slate-600"}`} />
          <span className="truncate">Cài đặt</span>
        </span>
        <span className="flex items-center gap-1.5">
          {!open ? <PendingBadge count={pendingUserCount} /> : null}
          <motion.span animate={{ rotate: open ? 0 : -90 }} transition={{ duration: 0.2, ease: "easeOut" }} className="shrink-0">
            <CaretDownIcon size={12} weight="bold" className={open ? "text-indigo-600" : "text-slate-400"} />
          </motion.span>
        </span>
      </motion.button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="settings-submenu"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.25, 0.1, 0.25, 1] }}
            className="overflow-hidden ml-3 pl-2.5 border-l-2 border-indigo-100 space-y-0.5 pt-0.5"
          >
            <Link href="/admin" onClick={onNavigate} className={SUB_ITEM_CLASS}>
              <span className="flex min-w-0 items-center gap-2">
                <UsersThreeIcon size={15} weight="duotone" className="shrink-0 text-indigo-600" />
                <span className="truncate">Quản trị NCE HUB</span>
              </span>
              <PendingBadge count={pendingUserCount} />
            </Link>
            <button
              type="button"
              onClick={() => {
                setServerHealthOpen(true);
                onNavigate?.();
              }}
              className={SUB_ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2">
                <HeartbeatIcon size={15} weight="duotone" className="shrink-0 text-rose-600" />
                <span className="truncate">Sức khỏe server</span>
              </span>
            </button>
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
            <button type="button" onClick={() => window.location.reload()} className={SUB_ITEM_CLASS}>
              <span className="flex min-w-0 items-center gap-2">
                <ArrowClockwiseIcon size={15} className="shrink-0 text-slate-500" />
                <span className="truncate">Làm mới quyền</span>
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

      <ServerHealthModal open={serverHealthOpen} onClose={() => setServerHealthOpen(false)} />
      <LarkNotificationSettingsModal open={larkSettingsOpen} onClose={() => setLarkSettingsOpen(false)} />
    </div>
  );
}
