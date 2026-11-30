import { NextResponse } from "next/server";
import { z } from "zod";
import { readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getSupLinkForSup } from "@/lib/fulfill/sup-db";
import { requireSupManager } from "@/lib/fulfill/sup-manage";

const schema = z.object({ sup: z.string().trim().min(1).max(100), renew: z.boolean().optional() });

/**
 * Copy link trên dòng Sup: POST { sup } → link của Sup đó (chưa có tài khoản thì tự tạo, không cần email).
 * POST { sup, renew: true } → link mới, link cũ ngừng hoạt động ngay. Chỉ Admin / Kế toán.
 */
export async function POST(req: Request) {
  try {
    const actor = await requireSupManager(req, "write");
    const { sup, renew } = schema.parse(await readJsonBody(req, 2_000));
    const result = await getSupLinkForSup(sup, renew === true, actor.displayName || actor.email || actor.userId);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return routeErrorResponse(error, "Could not get the supplier link.");
  }
}
