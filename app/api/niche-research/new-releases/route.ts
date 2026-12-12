// Quét Amazon "Hot New Releases" theo danh mục (lib/niche-research/new-releases-store.ts).
// GET → danh sách danh mục + lượt gần nhất; GET ?node=<id>[&run=<id>] → ASIN POD của lượt hoàn tất gần nhất (hoặc lượt chỉ định).
// GET ?runs=1 → các lượt gần nhất; GET ?log=<runId> → log một lượt.
// PATCH { node | nodes[], scanNow?: true, active?: boolean } → đưa lên đầu hàng chờ máy quét / bật–tắt quét hằng tuần.
// POST { name, url, scanNow?: boolean } → thêm danh mục mới từ link Amazon New Releases và đưa lên đầu hàng chờ.
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { ApiError, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { parseNewReleasesUrl } from "@/lib/niche-research/new-releases";
import { addNrCategory, getNrRun, getNrRunLog, listNrAvailableDates, listNrCategories, listNrRuns, updateNrCategories } from "@/lib/niche-research/new-releases-store";

export const runtime = "nodejs";

const NODE_RE = /^\d{1,20}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    await authorizeNicheResearch(request, "read");
    const params = new URL(request.url).searchParams;
    if (params.get("runs") === "1") return Response.json({ runs: await listNrRuns() });
    const log = params.get("log");
    if (log) {
      if (!UUID_RE.test(log)) throw new ApiError("Mã lượt không hợp lệ.", 400);
      return Response.json({ log: await getNrRunLog(log) });
    }
    const date = params.get("date");
    if (date && !DATE_RE.test(date)) throw new ApiError("Ngày không hợp lệ (YYYY-MM-DD).", 400);
    const node = params.get("node");
    if (node) {
      if (!NODE_RE.test(node)) throw new ApiError("Mã danh mục không hợp lệ.", 400);
      const run = params.get("run");
      if (run && !UUID_RE.test(run)) throw new ApiError("Mã lượt không hợp lệ.", 400);
      return Response.json({ run: await getNrRun(node, run ?? undefined, date ?? undefined) });
    }
    const [categories, dates] = await Promise.all([
      listNrCategories(date ?? undefined),
      listNrAvailableDates(),
    ]);
    const defaultNodeId = categories.find((c) => c.kept != null)?.nodeId ?? categories[0]?.nodeId ?? null;
    const defaultRun = defaultNodeId ? await getNrRun(defaultNodeId, undefined, date ?? undefined) : null;
    return Response.json({ categories, dates, defaultNodeId, defaultRun });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được New Releases.", 500);
  }
}

export async function PATCH(request: Request) {
  try {
    await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request, 20_000)) as { node?: unknown; nodes?: unknown; scanNow?: unknown; active?: unknown };
    const raw = Array.isArray(body.nodes) ? body.nodes : [body.node];
    const nodes = raw.filter((n): n is string => typeof n === "string" && NODE_RE.test(n)).slice(0, 500);
    if (!nodes.length) throw new ApiError("Thiếu mã danh mục.", 400);
    const updated = await updateNrCategories(nodes, {
      scanNow: body.scanNow === true,
      active: typeof body.active === "boolean" ? body.active : undefined,
    });
    if (!updated) throw new ApiError("Không tìm thấy danh mục.", 404);
    return Response.json({ ok: true, updated });
  } catch (error) {
    return routeErrorResponse(error, "Không cập nhật được danh mục.", 500);
  }
}

export async function POST(request: Request) {
  try {
    await authorizeNicheResearch(request, "write");
    const body = (await readJsonBody(request, 20_000)) as { name?: unknown; url?: unknown; scanNow?: unknown };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw new ApiError("Thiếu tên danh mục.", 400);
    if (name.length > 120) throw new ApiError("Tên danh mục tối đa 120 ký tự.", 400);
    const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
    const parsed = parseNewReleasesUrl(rawUrl);
    if (!parsed) {
      throw new ApiError("Link không hợp lệ — cần dạng https://www.amazon.com/gp/new-releases/<nhóm>/<mã-danh-mục>.", 400);
    }
    const { category, created } = await addNrCategory({
      name,
      slug: parsed.slug,
      nodeId: parsed.nodeId,
      scanNow: body.scanNow !== false,
    });
    return Response.json({ ok: true, category, created }, { status: created ? 201 : 200 });
  } catch (error) {
    return routeErrorResponse(error, "Không thêm được danh mục.", 500);
  }
}
