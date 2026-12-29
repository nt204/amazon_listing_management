import { headers } from "next/headers";
import Link from "next/link";
import { AccessStatusScreen } from "@/components/access-status-screen";
import { SheetImageUploader } from "@/components/sheet-image-uploader";
import { resolveActorFromHeaders } from "@/lib/auth-server";

export const metadata = {
  title: "Up ảnh lấy link Google Sheet - NCE HUB",
  description: "Tải ảnh lên để lấy công thức =IMAGE(...) hoặc link ảnh trực tiếp dán vào Google Sheet.",
};

export default async function SheetImagePage() {
  const headerStore = await headers();
  const { actor, status, email } = await resolveActorFromHeaders(headerStore);

  if (status !== "approved" || !actor) {
    return <AccessStatusScreen status={status} email={email} />;
  }

  return (
    <div className="font-accounting-system flex min-h-[100dvh] w-full flex-col bg-slate-50">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link
            href="/"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
          >
            ← Về Trang Chủ
          </Link>
          <span className="truncate text-xs font-extrabold text-slate-900 tracking-tight">
            NCE HUB - Up ảnh lấy link dán Google Sheet
          </span>
        </div>
        <div className="hidden shrink-0 text-xs font-medium text-slate-600 sm:block">
          Đăng nhập: <span className="font-bold text-slate-800">{actor.displayName || actor.userId}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 sm:p-5 md:p-6">
        <SheetImageUploader />
      </div>
    </div>
  );
}
