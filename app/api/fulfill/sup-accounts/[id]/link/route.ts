import { NextResponse } from "next/server";
import { readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getSupLink, regenerateSupLink } from "@/lib/fulfill/sup-db";
import { requireSupManager } from "@/lib/fulfill/sup-manage";

type Context = { params: Promise<{ id: string }> };

/**
 * Link đăng nhập của tài khoản xưởng. Chỉ Admin / Kế toán.
 * POST {} → link hiện tại (chưa có thì tạo); POST { renew: true } → link mới, link cũ ngừng hoạt động ngay.
 * Dùng POST (không phải GET) vì có thể tạo mã: trình duyệt gửi Origin cho POST để qua lớp chống CSRF.
 */
export async function POST(req: Request, { params }: Context) {
  try {
    await requireSupManager(req, "write");
    const { id } = await params;
    const body = (await readJsonBody(req, 1_000).catch(() => ({}))) as { renew?: unknown };
    const url = body?.renew === true ? await regenerateSupLink(id) : await getSupLink(id);
    return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Could not get the supplier link.");
  }
}
