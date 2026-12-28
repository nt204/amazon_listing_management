// Tìm các ngách (lượt quét mới nhất) có chứa một ASIN cụ thể để lọc nhanh từ màn Khám phá ngách.
// ?month=YYYY-MM — tìm trong bản chụp cuối tháng đó.
import { NextResponse } from "next/server";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import { dataScope, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import { latestCompletedRunIds } from "@/lib/niche-research/watch-store";
import { parseSnapshotMonth, pastCutoff } from "@/lib/niche-research/snapshot-month";

export const runtime = "nodejs";

const ASIN_RE = /^(?=.*\d)[A-Z0-9]{10}$/;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const url = new URL(request.url);
    const asin = (url.searchParams.get("asin") ?? "").trim().toUpperCase();
    if (!ASIN_RE.test(asin)) {
      return NextResponse.json({ asin, runIds: [] });
    }
    const runIds = await latestCompletedRunIds(scope.teamId, pastCutoff(parseSnapshotMonth(url.searchParams.get("month"))));
    if (!runIds.length) {
      return NextResponse.json({ asin, runIds: [] });
    }
    const sql = await getDatabaseClient();
    const rows = await sql<Array<{ run_id: string }>>`
      SELECT DISTINCT run_id
      FROM niche_research_items
      WHERE run_id = ANY(${runIds}::uuid[])
        AND UPPER(asin) = ${asin}
        AND COALESCE(data->>'offTopic', 'false') <> 'true'
    `;
    return NextResponse.json({ asin, runIds: rows.map((r) => r.run_id) });
  } catch (error) {
    return routeErrorResponse(error, "Không tìm được ngách theo ASIN.", 500);
  }
}
