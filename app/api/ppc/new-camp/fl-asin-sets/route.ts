// Danh sách camp FL Asin đã chạy để dùng lại ASIN. GET → các camp (không kèm ASIN); POST {keys} → ASIN gộp.
import { authorize, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { listFlAsinSets } from "@/lib/ppc/new-camp-db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { teamId } = dataScope(await authorize(request, "read", "ppc"));
    const sets = await listFlAsinSets(teamId);
    return Response.json({ sets: sets.map(({ asins, ...rest }) => ({ ...rest, asinCount: asins.length })) });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách camp FL Asin.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const { teamId } = dataScope(await authorize(request, "read", "ppc"));
    const body = (await readJsonBody(request, 200_000)) as { keys?: unknown };
    const keys = new Set(Array.isArray(body.keys) ? body.keys.map(String) : []);
    const asins = new Set<string>();
    for (const set of await listFlAsinSets(teamId)) if (keys.has(set.key)) set.asins.forEach((a) => asins.add(a));
    return Response.json({ asins: [...asins] });
  } catch (error) {
    return routeErrorResponse(error, "Không lấy được ASIN.", 500);
  }
}
