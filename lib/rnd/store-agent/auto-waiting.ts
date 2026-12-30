// Ý AI thêm đang có trên app, và team đã chọn bao nhiêu. Dùng ở web và ở máy chạy.
import type { Sql } from "postgres";
import type { AppReport } from "./app-report";
import { choicesOf, loadDecisions } from "./history";

export async function tipCounts(sql: Sql, storeId: string): Promise<{ tips: number; approved: number; rejected: number }> {
  const [row] = await sql<{ tips: AppReport["ideas"] | null }[]>`
    SELECT jsonb_agg(jsonb_build_object('niche', i->'niche', 'phoi', i->'phoi', 'direction', i->'direction', 'tipAt', i->'tipAt')) AS tips
    FROM (SELECT data FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1) r, jsonb_array_elements(r.data->'ideas') i WHERE i->>'tip' = 'true'`;
  const tips = row?.tips ?? [], choices = tips.length ? choicesOf(tips, await loadDecisions(sql, storeId)) : [];
  return { tips: tips.length, approved: choices.filter((c) => c.status === "approved").length, rejected: choices.filter((c) => c.status === "rejected").length };
}
