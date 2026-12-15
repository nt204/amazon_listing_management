// AI R&D — cặp trống phôi × design (lib/rnd/gap-store.ts).
// GET                                   → lượt mới nhất + gợi ý + quyết định Làm/Bỏ của team, lượt đang chạy.
// GET ?detail=1&run=&niche=&phoi=       → biểu đồ (search volume theo tháng, số bán/ngày Xray) + ảnh chụp minh chứng.
// GET ?log=<runId>                      → nhật ký một lượt.
// POST { action: "run" }                → chạy lượt mới (chỉ admin; tốn lượt H10).
// POST { action: "decide", niche, phoi, decision: "make" | "skip" | null }
// POST { action: "image", run, niche, phoi } → bắt đầu tạo ảnh minh hoạ AI chạy nền (key ảnh của Auto Mockup, ~30–90 giây); GET trả imageJobs.
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { gapImageJobs, startGapImage } from "@/lib/rnd/gap-image";
import { isScoutPreset } from "@/lib/rnd/gap-config";
import { getGapDetail, getGapIdea, getGapRunLog, listLatestGaps, setGapDecision, startGapRun } from "@/lib/rnd/gap-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f-]{36}$/i;
const text = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function GET(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "read");
    const url = new URL(request.url);
    const logRun = url.searchParams.get("log");
    if (logRun) {
      if (!UUID_RE.test(logRun)) throw new ApiError("Lượt không hợp lệ.", 400);
      return Response.json({ log: await getGapRunLog(logRun) });
    }
    if (url.searchParams.get("detail")) {
      const runId = url.searchParams.get("run") ?? "";
      if (!UUID_RE.test(runId)) throw new ApiError("Lượt không hợp lệ.", 400);
      const idea = await getGapIdea(runId, text(url.searchParams.get("niche")), text(url.searchParams.get("phoi")));
      if (!idea) throw new ApiError("Không tìm thấy gợi ý.", 404);
      return Response.json(await getGapDetail(idea));
    }
    const data = await listLatestGaps(dataScope(actor).teamId);
    return Response.json({ ...data, imageJobs: gapImageJobs(), canRun: actor.role === "admin" });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được gợi ý cặp trống.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    if (body.action === "run") {
      if (actor.role !== "admin") throw new ApiError("Chỉ admin được chạy lượt mới (tốn lượt Helium 10).", 403);
      const preset = isScoutPreset(body.preset) ? body.preset : "balanced";
      const id = await startGapRun({ trigger: "manual", createdBy: actor.displayName || actor.userId, options: { preset } });
      if (!id) throw new ApiError("Đang có lượt khác chạy — đợi lượt đó xong.", 409);
      return Response.json({ runId: id });
    }
    if (body.action === "decide") {
      const niche = text(body.niche);
      const phoi = text(body.phoi);
      const decision = body.decision === "make" || body.decision === "skip" ? body.decision : null;
      if (!niche || !phoi) throw new ApiError("Thiếu ngách / phôi.", 400);
      await setGapDecision({ teamId: dataScope(actor).teamId, niche, phoi, decision, actor: actor.displayName || actor.userId });
      return Response.json({ ok: true });
    }
    if (body.action === "image") {
      const runId = text(body.run);
      if (!UUID_RE.test(runId)) throw new ApiError("Lượt không hợp lệ.", 400);
      const idea = await getGapIdea(runId, text(body.niche), text(body.phoi));
      if (!idea) throw new ApiError("Không tìm thấy gợi ý.", 404);
      const started = startGapImage(idea, actor.displayName || actor.userId);
      if (!started) throw new ApiError("Ảnh của cặp này đang được tạo.", 409);
      return Response.json({ started: true });
    }
    throw new ApiError("Thao tác không hợp lệ.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Không thực hiện được.");
  }
}
