// Admin: khung Agent R&D ở Cài đặt → AI Agent. GET = cấu hình, trạng thái máy chạy, số liệu từng store; PATCH = đổi cấu hình, số đợt cần chạy hoặc thứ tự store.
import { z } from "zod";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { AUTO_EFFORTS, AUTO_MODELS, AUTO_RANGE } from "@/lib/rnd/store-agent/auto";
import { autoOverview, saveAutoConfig, saveAutoDays, saveAutoOrder, saveAutoTodo } from "@/lib/rnd/store-agent/auto-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
const int = ([min, max]: readonly [number, number]) => z.number().int().min(min).max(max).optional();
const keys = <T extends string>(map: Record<T, string>) => z.enum(Object.keys(map) as [T, ...T[]]).optional();

const patchSchema = z.union([
  z.object({ storeId: z.string().uuid(), todo: z.number().int().min(0).max(50) }).strict(),
  z.object({ storeId: z.string().uuid(), days: z.array(z.number().int().min(1).max(7)).max(7) }).strict(),
  z.object({ order: z.array(z.string().uuid()).min(1).max(100) }).strict(),
  z.object({
    enabled: z.boolean().optional(), bestFirst: z.boolean().optional(), model: keys(AUTO_MODELS), effort: keys(AUTO_EFFORTS),
    from: int(AUTO_RANGE.from), to: int(AUTO_RANGE.to), cap: int(AUTO_RANGE.cap), usd: int(AUTO_RANGE.usd), startAt: int(AUTO_RANGE.startAt), maxWaiting: int(AUTO_RANGE.maxWaiting), weekPct: int(AUTO_RANGE.weekPct),
  }).strict(),
]);

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    if (actor.role !== "admin") throw new ApiError("Chỉ admin xem được Agent R&D.", 403);
    return Response.json(await autoOverview(), noStore);
  } catch (error) {
    return routeErrorResponse(error, "Không tải được Agent R&D.");
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await authorize(request, "manage_users");
    if (actor.role !== "admin") throw new ApiError("Chỉ admin chỉnh được Agent R&D.", 403);
    const body = patchSchema.parse(await readJsonBody(request));
    if ("days" in body) await saveAutoDays(body.storeId, Array.from(new Set(body.days)).sort());
    else if ("storeId" in body) await saveAutoTodo(body.storeId, body.todo);
    else if ("order" in body) await saveAutoOrder(body.order);
    else await saveAutoConfig(body, actor.userId);
    return Response.json(await autoOverview(), noStore);
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được Agent R&D.");
  }
}
