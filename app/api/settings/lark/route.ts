import { z } from "zod";

import { authorize, dataScope, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { getLarkSettings, savePersonalLarkPreferences } from "@/lib/lark-notification-settings";
import { unlinkLark } from "@/lib/accounting/lark-account-link";
import { getLarkBotName } from "@/lib/lark-notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const categories = ["listing", "mockups", "ppc", "accounting"] as const;

function allowedCategories(actor: Awaited<ReturnType<typeof authorize>>) {
  const allowed = new Set(actor.allowedFeatures || categories);
  const filtered = categories.filter((category) => allowed.has(category));
  return filtered.length > 0 ? filtered : [...categories];
}

const categoryRulesSchema = z.object({
  listing: z.boolean().default(false),
  mockups: z.boolean().default(false),
  ppc: z.boolean().default(false),
  accounting: z.boolean().default(false),
});

// Địa chỉ nhận cá nhân chỉ do /lark/connect (Lark OAuth) ghi; ở đây chỉ bật/tắt và chọn loại thông báo.
// Kênh nhóm không còn cấu hình trên web (prod 2026-12-04: 1 nhóm, đang tắt); dữ liệu cũ giữ nguyên trong DB.
const saveSchema = z.object({
  personalRules: categoryRulesSchema.partial().default({}),
});

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    return Response.json({
      success: true,
      botName: await getLarkBotName(),
      isAdmin: actor.role === "admin",
      allowedCategories: allowedCategories(actor),
      ...(await getLarkSettings(dataScope(actor))),
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể tải cài đặt Lark.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorize(request, "write");
    enforceRequestSize(request, 50_000);
    const input = saveSchema.parse(await request.json());
    const existing = await getLarkSettings(dataScope(actor));
    const allowed = new Set(allowedCategories(actor));
    const personalRules = { ...existing.personalRules };
    for (const category of categories) {
      if (!allowed.has(category)) continue;
      if (input.personalRules && category in input.personalRules) {
        personalRules[category] = Boolean(input.personalRules[category]);
      }
    }
    await savePersonalLarkPreferences(dataScope(actor), existing.personal.linked, personalRules);
    return Response.json({
      success: true,
      isAdmin: actor.role === "admin",
      allowedCategories: allowedCategories(actor),
      ...(await getLarkSettings(dataScope(actor))),
    });
  } catch (error) {
    return routeErrorResponse(error, "Không thể lưu cài đặt Lark.", 500);
  }
}

/** Huỷ liên kết Lark của chính người đang đăng nhập. */
export async function DELETE(request: Request) {
  try {
    const actor = await authorize(request, "write");
    await unlinkLark(actor.teamId, actor.userId);
    return Response.json({
      success: true,
      isAdmin: actor.role === "admin",
      allowedCategories: allowedCategories(actor),
      ...(await getLarkSettings(dataScope(actor))),
    });
  } catch (error) {
    return routeErrorResponse(error, "Không huỷ được liên kết Lark.", 500);
  }
}
