"use client";

import {
  CheckCircleIcon,
  DatabaseIcon,
  EyeIcon,
  FilePdfIcon,
  HardDrivesIcon,
  PencilSimpleIcon,
  PlusIcon,
  ProhibitIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TrashIcon,
  UserCheckIcon,
  UserMinusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
  XCircleIcon,
  XIcon,
  GearIcon,
  BellRingingIcon,
  CaretDownIcon,
  ChatCircleDotsIcon,
  FloppyDiskIcon,
  ArrowCounterClockwiseIcon,
} from "@phosphor-icons/react";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { storeShortName, useStoreAccess } from "@/components/admin/use-store-access";
import { AdminHelium10SyncPanel } from "@/components/admin/admin-helium10-sync-panel";
import { AiUsagePanel } from "@/components/admin/ai-usage-panel";
import { AgentAdminPanel } from "@/components/admin/agent-admin-panel";
import { TelegramBotsPanel } from "@/components/admin/telegram-bots-panel";
import { SystemSchedulesDialog } from "@/components/admin/system-schedules-dialog";
import { ServerHealthPanel } from "@/components/server-health-modal";
import { ADMIN_TABS, type AdminTab } from "@/lib/admin/admin-tabs";
import { Helium10SettingsModal } from "@/components/helium10-settings-modal";
import type { SystemSchedules } from "@/lib/admin/system-schedules";
import type { RequestActor, TeamRole } from "@/lib/auth";
import type { AppRoleRecord, AppUserStatus, AppUserSummary, ImageStorageStats, SystemGuideSummary } from "@/lib/db";

type UserAction = "approve" | "reject" | "disable" | "restore";

const statusLabels: Record<AppUserStatus, string> = {
  pending: "Chờ duyệt",
  approved: "Đã duyệt",
  rejected: "Từ chối",
  disabled: "Đã khóa",
};

const statusStyles: Record<AppUserStatus, string> = {
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
  rejected: "border-red-200 bg-red-50 text-red-700",
  disabled: "border-slate-300 bg-slate-100 text-slate-700",
};

const availableFeatures = [
  { id: "listing", label: "Listing Desk", desc: "Tạo và duyệt Listing Amazon" },
  { id: "mockups", label: "Mockup Design", desc: "Tạo ảnh Mockup AI Gemini/ChatGPT" },
  { id: "sellersprite", label: "Đào Keyword", desc: "Đào từ khóa và phân tích đối thủ" },
  { id: "niche", label: "Nghiên cứu ngách", desc: "Phân tích ngách, sản phẩm bán chạy, xu hướng" },
  { id: "ppc", label: "PPC Analytics", desc: "Chiến dịch PPC, Phôi, Rules" },
  { id: "accounting", label: "Accounting", desc: "Store, Inventory và quản lý tài chính" },
  { id: "shopify", label: "Shopify", desc: "Kế toán Shopify: doanh thu, phí, base cost, ads" },
];

const defaultFeatureIds = availableFeatures.map((feature) => feature.id);

/** Màu chip chức năng — khớp màu icon của mục đó trên sidebar. */
const featureChipStyles: Record<string, string> = {
  listing: "border-indigo-200 bg-indigo-50 text-indigo-700",
  mockups: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700",
  sellersprite: "border-orange-200 bg-orange-50 text-orange-700",
  niche: "border-amber-200 bg-amber-50 text-amber-800",
  ppc: "border-emerald-200 bg-emerald-50 text-emerald-700",
  accounting: "border-sky-200 bg-sky-50 text-sky-700",
  shopify: "border-lime-200 bg-lime-50 text-lime-800",
};

const roleSelectStyles: Record<string, string> = {
  admin: "border-violet-200 bg-violet-50 text-violet-700",
  rnd: "border-sky-200 bg-sky-50 text-sky-700",
  marketing: "border-orange-200 bg-orange-50 text-orange-700",
  accountant: "border-emerald-200 bg-emerald-50 text-emerald-700",
  editor: "border-blue-200 bg-blue-50 text-blue-700",
  reviewer: "border-amber-200 bg-amber-50 text-amber-800",
};

// Thứ tự gom nhóm trong bảng tài khoản. Vai trò tự tạo đứng sau các nhóm này, Editor (tùy chỉnh) cuối cùng.
const roleGroupOrder = ["admin", "accountant", "marketing", "rnd", "designer"];

function compareUsersByRole(a: AppUserSummary, b: AppUserSummary) {
  const rank = (role: string) => {
    if (role === "editor") return roleGroupOrder.length + 1;
    const index = roleGroupOrder.indexOf(role);
    return index === -1 ? roleGroupOrder.length : index;
  };
  return (
    Number(b.status === "pending") - Number(a.status === "pending") ||
    rank(a.role) - rank(b.role) ||
    a.role.localeCompare(b.role) ||
    (a.displayName || a.username).localeCompare(b.displayName || b.username, "vi")
  );
}

const avatarPalette = [
  "bg-indigo-100 text-indigo-700",
  "bg-rose-100 text-rose-700",
  "bg-amber-100 text-amber-800",
  "bg-emerald-100 text-emerald-700",
  "bg-sky-100 text-sky-700",
  "bg-fuchsia-100 text-fuchsia-700",
  "bg-teal-100 text-teal-700",
  "bg-orange-100 text-orange-700",
];

function avatarStyle(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return avatarPalette[hash % avatarPalette.length];
}

function avatarInitials(name: string) {
  const parts = name.replace(/@.*/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || "?").slice(0, 2)).toUpperCase();
}

