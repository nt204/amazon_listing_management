// Đọc báo cáo R&D theo store (bảng rnd_store_reports; ghi bằng scripts/rnd-store.sh publish).
import "server-only";

import { getDatabaseClient } from "../../db";
import type { AppReport } from "./app-report";

export interface ReportStore { id: string; name: string; createdAt: string }

/** Store đã có báo cáo, mới nhất trước. */
export async function listReportStores(): Promise<ReportStore[]> {
  const sql = await getDatabaseClient();
  const rows = await sql<{ id: string; name: string; created_at: Date }[]>`
    SELECT s.id, s.name, max(r.created_at) AS created_at
    FROM rnd_store_reports r JOIN stores s ON s.id = r.store_id
    WHERE s.status = 'active' GROUP BY s.id, s.name ORDER BY max(r.created_at) DESC`;
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString() }));
}

export async function latestReport(storeId: string): Promise<AppReport | null> {
  const sql = await getDatabaseClient();
  const [row] = await sql<{ data: AppReport }[]>`
    SELECT data FROM rnd_store_reports WHERE store_id = ${storeId} ORDER BY created_at DESC LIMIT 1`;
  return row?.data ?? null;
}
