// Ghi chú theo ASIN (cột "Note"). GET ?runId= → note, ảnh đính kèm note và ảnh chụp tự động của mọi ASIN trong lượt; PUT { asin, note } → lưu (rỗng = xoá).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getAsinNotes, MAX_NOTE_LENGTH, setAsinNote } from "@/lib/niche-research/notes-store";
import { listAsinNoteImages } from "@/lib/niche-research/note-images-store";
import { listSnapshots } from "@/lib/niche-research/snapshot-store";
import { getNicheRun, getNicheRunItems } from "@/lib/niche-research/store";
import { extractAsin } from "@/lib/niche-research/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const run = await getNicheRun(scope.teamId, new URL(request.url).searchParams.get("runId") ?? "");
    if (!run) throw new ApiError("Không tìm thấy lượt nghiên cứu.", 404);
    const asins = run.status === "completed" ? (await getNicheRunItems(run.id)).map((r) => r.hit.asin) : [];
    const [notes, images, snapshots] = await Promise.all([
      getAsinNotes(scope.teamId, asins),
      listAsinNoteImages(scope.teamId, asins),
      listSnapshots(asins),
    ]);
    return Response.json({ notes, images, snapshots });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được ghi chú.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorizeNicheResearch(request, "write");
    const scope = dataScope(actor);
    const body = (await readJsonBody(request, 20_000)) as { asin?: unknown; note?: unknown };
    const asin = extractAsin(String(body.asin ?? ""));
    if (!asin) throw new ApiError("ASIN không hợp lệ.", 400);
    const note = typeof body.note === "string" ? body.note : "";
    if (note.length > MAX_NOTE_LENGTH) throw new ApiError(`Note tối đa ${MAX_NOTE_LENGTH} ký tự.`, 400);
    await setAsinNote({ teamId: scope.teamId, asin, note, actorId: scope.actorId, actorName: actor.displayName || scope.actorId });
    return Response.json({ ok: true });
  } catch (error) {
    return routeErrorResponse(error, "Không lưu được ghi chú.", 500);
  }
}