function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1_024 && unit < units.length - 1) {
    value /= 1_024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatDate(value: string | null) {
  if (!value) return "Chưa có";
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function AdminConsole({
  actor,
  schedules,
  tab = "quyen",
}: {
  actor: RequestActor;
  schedules?: SystemSchedules;
  tab?: AdminTab;
}) {
  const currentTab = ADMIN_TABS.find((item) => item.id === tab);
  const [users, setUsers] = useState<AppUserSummary[]>([]);
  const [roles, setRoles] = useState<AppRoleRecord[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>("rnd");
  const [roleDraft, setRoleDraft] = useState<{
    id: string;
    label: string;
    description: string;
    allowedFeatures: string[];
    permissions: string[];
    isNew?: boolean;
  } | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const [storage, setStorage] = useState<{ driver: string; stats: ImageStorageStats } | null>(null);
  const [guides, setGuides] = useState<SystemGuideSummary[]>([]);
  const [showUploadGuideModal, setShowUploadGuideModal] = useState(false);
  const [guideTitle, setGuideTitle] = useState("");
  const [guideDesc, setGuideDesc] = useState("");
  const [guideFile, setGuideFile] = useState<File | null>(null);
  const [uploadingGuide, setUploadingGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [actionKey, setActionKey] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Modal Helium 10
  const [showH10Modal, setShowH10Modal] = useState(false);

  // Modal Thêm Email
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<TeamRole>("rnd");
  const [newFeatures, setNewFeatures] = useState<string[]>(["listing", "mockups", "sellersprite", "niche"]);
  const [addingUser, setAddingUser] = useState(false);

  // Modal Phân Quyền Features
  const [editingFeaturesUser, setEditingFeaturesUser] = useState<AppUserSummary | null>(null);
  const [editFeatures, setEditFeatures] = useState<string[]>([]);
  const [savingFeatures, setSavingFeatures] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [usersResponse, rolesResponse, storageResponse, guidesResponse] = await Promise.all([
        fetch("/api/admin/users", { cache: "no-store" }),
        fetch("/api/admin/roles", { cache: "no-store" }),
        fetch("/api/admin/storage", { cache: "no-store" }),
        fetch("/api/guides", { cache: "no-store" }),
      ]);
      const usersBody = await usersResponse.json() as { users?: AppUserSummary[]; error?: string };
      const rolesBody = await rolesResponse.json() as { roles?: AppRoleRecord[]; error?: string };
      const storageBody = await storageResponse.json() as { driver?: string; stats?: ImageStorageStats; error?: string };
      const guidesBody = await guidesResponse.json() as { guides?: SystemGuideSummary[]; error?: string };
      if (!usersResponse.ok) throw new Error(usersBody.error || "Không thể tải tài khoản.");
      if (!storageResponse.ok) throw new Error(storageBody.error || "Không thể tải lưu trữ.");
      setUsers(usersBody.users || []);
      if (rolesResponse.ok && rolesBody.roles) {
        setRoles(rolesBody.roles);
      }
      setStorage({ driver: storageBody.driver || "unknown", stats: storageBody.stats! });
      if (guidesResponse.ok && guidesBody.guides) {
        setGuides(guidesBody.guides);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Không thể tải dữ liệu quản trị.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!roles.length) return;
    const picked = roles.find((r) => r.id === selectedRoleId) ?? roles[0];
    if (picked && !roleDraft?.isNew) {
      setSelectedRoleId(picked.id);
      setRoleDraft({
        id: picked.id,
        label: picked.label,
        description: picked.description,
        allowedFeatures: [...picked.allowedFeatures],
        permissions: [...picked.permissions],
      });
    }
  }, [roles, selectedRoleId, roleDraft?.isNew]);

  const selectRoleForEdit = (role: AppRoleRecord) => {
    setSelectedRoleId(role.id);
    setRoleDraft({
      id: role.id,
      label: role.label,
      description: role.description,
      allowedFeatures: [...role.allowedFeatures],
      permissions: [...role.permissions],
    });
  };

  const handleSaveRole = async () => {
    if (!roleDraft) return;
    setSavingRole(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/roles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: roleDraft.id,
          label: roleDraft.label,
          description: roleDraft.description,
          allowedFeatures: roleDraft.allowedFeatures,
          permissions: roleDraft.permissions,
        }),
      });
      const data = await res.json() as { role?: AppRoleRecord; error?: string };
      if (!res.ok || !data.role) throw new Error(data.error || "Không thể lưu vai trò.");
      setNotice(`Đã lưu cấu hình vai trò "${data.role.label}". Mọi nhân sự thuộc vai trò này đã được cập nhật quyền.`);
      setSelectedRoleId(data.role.id);
      setRoleDraft({
        id: data.role.id,
        label: data.role.label,
        description: data.role.description,
        allowedFeatures: [...data.role.allowedFeatures],
        permissions: [...data.role.permissions],
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi lưu vai trò.");
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (roleId: string) => {
    if (!window.confirm(`Xóa vai trò "${roleId}"?`)) return;
    setSavingRole(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/roles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: roleId }),
      });
      const data = await res.json() as { error?: string };
      if (!res.ok) throw new Error(data.error || "Không thể xóa vai trò.");
      setNotice(`Đã xóa vai trò "${roleId}".`);
      setSelectedRoleId("rnd");
      setRoleDraft(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi xóa vai trò.");
    } finally {
      setSavingRole(false);
    }
  };

  const handleUploadGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guideTitle.trim() || !guideFile) return;
    setUploadingGuide(true);
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.append("title", guideTitle.trim());
      formData.append("description", guideDesc.trim());
      formData.append("file", guideFile);

      const res = await fetch("/api/guides", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể tải lên tài liệu hướng dẫn.");
      if (data.guide) {
        setGuides((prev) => [data.guide, ...prev.filter((g) => g.id !== data.guide.id)]);
      }
      setNotice(`Đã tải lên tài liệu "${guideTitle.trim()}" thành công!`);
      setGuideTitle("");
      setGuideDesc("");
      setGuideFile(null);
      setShowUploadGuideModal(false);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Lỗi tải lên tài liệu.");
    } finally {
      setUploadingGuide(false);
    }
  };

  const handleDeleteGuide = async (guide: SystemGuideSummary) => {
    if (!window.confirm(`Xác nhận xóa tài liệu hướng dẫn "${guide.title}"?`)) return;
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/guides/${guide.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể xóa tài liệu.");
      setGuides((prev) => prev.filter((g) => g.id !== guide.id));
      setNotice(`Đã xóa tài liệu "${guide.title}".`);
    } catch (delError) {
      setError(delError instanceof Error ? delError.message : "Lỗi xóa tài liệu.");
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Quyền theo store PPC (Hỏi đáp Lark / Action PPC) — gộp vào bảng tài khoản: cột Store + dòng mở rộng.
  const storeAccess = useStoreAccess();
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  const pendingCount = useMemo(
    () => users.filter((user) => user.status === "pending").length,
    [users],
  );

  // Chờ duyệt lên đầu, còn lại gom theo vai trò rồi theo tên.
  const sortedUsers = useMemo(() => [...users].sort(compareUsersByRole), [users]);

  const updateUser = async (user: AppUserSummary, action: UserAction) => {
    const labels: Record<UserAction, string> = {
      approve: "duyệt",
      reject: "từ chối",
      disable: "khóa",
      restore: "mở lại",
    };
    if (!window.confirm(`Xác nhận ${labels[action]} tài khoản ${user.username}?`)) return;
    setActionKey(`${user.userId}:${action}`);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId, action }),
      });
      const body = await response.json() as { user?: AppUserSummary; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error || "Không thể cập nhật tài khoản.");
      setUsers((current) => current.map((item) => (item.userId === body.user!.userId ? body.user! : item)));
      setNotice(`Đã ${labels[action]} tài khoản ${user.username}.`);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Không thể cập nhật tài khoản.");
    } finally {
      setActionKey("");
    }
  };

  const handleRoleChange = async (user: AppUserSummary, role: TeamRole) => {
    if (user.role === role) return;
    setActionKey(`${user.userId}:role`);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId, role }),
      });
      const body = await response.json() as { user?: AppUserSummary; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error || "Không thể đổi vai trò.");
      setUsers((current) => current.map((item) => (item.userId === body.user!.userId ? body.user! : item)));
      setNotice(`Đã chuyển vai trò tài khoản ${user.username} thành ${role.toUpperCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi đổi vai trò.");
    } finally {
      setActionKey("");
    }
  };

  const handleDeleteUser = async (user: AppUserSummary) => {
    if (!window.confirm(`Xác nhận XÓA HẲN tài khoản email ${user.username} khỏi hệ thống?`)) return;
    setActionKey(`${user.userId}:delete`);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId }),
      });
      const body = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !body.success) throw new Error(body.error || "Không thể xóa tài khoản.");
      setUsers((current) => current.filter((item) => item.userId !== user.userId));
      setNotice(`Đã xóa tài khoản ${user.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi khi xóa tài khoản.");
    } finally {
      setActionKey("");
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setAddingUser(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail.trim().toLowerCase(),
          displayName: newName.trim(),
          role: newRole,
          ...(newRole === "editor" ? { allowedFeatures: newFeatures, customFeatures: true } : { customFeatures: false }),
        }),
      });
      const data = await res.json() as { user?: AppUserSummary; error?: string };
      if (!res.ok || !data.user) throw new Error(data.error || "Không thể thêm tài khoản.");
      setUsers((prev) => [data.user!, ...prev.filter((u) => u.userId !== data.user!.userId)]);
      setNotice(`Đã cấp quyền trước cho email ${data.user.username}!`);
      setShowAddUserModal(false);
      setNewEmail("");
      setNewName("");
      setNewRole("rnd");
      const rndRole = roles.find((r) => r.id === "rnd");
      setNewFeatures(rndRole ? [...rndRole.allowedFeatures] : ["listing", "mockups", "sellersprite", "niche"]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi thêm tài khoản.");
    } finally {
      setAddingUser(false);
    }
  };

  const openEditFeatures = (user: AppUserSummary) => {
    setEditingFeaturesUser(user);
    setEditFeatures(user.allowedFeatures ?? [...defaultFeatureIds]);
  };

  const handleSaveFeatures = async (useRoleDefault = false) => {
    if (!editingFeaturesUser) return;
    setSavingFeatures(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useRoleDefault
            ? { userId: editingFeaturesUser.userId, role: editingFeaturesUser.role, customFeatures: false }
            : { userId: editingFeaturesUser.userId, allowedFeatures: editFeatures, customFeatures: true },
        ),
      });
      const data = await res.json() as { user?: AppUserSummary; error?: string };
      if (!res.ok || !data.user) throw new Error(data.error || "Không thể lưu quyền chức năng.");
      setUsers((prev) => prev.map((u) => (u.userId === data.user!.userId ? data.user! : u)));
      setNotice(
        useRoleDefault
          ? `Đã đưa ${data.user.username} về dùng quyền mặc định theo vai trò.`
          : `Đã cập nhật quyền chức năng riêng cho ${data.user.username}.`,
      );
      setEditingFeaturesUser(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lỗi lưu quyền chức năng.");
    } finally {
      setSavingFeatures(false);
    }
  };

  const cleanupDatabaseImages = async () => {
    if (!storage || storage.driver !== "r2") return;
    const eligible = storage.stats.listingR2BackedDatabaseBytes + storage.stats.trelloR2BackedDatabaseBytes;
    if (eligible <= 0) return;
    if (!window.confirm(
      `Xóa ${formatBytes(eligible)} bản sao ảnh khỏi PostgreSQL? Ảnh trên R2 và metadata vẫn được giữ nguyên.`,
    )) return;
    setActionKey("storage:cleanup");
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "clear-r2-backed-db-image-bytes",
          confirmation: "XOA ANH DB",
        }),
      });
      const body = await response.json() as { stats?: ImageStorageStats; freedBytes?: number; error?: string };
      if (!response.ok || !body.stats) throw new Error(body.error || "Không thể dọn ảnh trong DB.");
      setStorage((current) => (current ? { ...current, stats: body.stats! } : current));
      setNotice(`Đã giải phóng ${formatBytes(body.freedBytes || 0)} trong PostgreSQL. Ảnh trên R2 vẫn còn nguyên.`);
    } catch (cleanupError) {
      setError(cleanupError instanceof Error ? cleanupError.message : "Không thể dọn ảnh trong DB.");
    } finally {
      setActionKey("");
    }
  };

  const eligibleBytes = storage
    ? storage.stats.listingR2BackedDatabaseBytes + storage.stats.trelloR2BackedDatabaseBytes
    : 0;

  return (
    <main className="min-h-full bg-slate-100 text-slate-800">
      <div className="mx-auto w-full max-w-[1600px] px-4 pt-5 sm:px-6 sm:pt-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{currentTab?.label}</h1>
            {currentTab?.desc ? <p className="mt-1 text-[15px] text-slate-500">{currentTab.desc}</p> : null}
          </div>
          {schedules ? <SystemSchedulesDialog schedules={schedules} /> : null}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1600px] space-y-6 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800" role="alert">
            <WarningCircleIcon className="mt-0.5 shrink-0" size={17} weight="fill" />
            <p className="text-sm font-semibold leading-5">{error}</p>
          </div>
        ) : null}
        {notice ? (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800" role="status">
            <CheckCircleIcon className="mt-0.5 shrink-0" size={17} weight="fill" />
            <p className="text-sm font-semibold leading-5">{notice}</p>
          </div>
        ) : null}

        {tab === "quyen" ? (
        <>
        {/* BẢNG TÀI KHOẢN, PHÂN QUYỀN CHỨC NĂNG & QUYỀN STORE (overflow-clip để thanh lưu sticky vẫn dính đáy) */}
        {/* CẤU HÌNH VAI TRÒ */}
        <section className="overflow-clip rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
                <ShieldCheckIcon size={20} weight="fill" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">Vai trò & quyền mặc định</h2>
                <p className="mt-0.5 text-[13px] font-medium text-slate-500">
                  Thiết lập 1 lần cho từng vai trò — mọi nhân sự mang vai trò đó tự động kế thừa quyền (không cần cài lẻ từng người)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedRoleId("__new__");
                setRoleDraft({
                  id: "",
                  label: "",
                  description: "",
                  allowedFeatures: ["listing"],
                  permissions: ["read", "write", "approve", "export", "manage_brands", "manage_templates"],
                  isNew: true,
                });
              }}
              className="flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[13px] font-bold text-sky-700 hover:bg-sky-100 cursor-pointer"
            >
              <PlusIcon size={14} weight="bold" /> Thêm vai trò
            </button>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap gap-2">
              {roles.map((r) => {
                const active = roleDraft && !roleDraft.isNew && roleDraft.id === r.id;
                const memberCount = users.filter((u) => u.role === r.id && !u.customFeatures).length;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => selectRoleForEdit(r)}
                    className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold transition cursor-pointer ${
                      active
                        ? "border-indigo-500 bg-indigo-50 text-indigo-800 shadow-2xs"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>{r.label}</span>
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-bold text-slate-600">
                      {memberCount}
                    </span>
                  </button>
                );
              })}
            </div>

            {roleDraft && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700">Mã vai trò</label>
                    <input
                      type="text"
                      disabled={!roleDraft.isNew}
                      value={roleDraft.id}
                      onChange={(e) => setRoleDraft((prev) => prev ? { ...prev, id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") } : prev)}
                      placeholder="vd: designer"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm font-bold text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700">Tên hiển thị</label>
                    <input
                      type="text"
                      value={roleDraft.label}
                      onChange={(e) => setRoleDraft((prev) => prev ? { ...prev, label: e.target.value } : prev)}
                      placeholder="Ví dụ: Designer"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-bold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700">Mô tả ngắn</label>
                    <input
                      type="text"
                      value={roleDraft.description}
                      onChange={(e) => setRoleDraft((prev) => prev ? { ...prev, description: e.target.value } : prev)}
                      placeholder="Phụ trách..."
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-600">
                    Màn hình / Tính năng được vào (đầy đủ quyền thao tác trong các màn đã chọn)
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {availableFeatures.map((feat) => {
                      const checked = roleDraft.id === "admin" || roleDraft.allowedFeatures.includes(feat.id);
                      return (
                        <label key={feat.id} className="flex items-start gap-2 rounded-lg p-1.5 hover:bg-slate-50 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={roleDraft.id === "admin"}
                            checked={checked}
                            onChange={(e) => {
                              setRoleDraft((prev) => {
                                if (!prev) return prev;
                                const next = e.target.checked
                                  ? Array.from(new Set([...prev.allowedFeatures, feat.id]))
                                  : prev.allowedFeatures.filter((id) => id !== feat.id);
                                return { ...prev, allowedFeatures: next };
                              });
                            }}
                            className="mt-0.5 rounded border-slate-300 text-indigo-600"
                          />
                          <div>
                            <span className="block text-sm font-bold text-slate-800">{feat.label}</span>
                            <span className="block text-xs text-slate-500">{feat.desc}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    {!roleDraft.isNew && !roles.find((r) => r.id === roleDraft.id)?.isSystem && (
                      <button
                        type="button"
                        disabled={savingRole}
                        onClick={() => void handleDeleteRole(roleDraft.id)}
                        className="flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                      >
                        <TrashIcon size={14} /> Xóa vai trò
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={savingRole || !roleDraft.id.trim() || !roleDraft.label.trim()}
                    onClick={() => void handleSaveRole()}
                    className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    <FloppyDiskIcon size={15} weight="bold" />
                    {savingRole ? "Đang lưu..." : roleDraft.isNew ? "Tạo vai trò mới" : `Lưu vai trò ${roleDraft.label}`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="overflow-clip rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm">
                <UsersThreeIcon size={20} weight="fill" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">Tài khoản & phân quyền</h2>
                <p className="mt-0.5 text-[13px] font-medium text-slate-500">
                  {users.length} tài khoản • {pendingCount} chờ duyệt • {storeAccess.stores.length} store PPC — bấm cột Store để chỉnh từng store
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddUserModal(true)}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-bold text-white hover:bg-indigo-700 shadow-2xs transition cursor-pointer"
              >
                <PlusIcon size={14} weight="bold" /> Thêm Email
              </button>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                {loading ? "Đang tải..." : "Làm mới"}
              </button>
            </div>
          </div>

          {loading && users.length === 0 ? (
            <div className="grid gap-3 p-4 sm:p-5">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-20 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : users.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <UsersThreeIcon className="mx-auto text-slate-300" size={34} />
              <p className="mt-3 text-sm font-bold text-slate-700">Chưa có tài khoản nào.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left text-[15px]">
                <thead>
                  <tr className="border-b border-indigo-100 bg-indigo-50/50 text-sm font-bold uppercase tracking-wide text-indigo-900/60">
                    <th className="px-4 py-3 sm:px-5">Tài khoản</th>
                    <th className="px-3 py-3">Vai trò</th>
                    <th className="px-3 py-3">Chức năng</th>
                    <th className="px-3 py-3 whitespace-nowrap">Store PPC</th>
                    <th className="px-3 py-3 whitespace-nowrap">Đăng nhập gần nhất</th>
                    <th className="px-4 py-2.5 text-right sm:px-5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedUsers.map((user) => {
                    const isSelf = user.userId === actor.userId;
                    const expanded = expandedUserId === user.userId;
                    const access = storeAccess.summaryFor(user.userId);
                    return (
                      <Fragment key={user.userId}>
                      <tr className={`align-middle transition hover:bg-indigo-50/40 ${expanded ? "bg-indigo-50/50" : ""} ${user.status === "pending" ? "bg-amber-50/60" : user.status === "disabled" || user.status === "rejected" ? "bg-slate-50 opacity-75" : ""}`}>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="flex min-w-0 items-center gap-3">
                          <span
                            aria-hidden
                            className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-black ${avatarStyle(user.username)}`}
                          >
                            {avatarInitials(user.displayName || user.username)}
                          </span>
                          <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-bold text-slate-900">{user.displayName || user.username}</span>
                            {user.status !== "approved" ? (
                              <span className={`shrink-0 rounded border px-1.5 py-px text-[13px] font-bold ${statusStyles[user.status]}`}>
                                {statusLabels[user.status]}
                              </span>
                            ) : null}
                            {isSelf ? (
                              <span className="shrink-0 rounded border border-blue-200 bg-blue-50 px-1.5 py-px text-[13px] font-bold text-blue-700">Bạn</span>
                            ) : null}
                          </div>
                          <div className="truncate text-sm text-slate-500" title={`Tạo lúc ${formatDate(user.createdAt)}`}>
                            {user.username}
                          </div>
                          </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {isSelf ? (
                            <span className={`inline-block rounded-md border px-2.5 py-1.5 text-sm font-bold uppercase tracking-wide ${roleSelectStyles[user.role] ?? roleSelectStyles.rnd}`}>{user.role}</span>
                          ) : (
                            <select
                              value={user.role}
                              onChange={(e) => void handleRoleChange(user, e.target.value as TeamRole)}
                              disabled={Boolean(actionKey)}
                              aria-label={`Vai trò của ${user.username}`}
                              className={`rounded-md border px-2.5 py-1.5 text-sm font-bold hover:brightness-95 focus:outline-hidden cursor-pointer ${roleSelectStyles[user.role] ?? roleSelectStyles.rnd}`}
                            >
                              {roles.map((r) => (
                                <option key={r.id} value={r.id}>{r.label}</option>
                              ))}
                              <option value="editor">Editor (Tùy chỉnh)</option>
                              {!roles.some((r) => r.id === user.role) && user.role !== "editor" && (
                                <option value={user.role}>{user.role}</option>
                              )}
                            </select>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            {(user.allowedFeatures || defaultFeatureIds).map((feat) => {
                              const item = availableFeatures.find((f) => f.id === feat);
                              return (
                                <span
                                  key={feat}
                                  className={`rounded-md border px-2 py-0.5 text-[13px] font-semibold ${featureChipStyles[feat] ?? "border-slate-200 bg-slate-50 text-slate-600"}`}
                                >
                                  {item ? item.label : feat}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedUserId(expanded ? null : user.userId)}
                            aria-expanded={expanded}
                            disabled={storeAccess.loading || access.total === 0}
                            title="Bật/tắt Hỏi đáp Lark và Action PPC theo từng store"
                            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition cursor-pointer disabled:cursor-default disabled:opacity-60 ${expanded ? "border-indigo-300 bg-white shadow-2xs" : "border-transparent hover:border-indigo-200 hover:bg-white"}`}
                          >
                            <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[13px] font-bold ${access.lark ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-400"}`}>
                              <ChatCircleDotsIcon size={14} weight="fill" /> {access.lark}/{access.total}
                            </span>
                            <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[13px] font-bold ${access.action ? "bg-amber-500 text-white" : "bg-slate-100 text-slate-400"}`}>
                              <BellRingingIcon size={14} weight="fill" /> {access.action}/{access.total}
                            </span>
                            <CaretDownIcon size={14} weight="bold" className={`text-slate-400 transition-transform ${expanded ? "rotate-180 text-indigo-600" : ""}`} />
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-sm text-slate-500">{formatDate(user.lastLoginAt)}</td>
                        <td className="px-4 py-3 sm:px-5">
                          <div className="flex items-center justify-end gap-1.5">
                            {user.role === "editor" && (
                              <button
                                type="button"
                                onClick={() => openEditFeatures(user)}
                                className="flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/60 px-2.5 py-1.5 text-sm font-bold text-indigo-700 hover:bg-indigo-100/70 transition cursor-pointer"
                                title="Sửa quyền chức năng riêng cho Editor"
                              >
                                <PencilSimpleIcon size={14} /> Quyền
                              </button>
                            )}
                            {user.status === "pending" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={Boolean(actionKey)}
                                  onClick={() => void updateUser(user, "approve")}
                                  className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                                >
                                  <UserCheckIcon size={15} /> Duyệt
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(actionKey)}
                                  onClick={() => void updateUser(user, "reject")}
                                  className="flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-60 cursor-pointer"
                                >
                                  <XCircleIcon size={15} /> Từ chối
                                </button>
                              </>
                            ) : user.status === "approved" && !isSelf ? (
                              <button
                                type="button"
                                disabled={Boolean(actionKey)}
                                onClick={() => void updateUser(user, "disable")}
                                className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
                                title="Khoá tài khoản"
                              >
                                <UserMinusIcon size={15} /> Khóa
                              </button>
                            ) : (user.status === "disabled" || user.status === "rejected") && !isSelf ? (
                              <button
                                type="button"
                                disabled={Boolean(actionKey)}
                                onClick={() => void updateUser(user, "restore")}
                                className="flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1.5 text-sm font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-60 cursor-pointer"
                              >
                                <ShieldCheckIcon size={15} /> Mở lại
                              </button>
                            ) : null}
                            {!isSelf ? (
                              <button
                                type="button"
                                disabled={Boolean(actionKey)}
                                onClick={() => void handleDeleteUser(user)}
                                className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:border-red-300 hover:bg-red-50 hover:text-red-600 transition disabled:opacity-60 cursor-pointer"
                                title="Xóa tài khoản khỏi hệ thống"
                                aria-label={`Xóa ${user.username}`}
                              >
                                <TrashIcon size={16} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="bg-indigo-50/40">
                          <td colSpan={6} className="px-4 pb-4 pt-1 sm:px-5">
                            <div className="rounded-xl border border-indigo-100 bg-white p-3 shadow-2xs sm:p-4">
                              <div className="mb-3 flex flex-wrap items-center gap-2">
                                <span className="mr-auto text-sm font-bold text-slate-700">
                                  Quyền theo store của {user.displayName || user.username}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => storeAccess.setAllForUser(user.userId, null, true)}
                                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-sm font-bold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                >
                                  Bật tất cả
                                </button>
                                <button
                                  type="button"
                                  onClick={() => storeAccess.setAllForUser(user.userId, null, false)}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                                >
                                  Tắt tất cả
                                </button>
                                <select
                                  value=""
                                  onChange={(e) => {
                                    if (e.target.value) storeAccess.copyFromUser(e.target.value, user.userId);
                                  }}
                                  aria-label="Sao chép quyền store từ người khác"
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-700 cursor-pointer"
                                >
                                  <option value="">Sao chép từ…</option>
                                  {users
                                    .filter((other) => other.userId !== user.userId)
                                    .map((other) => (
                                      <option key={other.userId} value={other.userId}>
                                        {other.displayName || other.username}
                                      </option>
                                    ))}
                                </select>
                              </div>
                              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
                                {storeAccess.stores.map((store) => {
                                  const grant = storeAccess.getGrant(store.id, user.userId);
                                  return (
                                    <div key={store.id} className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5" title={store.name}>
                                      <p className="mb-2 truncate text-center text-sm font-black text-slate-800">{storeShortName(store.name)}</p>
                                      <div className="flex justify-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => storeAccess.toggle(store.id, user.userId, "canAskLark")}
                                          aria-pressed={grant.canAskLark}
                                          title={`Hỏi đáp Lark @ ${store.name}`}
                                          className={`grid h-9 w-9 place-items-center rounded-lg border transition cursor-pointer ${grant.canAskLark ? "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700" : "border-slate-200 bg-white text-slate-300 hover:text-slate-500"}`}
                                        >
                                          <ChatCircleDotsIcon size={17} weight={grant.canAskLark ? "fill" : "regular"} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => storeAccess.toggle(store.id, user.userId, "receiveActionNotifications")}
                                          aria-pressed={grant.receiveActionNotifications}
                                          title={`Action PPC @ ${store.name}`}
                                          className={`grid h-9 w-9 place-items-center rounded-lg border transition cursor-pointer ${grant.receiveActionNotifications ? "border-amber-500 bg-amber-500 text-white hover:bg-amber-600" : "border-slate-200 bg-white text-slate-300 hover:text-slate-500"}`}
                                        >
                                          <BellRingingIcon size={17} weight={grant.receiveActionNotifications ? "fill" : "regular"} />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Chú thích + thanh lưu quyền store */}
          <div
            className={`sticky bottom-0 flex flex-wrap items-center gap-3 border-t px-4 py-3 text-sm sm:px-5 ${storeAccess.changedCount > 0 ? "border-amber-200 bg-amber-50" : "border-slate-100 bg-slate-50/70"}`}
          >
            <span className="flex items-center gap-1.5 font-semibold text-slate-600">
              <span className="grid h-6 w-6 place-items-center rounded-md bg-indigo-600 text-white"><ChatCircleDotsIcon size={14} weight="fill" /></span>
              Hỏi đáp Lark
            </span>
            <span className="flex items-center gap-1.5 font-semibold text-slate-600">
              <span className="grid h-6 w-6 place-items-center rounded-md bg-amber-500 text-white"><BellRingingIcon size={14} weight="fill" /></span>
              Action PPC
            </span>
            {storeAccess.error ? <span className="font-semibold text-rose-700">{storeAccess.error}</span> : null}
            {storeAccess.changedCount > 0 ? (
              <div className="ml-auto flex items-center gap-2">
                <span className="font-bold text-amber-900">{storeAccess.changedCount} thay đổi quyền store chưa lưu</span>
                <button
                  type="button"
                  onClick={storeAccess.reset}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowCounterClockwiseIcon size={14} /> Hoàn tác
                </button>
                <button
                  type="button"
                  disabled={storeAccess.saving}
                  onClick={async () => {
                    if (await storeAccess.save()) setNotice("Đã lưu quyền store.");
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white shadow-2xs hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  <FloppyDiskIcon size={15} weight="fill" /> {storeAccess.saving ? "Đang lưu..." : "Lưu"}
                </button>
              </div>
            ) : null}
          </div>
        </section>
        </>
        ) : null}

        {/* MODAL THÊM EMAIL MỚI */}
        {showAddUserModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-base font-black text-slate-900">Cấp quyền trước cho Email</h3>
                <button
                  type="button"
                  onClick={() => setShowAddUserModal(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <XIcon size={16} />
                </button>
              </div>

              <form onSubmit={handleAddUser} className="mt-4 space-y-4">
                <div>
                  <label className="block text-[13px] font-extrabold text-slate-700">Email Cloudflare (Gmail / Work email) *</label>
                  <input
                    type="email"
                    required
                    placeholder="vidu@gmail.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
                  />
                  <p className="mt-1 text-xs text-slate-400">Email này sẽ được cấp quyền đăng nhập thẳng mà không cần duyệt.</p>
                </div>

                <div>
                  <label className="block text-[13px] font-extrabold text-slate-700">Tên hiển thị (Tùy chọn)</label>
                  <input
                    type="text"
                    placeholder="Ví dụ: Nguyễn Văn A"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[13px] font-extrabold text-slate-700">Vai trò hệ thống</label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as TeamRole)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold focus:border-indigo-500 focus:outline-hidden"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}{r.description ? ` (${r.description})` : ""}
                      </option>
                    ))}
                    <option value="editor">Editor (Tùy chỉnh quyền riêng)</option>
                  </select>
                </div>

                {newRole === "editor" && (
                <div>
                  <label className="block text-[13px] font-extrabold text-slate-700 mb-2">Các chức năng được phép dùng</label>
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                    {availableFeatures.map((feat) => {
                      const checked = newFeatures.includes(feat.id);
                      return (
                        <label key={feat.id} className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setNewFeatures((prev) => [...prev, feat.id]);
                              } else {
                                setNewFeatures((prev) => prev.filter((id) => id !== feat.id));
                              }
                            }}
                            className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <div>
                            <span className="block text-sm font-bold text-slate-800">{feat.label}</span>
                            <span className="block text-xs text-slate-500">{feat.desc}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddUserModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={addingUser}
                    className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                  >
                    {addingUser ? "Đang lưu..." : "Cấp quyền Email"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL PHÂN QUYỀN CHỨC NĂNG */}
        {editingFeaturesUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-black text-slate-900">Phân quyền chức năng</h3>
                  <p className="text-[13px] font-semibold text-slate-500">{editingFeaturesUser.username}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingFeaturesUser(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <XIcon size={16} />
                </button>
              </div>

              <div className="mt-4 space-y-3">
                <p className="text-sm text-slate-600">Chọn các phân hệ được phép truy cập cho tài khoản này:</p>
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
                  {availableFeatures.map((feat) => {
                    const checked = editFeatures.includes(feat.id);
                    return (
                      <label key={feat.id} className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditFeatures((prev) => [...prev, feat.id]);
                            } else {
                              setEditFeatures((prev) => prev.filter((id) => id !== feat.id));
                            }
                          }}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div>
                          <span className="block text-sm font-bold text-slate-800">{feat.label}</span>
                          <span className="block text-xs text-slate-500">{feat.desc}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-5">
                <button
                  type="button"
                  onClick={() => setEditingFeaturesUser(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveFeatures(false)}
                  disabled={savingFeatures}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  {savingFeatures ? "Đang lưu..." : "Lưu quyền"}
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "he-thong" ? (
        <>
        <div className="grid gap-6 xl:grid-cols-2">
          <ServerHealthPanel />
          <AiUsagePanel />
        </div>

        {/* LƯU TRỮ ẢNH R2 */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-slate-100 text-slate-700">
                <DatabaseIcon size={19} weight="fill" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Lưu trữ ảnh</h2>
                <p className="mt-0.5 text-[13px] font-medium text-slate-500">Giữ ảnh gốc trên R2, dọn bản sao byte trong PostgreSQL</p>
              </div>
            </div>
          </div>

          {storage ? (
            <div className="p-4 sm:p-5">
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center gap-2 text-slate-700"><HardDrivesIcon size={17} /><h3 className="text-sm font-extrabold">Ảnh listing</h3></div>
                  <p className="mt-3 text-xl font-black text-slate-900">{formatBytes(storage.stats.listingDatabaseBytes)}</p>
                  <p className="mt-1 text-[13px] font-medium text-slate-500">{storage.stats.listingRows} hàng ảnh trong DB</p>
                  <p className="mt-2 text-xs font-semibold text-blue-700">Có thể dọn: {formatBytes(storage.stats.listingR2BackedDatabaseBytes)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center gap-2 text-slate-700"><DatabaseIcon size={17} /><h3 className="text-sm font-extrabold">Preview Trello</h3></div>
                  <p className="mt-3 text-xl font-black text-slate-900">{formatBytes(storage.stats.trelloPreviewDatabaseBytes)}</p>
                  <p className="mt-1 text-[13px] font-medium text-slate-500">{storage.stats.trelloPreviewRows} hàng preview trong DB</p>
                  <p className="mt-2 text-xs font-semibold text-blue-700">Có thể dọn: {formatBytes(storage.stats.trelloR2BackedDatabaseBytes)}</p>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2">
                  {storage.driver === "r2" ? <CheckCircleIcon className="mt-0.5 shrink-0 text-emerald-700" size={17} weight="fill" /> : <ProhibitIcon className="mt-0.5 shrink-0 text-red-700" size={17} weight="fill" />}
                  <div>
                    <p className="text-sm font-extrabold text-slate-900">Object storage: {storage.driver.toUpperCase()}</p>
                    <p className="mt-1 max-w-2xl text-[13px] font-medium leading-5 text-slate-600">Thao tác chỉ đặt trường byte trong PostgreSQL về rỗng khi hàng đó đã có object key trên R2. Metadata, listing, prompt và cấu hình không bị xóa.</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={storage.driver !== "r2" || eligibleBytes <= 0 || Boolean(actionKey)}
                  onClick={() => void cleanupDatabaseImages()}
                  className="shrink-0 rounded-lg bg-red-700 px-4 py-2.5 text-[13px] font-extrabold text-white hover:bg-red-800 disabled:bg-slate-300 cursor-pointer"
                >
                  {actionKey === "storage:cleanup" ? "Đang dọn..." : `Dọn ${formatBytes(eligibleBytes)} ảnh trong PostgreSQL`}
                </button>
              </div>
            </div>
          ) : null}
        </section>

        </>
        ) : null}

        {/* TÀI LIỆU HƯỚNG DẪN */}
        {tab === "quyen" ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-purple-50 text-purple-700">
                <FilePdfIcon size={19} weight="fill" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Tài liệu hướng dẫn</h2>
                <p className="mt-0.5 text-[13px] font-medium text-slate-500">Tải lên file PDF hướng dẫn cho các thành viên trong team</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowUploadGuideModal(true)}
              className="flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-[13px] font-bold text-white hover:bg-purple-700 shadow-2xs transition cursor-pointer"
            >
              <PlusIcon size={14} weight="bold" /> Tải lên tài liệu
            </button>
          </div>

          {/* Form tải lên PDF (bị mất ở commit 2a8c798, khôi phục) */}
          {showUploadGuideModal && (
            <form onSubmit={handleUploadGuide} className="space-y-3 border-b border-slate-200 bg-slate-50/80 p-4 sm:p-5">
              <h3 className="text-sm font-extrabold text-slate-800">Thêm tài liệu hướng dẫn mới</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[13px] font-bold text-slate-700">Tiêu đề tài liệu *</span>
                  <input
                    type="text"
                    required
                    value={guideTitle}
                    onChange={(e) => setGuideTitle(e.target.value)}
                    placeholder="Ví dụ: Hướng dẫn tạo Listing & Đào Keyword"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-purple-500"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-bold text-slate-700">Chọn file PDF *</span>
                  <input
                    type="file"
                    required
                    accept=".pdf,application/pdf"
                    onChange={(e) => setGuideFile(e.target.files?.[0] || null)}
                    className="w-full cursor-pointer text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-purple-100 file:px-3 file:py-1.5 file:text-sm file:font-bold file:text-purple-700 hover:file:bg-purple-200"
                  />
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-[13px] font-bold text-slate-700">Mô tả ngắn</span>
                <input
                  type="text"
                  value={guideDesc}
                  onChange={(e) => setGuideDesc(e.target.value)}
                  placeholder="Ví dụ: Quy trình từng bước xuất Excel và đồng bộ Trello..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 outline-none focus:border-purple-500"
                />
              </label>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowUploadGuideModal(false)}
                  className="cursor-pointer rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={uploadingGuide || !guideTitle.trim() || !guideFile}
                  className="cursor-pointer rounded-xl bg-purple-600 px-4 py-1.5 text-sm font-bold text-white shadow-xs hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {uploadingGuide ? "Đang tải lên..." : "Lưu tài liệu"}
                </button>
              </div>
            </form>
          )}

          <div className="p-4 sm:p-5">
            {guides.length === 0 ? (
              <div className="py-8 text-center text-slate-400">
                <FilePdfIcon size={32} className="mx-auto text-slate-300 mb-2" />
                <p className="text-sm font-semibold">Chưa có tài liệu hướng dẫn nào</p>
                <p className="text-[13px] text-slate-400 mt-0.5">Bấm &quot;Tải lên tài liệu&quot; để thêm file hướng dẫn cho team</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {guides.map((guide) => (
                  <div key={guide.id} className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-3">
                      <div className="grid h-8 w-8 place-items-center rounded-lg bg-red-50 text-red-600 border border-red-100">
                        <FilePdfIcon size={18} />
                      </div>
                      <div>
                        <a
                          href={`/api/guides/${guide.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-extrabold text-slate-900 hover:text-indigo-600 hover:underline flex items-center gap-1"
                        >
                          {guide.title}
                          <EyeIcon size={13} className="text-slate-400" />
                        </a>
                        {guide.description && (
                          <p className="text-[13px] text-slate-500 mt-0.5">{guide.description}</p>
                        )}
                        <p className="text-xs text-slate-400 mt-0.5">
                          {formatBytes(guide.byteSize)} • {formatDate(guide.createdAt)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteGuide(guide)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 transition cursor-pointer"
                      title="Xóa tài liệu"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
        ) : null}

        {/* QUẢN LÝ CRAWL HELIUM 10 (PPC & RANKING) */}
        {tab === "h10" ? <AdminHelium10SyncPanel /> : null}
        {tab === "telegram" ? <TelegramBotsPanel /> : null}
        {tab === "agent" ? <AgentAdminPanel /> : null}

      </div>
    </main>
  );
}
