import { redirect } from "next/navigation";
import { parseAdminTab } from "@/lib/admin/admin-tabs";

/** Trang Cài đặt nằm trong workspace (giữ sidebar): /admin chỉ chuyển sang /?view=settings. */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const tab = parseAdminTab((await searchParams).tab);
  redirect(tab === "quyen" ? "/?view=settings" : `/?view=settings&tab=${tab}`);
}
