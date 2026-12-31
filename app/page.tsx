import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AccessStatusScreen } from "@/components/access-status-screen";
import { ListingWorkspace } from "@/components/listing-workspace";
import { resolveActorFromHeaders } from "@/lib/auth-server";
import { DEFAULT_UI_PREFERENCES, getUiPreferences } from "@/lib/ui-preferences";
import { canUseNicheResearch } from "@/lib/niche-research/access";
import { getSystemSchedules } from "@/lib/admin/system-schedules";
import { parseAdminTab } from "@/lib/admin/admin-tabs";

type WorkspaceView = "listing" | "mockups" | "sellersprite" | "niche" | "ppc" | "accounting" | "shopify" | "kanban" | "fulfill" | "settings";

function resolveAllowedView(
  candidateView: string | string[] | undefined,
  allowedFeatures: string[] = ["listing", "mockups", "sellersprite", "ppc", "accounting", "fulfill"],
  nicheBeta = false,
): WorkspaceView | null {
  const candidate = (Array.isArray(candidateView) ? candidateView[0] : candidateView) as WorkspaceView;
  const validViews: WorkspaceView[] = ["listing", "mockups", "sellersprite", "niche", "ppc", "accounting", "shopify", "kanban", "fulfill"];

  // Cho phép view kanban và fulfill cho người dùng được cấp quyền hoặc admin
  if (candidate === "kanban" || candidate === "fulfill") {
    return candidate;
  }

  // "Nghiên cứu ngách": kiểm tra quyền "niche" + Beta email (nếu có); không có quyền → về màn khác
  if (candidate === "niche") {
    if (allowedFeatures.includes("niche") && nicheBeta) return candidate;
  }

  // Nếu người dùng chọn một view hợp lệ và có quyền, cho phép
  if (candidate && candidate !== "niche" && validViews.includes(candidate) && allowedFeatures.includes(candidate)) {
    return candidate;
  }

  // Nếu không, tìm view đầu tiên mà người dùng có quyền
  for (const view of validViews) {
    if (allowedFeatures.includes(view)) return view;
  }

  return null;
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[]; tab?: string | string[]; section?: string | string[]; run?: string | string[] }>;
}) {
  const headerStore = await headers();
  const { actor, status, email } = await resolveActorFromHeaders(headerStore);

  if (status !== "approved" || !actor) {
    return <AccessStatusScreen status={status} email={email} />;
  }

  const features = actor.allowedFeatures ??
    (actor.role === "admin" ? ["listing", "mockups", "sellersprite", "niche", "ppc", "accounting", "shopify"] : []);

  if (features.length === 0) {
    return <AccessStatusScreen status="no_features" email={email} />;
  }

  const host = headerStore.get("host") || "";
  const search = await searchParams;
  if (search.view === "fulfill" || host.startsWith("fulfill.")) {
    redirect("/fulfill");
  }
  // Màn Cài đặt (phân quyền, crawl H10, hệ thống) chỉ dành cho admin, nằm trong workspace để giữ sidebar.
  const isSettings = actor.role === "admin" && search.view === "settings";
  let initialView: WorkspaceView | null = isSettings
    ? "settings"
    : resolveAllowedView(search.view, features, canUseNicheResearch(actor));
  if (!initialView) {
    initialView = "listing";
  }

  const uiPreferences = await getUiPreferences(actor).catch(() => DEFAULT_UI_PREFERENCES);

  return (
    <ListingWorkspace
      actor={actor}
      initialView={initialView}
      initialNicheSection={initialView === "niche" && typeof search.section === "string" ? search.section : undefined}
      initialNicheRunOpen={initialView === "niche" && Boolean(search.run)}
      initialSidebarDark={uiPreferences.sidebarDark}
      initialSettingsTab={isSettings ? parseAdminTab(search.tab) : undefined}
      systemSchedules={actor.role === "admin" ? getSystemSchedules() : undefined}
    />
  );
}
