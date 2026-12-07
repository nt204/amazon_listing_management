// Tải Excel của một lượt nghiên cứu ngách (cùng định dạng file lệnh niche:crawl xuất ra, có ảnh nhúng).
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, dataScope, routeErrorResponse } from "@/lib/api-guard";
import { buildNicheResearchWorkbook } from "@/lib/niche-research/export-excel";
import { getAsinNotes } from "@/lib/niche-research/notes-store";
import { getNicheRun, getNicheRunItems } from "@/lib/niche-research/store";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const url = new URL(request.url);
    const run = await getNicheRun(scope.teamId, url.searchParams.get("runId") ?? "");
    if (!run) throw new ApiError("Không tìm thấy lượt nghiên cứu.", 404);
    if (run.status !== "completed") throw new ApiError("Lượt này chưa chạy xong.", 409);

    const rows = await getNicheRunItems(run.id);
    const notes = await getAsinNotes(scope.teamId, rows.map((r) => r.hit.asin));
    const workbook = await buildNicheResearchWorkbook(rows, {
      seedKeyword: run.seedKeyword,
      crawledAt: new Date(run.startedAt ?? run.createdAt),
      embedImages: url.searchParams.get("images") !== "0",
      notes: Object.fromEntries(Object.entries(notes).map(([asin, n]) => [asin, n.note])),
    });
    const buffer = await workbook.xlsx.writeBuffer();
    const slug = run.seedKeyword.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const filename = `nghien-cuu-ngach_${(run.startedAt ?? run.createdAt).slice(0, 10)}_${slug}.xlsx`;
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return routeErrorResponse(error, "Không xuất được Excel.", 500);
  }
}
