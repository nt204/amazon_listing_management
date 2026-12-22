// Admin: màn Cài đặt → AI Agent. GET = danh sách agent + cấu hình + số liệu 7 ngày (+ lượt chạy / chi tiết lượt /
// lời dặn theo tham số); PATCH = đổi cấu hình (bật agent trên Lark, từng agent bật / tắt). Chỉ admin.
import { z } from "zod";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getAgentAdminOverview, getAgentRunForAdmin, getAgentWorkspaceActivity, listAgentRunsForAdmin, renderAgentInstructions } from "@/lib/agents/admin";
import { getAgentModule } from "@/lib/agents/registry";
import { LARK_ROUTER_MODES, setLarkRouterMode, updateAgentSettings } from "@/lib/agents/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    if (actor.role !== "admin") throw new ApiError("Chỉ admin xem được cấu hình AI agent.", 403);
    const url = new URL(request.url);
    const view = url.searchParams.get("view") || "overview";

    if (view === "activity") {
      return Response.json(await getAgentWorkspaceActivity(), noStore);
    }
    if (view === "runs") {
      const issue = url.searchParams.get("issue");
      return Response.json(
        await listAgentRunsForAdmin({
          agent: url.searchParams.get("agent") || undefined,
          channel: url.searchParams.get("channel") || undefined,
          issue: issue === "error" || issue === "down" || issue === "mismatch" ? issue : undefined,
          before: url.searchParams.get("before") || undefined,
          limit: Number(url.searchParams.get("limit")) || undefined,
        }),
        noStore,
      );
    }
    if (view === "run") {
      const run = await getAgentRunForAdmin(url.searchParams.get("id") || "");
      if (!run) throw new ApiError("Không tìm thấy lượt chạy.", 404);
      return Response.json(run, noStore);
    }
    if (view === "instructions") {
      const result = await renderAgentInstructions(url.searchParams.get("agent") || "", actor);
      if (!result) throw new ApiError("Không có agent này.", 404);
      return Response.json(result, noStore);
    }
    return Response.json(await getAgentAdminOverview(), noStore);
  } catch (error) {
    return routeErrorResponse(error, "Không tải được dữ liệu AI agent.");
  }
}

const patchSchema = z.union([
  z.object({ larkRouterMode: z.enum(LARK_ROUTER_MODES as [string, ...string[]]) }).strict(),
  z
    .object({
      agent: z.string().min(1).max(80),
      larkEnabled: z.boolean().optional(),
      tokensPerUser: z.number().int().min(0).max(1_000_000_000).optional(),
      tokensTotal: z.number().int().min(0).max(1_000_000_000).optional(),
      numberCheck: z.enum(["log", "enforce"]).optional(),
    })
    .strict(),
]);

export async function PATCH(request: Request) {
  try {
    const actor = await authorize(request, "manage_users");
    if (actor.role !== "admin") throw new ApiError("Chỉ admin đổi được cấu hình AI agent.", 403);
    const body = patchSchema.parse(await readJsonBody(request));
    if ("larkRouterMode" in body) {
      await setLarkRouterMode(body.larkRouterMode as (typeof LARK_ROUTER_MODES)[number], actor.userId);
    } else {
      if (!getAgentModule(body.agent)) throw new ApiError("Không có agent này.", 404);
      const { agent, ...patch } = body;
      await updateAgentSettings(agent, patch, actor.userId);
    }
    return Response.json(await getAgentAdminOverview(), noStore);
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được cấu hình AI agent.");
  }
}
