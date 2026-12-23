import { z } from "zod";
import { AgentBudgetError } from "@/lib/agent-core/budget";
import { ApiError, authorize, enforceRateLimit, enforceRequestSize, routeErrorResponse } from "@/lib/api-guard";
import { createAiImageDerivative, detectRasterImageMimeType } from "@/lib/image-processing";
import { analysisSchema, ideaSchema, PRESET_AI_CONTENT_COUNT, promptSchema } from "@/lib/mockup-preset-ai/core";
import { analyzeBlank, reviewPrompts, suggestIdeas, writePrompts, type PresetAiRequest } from "@/lib/mockup-preset-ai/service";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 10_000_000;

const base = {
  sessionId: z.uuid(),
  label: z.string().trim().min(1, "Nhập tên phôi.").max(160),
  notes: z.string().trim().max(3000).default(""),
};
const ideas = z.array(ideaSchema).min(1).max(PRESET_AI_CONTENT_COUNT);
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("analyze"), ...base }),
  z.object({ action: z.literal("ideas"), ...base, analysis: analysisSchema }),
  z.object({ action: z.literal("write"), ...base, analysis: analysisSchema, ideas }),
  z.object({ action: z.literal("review"), ...base, analysis: analysisSchema, ideas, prompts: z.array(promptSchema).min(1).max(PRESET_AI_CONTENT_COUNT) }),
]);

async function readImages(form: FormData) {
  const files = form.getAll("image").filter((item): item is File => item instanceof File);
  if (!files.length) throw new ApiError("Thêm ít nhất 1 ảnh phôi.", 400);
  if (files.length > MAX_IMAGES) throw new ApiError(`Tối đa ${MAX_IMAGES} ảnh phôi.`, 400);
  return Promise.all(
    files.map(async (file) => {
      if (file.size > MAX_IMAGE_BYTES) throw new ApiError("Mỗi ảnh phôi phải nhỏ hơn 10 MB.", 413);
      const bytes = Buffer.from(await file.arrayBuffer());
      try {
        detectRasterImageMimeType(bytes);
        return (await createAiImageDerivative(bytes)).dataUrl;
      } catch {
        throw new ApiError("Chỉ hỗ trợ ảnh PNG, JPEG hoặc WEBP hợp lệ.", 400);
      }
    }),
  );
}

function readBody(form: FormData) {
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("data") || ""));
  } catch {
    throw new ApiError("Dữ liệu gửi lên không hợp lệ.", 400);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(parsed.error.issues[0]?.message || "Dữ liệu gửi lên không hợp lệ.", 400);
  return parsed.data;
}

/** Trợ lý tạo phôi mới. Chỉ trả bản nháp, không ghi vào phôi dùng chung (lưu vẫn đi qua POST /api/presets). */
export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write", "mockups");
    enforceRequestSize(request, MAX_IMAGES * MAX_IMAGE_BYTES + 1_000_000);
    await enforceRateLimit(actor, "mockup-preset-ai");
    const form = await request.formData();
    const body = readBody(form);
    const input: PresetAiRequest = {
      actor: { teamId: actor.teamId, userId: actor.userId, displayName: actor.displayName, role: actor.role },
      sessionId: body.sessionId,
      product: { label: body.label, notes: body.notes },
      images: await readImages(form),
      signal: request.signal,
    };
    switch (body.action) {
      case "analyze":
        return Response.json({ analysis: await analyzeBlank(input) });
      case "ideas":
        return Response.json(await suggestIdeas(input, body.analysis));
      case "write":
        return Response.json(await writePrompts(input, body.analysis, body.ideas));
      case "review":
        return Response.json(await reviewPrompts(input, body.analysis, body.ideas, body.prompts));
    }
  } catch (error) {
    if (error instanceof AgentBudgetError) return Response.json({ error: error.message }, { status: 429 });
    return routeErrorResponse(error, "AI chưa trả lời được. Bấm lại để thử lần nữa.", 502);
  }
}
