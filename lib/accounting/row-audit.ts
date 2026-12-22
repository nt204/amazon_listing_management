import "server-only";

import type { RequestActor } from "@/lib/auth";
import { getDatabaseClient, recordAuditEvent } from "@/lib/db";

export type AuditedAccountingTable =
  | "accounting_orders"
  | "accounting_ads"
  | "accounting_returns"
  | "accounting_service_fees";

type AccountingRow = Record<string, unknown>;

/** Số dòng tối đa trong 1 sự kiện: xoá hàng loạt thì chia nhiều sự kiện để metadata không quá lớn. */
const ROWS_PER_EVENT = 100;

async function readRows(table: AuditedAccountingTable, storeId: string, ids: string[]): Promise<AccountingRow[]> {
  if (!ids.length) return [];
  const sql = await getDatabaseClient();
  const rows = await sql<{ row: AccountingRow }[]>`
    SELECT to_jsonb(t) AS row FROM ${sql(table)} t WHERE t.store_id = ${storeId} AND t.id IN ${sql(ids)}
  `;
  return rows.map((r) => r.row);
}

/** Sửa 1 ô và ghi lại ai sửa, giá trị cũ, giá trị mới. */
export async function auditedCellUpdate(
  actor: RequestActor,
  table: AuditedAccountingTable,
  target: { storeId: string; id: string; field: string },
  update: () => Promise<unknown>,
) {
  const [before] = await readRows(table, target.storeId, [target.id]);
  await update();
  if (!before) return;
  const [after] = await readRows(table, target.storeId, [target.id]);
  await recordAuditEvent({ teamId: actor.teamId, actorId: actor.userId }, "accounting.row_updated", table, target.id, {
    storeId: target.storeId,
    field: target.field,
    before: before[target.field] ?? null,
    after: after?.[target.field] ?? null,
  });
}

/**
 * Xoá dòng (xoá hẳn khỏi bảng) và giữ nguyên nội dung dòng trong audit_events để khôi phục được.
 * Ghi nhật ký TRƯỚC khi xoá: ghi lỗi thì không xoá.
 */
export async function auditedRowDelete<T>(
  actor: RequestActor,
  table: AuditedAccountingTable,
  target: { storeId: string; ids: string[] },
  remove: () => Promise<T>,
): Promise<T> {
  const rows = await readRows(table, target.storeId, target.ids);
  for (let i = 0; i < rows.length; i += ROWS_PER_EVENT) {
    const chunk = rows.slice(i, i + ROWS_PER_EVENT);
    await recordAuditEvent(
      { teamId: actor.teamId, actorId: actor.userId },
      "accounting.rows_deleted",
      table,
      chunk.length === 1 ? String(chunk[0].id) : `${chunk.length} dòng`,
      { storeId: target.storeId, rows: chunk },
    );
  }
  return remove();
}
