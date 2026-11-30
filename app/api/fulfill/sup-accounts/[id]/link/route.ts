import { NextResponse } from "next/server";
import { routeErrorResponse } from "@/lib/api-guard";
import { getSupLink, regenerateSupLink } from "@/lib/fulfill/sup-db";
import { requireSupManager } from "@/lib/fulfill/sup-manage";

type Context = { params: Promise<{ id: string }> };

/** Link đăng nhập của tài khoản xưởng (chưa có thì tạo). Chỉ Admin / Kế toán. */
export async function GET(req: Request, { params }: Context) {
  try {
    await requireSupManager(req, "write");
    const { id } = await params;
    return NextResponse.json({ url: await getSupLink(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Could not load the supplier link.");
  }
}

/** Tạo link mới: link cũ ngừng hoạt động ngay (cả trên máy đã đăng nhập). */
export async function POST(req: Request, { params }: Context) {
  try {
    await requireSupManager(req, "write");
    const { id } = await params;
    return NextResponse.json({ url: await regenerateSupLink(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Could not create a new supplier link.");
  }
}
