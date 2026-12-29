// Cài đặt → Bot Telegram (chỉ admin). Token chỉ trả về 4 ký tự cuối.
import { z } from "zod";
import { ApiError, authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { unlinkTelegram } from "@/lib/telegram-action-bot";
import { listTelegramBots, sendTelegramBotTest, setTelegramNotice, updateTelegramBot } from "@/lib/telegram-bot-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const botId = z.enum(["action", "progress"]);
const updateSchema = z.object({
  id: botId,
  enabled: z.boolean().optional(),
  token: z.string().trim().regex(/^\d{5,}:[\w-]{30,}$/, "Token không đúng dạng của BotFather.").optional(),
  chatId: z.string().trim().regex(/^(-?\d{1,20}|@\w{4,})?$/, "Chat ID phải là số hoặc @kênh.").optional(),
  topicId: z.string().trim().regex(/^\d{0,12}$/, "Topic ID phải là số.").optional(),
});

/** GET dùng quyền "read" vì trình duyệt không gửi Origin khi đọc; mọi thao tác vẫn bắt buộc vai trò admin. */
async function authorizeAdmin(request: Request) {
  const actor = await authorize(request, request.method === "GET" ? "read" : "manage_users");
  if (actor.role !== "admin") throw new ApiError("Chỉ admin được quản lý bot Telegram.", 403);
  return actor;
}

const noticeSchema = z.object({
  actorId: z.string().min(1).max(128).optional(),
  notice: z.enum(["auto_decrease", "h10_cookie", "ppc_ingest", "usage_report"]),
  on: z.boolean(),
});

async function parseBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await readJsonBody(request, 10_000));
  if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message || "Dữ liệu không hợp lệ.", 400);
  return parsed.data;
}

export async function GET(request: Request) {
  try {
    const actor = await authorizeAdmin(request);
    return Response.json({ bots: await listTelegramBots(actor.teamId) });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách bot.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorizeAdmin(request);
    const { id, ...patch } = await parseBody(request, updateSchema);
    await updateTelegramBot(id, patch);
    return Response.json({ bots: await listTelegramBots(actor.teamId) });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được cấu hình bot.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeAdmin(request);
    const { id } = await parseBody(request, z.object({ id: botId }));
    await sendTelegramBotTest(id, actor);
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không gửi được tin thử.", 500);
  }
}

/** Ai nhận tin nào: có actorId = một người (bot action), không có = nhóm (PPC telegram bot). */
export async function PATCH(request: Request) {
  try {
    const actor = await authorizeAdmin(request);
    await setTelegramNotice(actor.teamId, await parseBody(request, noticeSchema));
    return Response.json({ bots: await listTelegramBots(actor.teamId) });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được người nhận.", 500);
  }
}

/** Gỡ liên kết Telegram của một người với bot action. */
export async function DELETE(request: Request) {
  try {
    const actor = await authorizeAdmin(request);
    const { actorId } = await parseBody(request, z.object({ actorId: z.string().min(1).max(128) }));
    await unlinkTelegram(actor.teamId, actorId);
    return Response.json({ bots: await listTelegramBots(actor.teamId) });
  } catch (error) {
    return routeErrorResponse(error, "Không gỡ được người nhận.", 500);
  }
}
