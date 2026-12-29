"use client";

import Link from "next/link";
import {
  ArrowClockwiseIcon,
  BellRingingIcon,
  GearSixIcon,
  HeartbeatIcon,
  LinkSimpleIcon,
  ShieldCheckIcon,
  SignOutIcon,
  UserCircleIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { RequestActor } from "@/lib/auth";
import { LarkNotificationSettingsModal } from "@/components/lark-notification-settings-modal";
import { ServerHealthModal } from "@/components/server-health-modal";

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "U";
}

/** Đăng xuất: xoá phiên NCE Hub rồi đăng xuất Cloudflare Access. */
export async function logoutNceHub() {
  try {
    await fetch("/api/auth/session", { method: "DELETE" });
  } catch {
    // ignore
  }
  window.location.href = "/cdn-cgi/access/logout";
}

/** Số tài khoản chờ duyệt (chỉ admin gọi API); tải lại mỗi 60s và khi quay lại cửa sổ. */
export function usePendingUserCount(enabled: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let lastLoadedAt = 0;
    const loadPendingUsers = async () => {
      lastLoadedAt = Date.now();
      try {
        const response = await fetch("/api/admin/users", { cache: "no-store" });
        const body = await response.json() as {
          users?: Array<{ status?: string }>;
        };
        if (!response.ok || cancelled) return;
        setCount(
          (body.users || []).filter((user) => user.status === "pending").length,
        );
      } catch {
        // Giữ trạng thái gần nhất nếu kết nối tạm thời bị gián đoạn.
      }
    };

    const initialTimer = window.setTimeout(() => void loadPendingUsers(), 0);
    const refreshTimer = window.setInterval(() => {
      if (!document.hidden) void loadPendingUsers();
    }, 60_000);
    // Quay lại cửa sổ chỉ tải lại khi lần trước đã quá 30s (chuyển qua lại liên tục không gọi API mỗi lần)
    const refreshOnFocus = () => {
      if (Date.now() - lastLoadedAt > 30_000) void loadPendingUsers();
    };
    window.addEventListener("focus", refreshOnFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", refreshOnFocus);
    };
  }, [enabled]);
  return count;
}

export function AccountMenu({
  actor,
  pendingUserCount,
  adminItemsInSidebar = false,
}: {
  actor: RequestActor;
  pendingUserCount?: number;
  /** Màn có sidebar: admin dùng nhóm "Cài đặt" ở sidebar (SidebarAdminSettings), góc chỉ hiện tên. User thường không đổi. */
  adminItemsInSidebar?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [larkSettingsOpen, setLarkSettingsOpen] = useState(false);
  const [serverHealthOpen, setServerHealthOpen] = useState(false);

  const loadedPendingUserCount = usePendingUserCount(
    actor.role === "admin" && pendingUserCount === undefined && !adminItemsInSidebar,
  );

  const effectivePendingUserCount = pendingUserCount ?? loadedPendingUserCount;
  const showAdminItems = actor.role === "admin" && !adminItemsInSidebar;
  // Admin ở màn có sidebar: mọi mục cài đặt nằm trong nhóm "Cài đặt" của sidebar → góc chỉ hiện tên.
  const settingsInSidebar = actor.role === "admin" && adminItemsInSidebar;
  const hasPendingUsers = showAdminItems && effectivePendingUserCount > 0;

  const [loggingOut, setLoggingOut] = useState(false);

  const handleReload = () => {
    window.location.reload();
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    await logoutNceHub();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          if (!settingsInSidebar) setIsOpen((prev) => !prev);
        }}
        title={settingsInSidebar ? `${actor.displayName} · cài đặt ở mục Cài đặt trên sidebar` : undefined}
        className="relative flex cursor-pointer list-none items-center gap-2 rounded-xl border border-slate-200/80 bg-white py-1 pl-1 pr-2.5 text-left shadow-2xs hover:border-indigo-200 hover:bg-slate-50 transition outline-none focus:ring-2 focus:ring-indigo-100"
        aria-label={hasPendingUsers
          ? `Mở menu tài khoản, có ${effectivePendingUserCount} người dùng chờ duyệt`
          : "Mở menu tài khoản"}
        aria-expanded={settingsInSidebar ? undefined : isOpen}
      >
        {hasPendingUsers ? (
          <span
            className="absolute -left-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-red-600 shadow-sm"
            title={`${effectivePendingUserCount} người dùng chờ duyệt`}
            aria-hidden="true"
          />
        ) : null}
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-700 text-[10px] font-black text-white shadow-xs">
          {initials(actor.displayName)}
        </span>
        <span className="hidden max-w-28 truncate text-[11px] font-extrabold text-slate-800 md:block">{actor.displayName}</span>
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 top-[calc(100%+8px)] z-[100] w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="border-b border-slate-100 px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <UserCircleIcon className="text-indigo-600" size={24} weight="duotone" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-black text-slate-900">{actor.displayName}</p>
                  <p className="truncate text-[10px] text-slate-500">{actor.email || actor.userId}</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span className="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.2 text-[9px] font-extrabold uppercase tracking-wide text-indigo-700">
                      {actor.role}
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 border border-sky-100 px-1.5 py-0.2 text-[8px] font-bold text-sky-700">
                      <ShieldCheckIcon size={10} weight="fill" /> Cloudflare
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <div className="pt-1.5 space-y-0.5">
              {showAdminItems ? (
                <Link
                  href="/admin"
                  onClick={() => setIsOpen(false)}
                  className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 transition"
                >
                  <GearSixIcon size={16} className="text-indigo-600" /> Quản trị NCE HUB
                </Link>
              ) : null}

              {showAdminItems ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    setServerHealthOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 transition cursor-pointer"
                >
                  <HeartbeatIcon size={16} className="text-indigo-600" /> Sức khỏe server
                </button>
              ) : null}

              <Link
                href="/sheet-image"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setIsOpen(false)}
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-emerald-50 hover:text-emerald-900 transition"
              >
                <LinkSimpleIcon size={16} className="text-emerald-600" /> Link ảnh Sheet
              </Link>

              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setLarkSettingsOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 transition cursor-pointer"
              >
                <BellRingingIcon size={16} className="text-indigo-600" /> Thông báo Lark
              </button>

              <button
                type="button"
                onClick={handleReload}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-indigo-50 hover:text-indigo-900 transition cursor-pointer"
              >
                <ArrowClockwiseIcon size={16} className="text-slate-500" /> Làm mới quyền
              </button>

              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 transition disabled:opacity-60 cursor-pointer"
              >
                <SignOutIcon size={16} /> {loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}
              </button>
            </div>
          </div>
        </>
      )}
      <LarkNotificationSettingsModal open={larkSettingsOpen} onClose={() => setLarkSettingsOpen(false)} />
      {showAdminItems ? (
        <ServerHealthModal open={serverHealthOpen} onClose={() => setServerHealthOpen(false)} />
      ) : null}
    </div>
  );
}
