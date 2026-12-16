import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import type { GuideScope } from "@/lib/agents/guide/types";
import { getDatabaseClient } from "@/lib/db";
import { listPpcStores, listPpcSyncLogs } from "@/lib/ppc/repository";

export const getPpcSyncStatusTool: AgentTool<GuideScope, { limit?: number }> = {
  name: "get_ppc_sync_status",
  label: "Đang kiểm tra trạng thái đồng bộ dữ liệu PPC",
  description: "Đọc danh sách store PPC và nhật ký đồng bộ (sync) gần nhất: thời gian cập nhật, trạng thái, loại báo cáo, số dòng hoặc lỗi nếu có.",
  permission: "read",
  input: z.object({
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const scope = { teamId: ctx.actor.teamId, actorId: ctx.actor.userId };
    const [stores, logs] = await Promise.all([
      listPpcStores(scope),
      listPpcSyncLogs(scope, input.limit ?? 15),
    ]);
    return {
      stores: stores.map((s) => ({
        name: s.name,
        marketplace: s.marketplace,
      })),
      recentSyncs: logs,
    };
  },
};

export const getRecentPpcActionsTool: AgentTool<
  GuideScope,
  { storeName?: string; actionType?: string; limit?: number }
> = {
  name: "get_recent_ppc_actions",
  label: "Đang đọc lịch sử thao tác PPC gần đây",
  description: "Đọc các thao tác PPC (tăng/giảm bid, thêm negative, tạo camp...) gần đây trên hệ thống: store, SKU, keyword, chiến dịch, giá cũ/mới, trạng thái, người duyệt và thời điểm.",
  permission: "read",
  input: z.object({
    storeName: z.string().max(100).optional().describe("Lọc theo tên store PPC"),
    actionType: z.string().max(60).optional().describe("Lọc theo loại thao tác (vd bid, negative)"),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  async run(input, ctx) {
    const sql = await getDatabaseClient();
    const storeFilter = (input.storeName ?? "").trim().toLowerCase();
    const actionFilter = (input.actionType ?? "").trim().toLowerCase();
    const rows = await sql<{
      store_name: string | null;
      sku: string | null;
      campaign_name: string | null;
      target_keyword: string | null;
      match_type: string | null;
      action_type: string | null;
      old_value: string | null;
      final_value: string | null;
      status: string | null;
      approved_by: string | null;
      approved_at: Date | null;
    }[]>`
      SELECT s.name AS store_name, a.sku, a.campaign_name, a.target_keyword, a.match_type,
        a.action_type, a.old_value, a.final_value, a.status, a.approved_by, a.approved_at
      FROM ppc_actions a
      JOIN ppc_stores s ON s.id = a.store_id
      WHERE s.team_id = ${ctx.actor.teamId}
        ${storeFilter ? sql`AND lower(s.name) LIKE ${`%${storeFilter}%`}` : sql``}
        ${actionFilter ? sql`AND lower(COALESCE(a.action_type, '')) LIKE ${`%${actionFilter}%`}` : sql``}
      ORDER BY a.approved_at DESC NULLS LAST, a.id DESC
      LIMIT ${input.limit ?? 15}
    `;
    return {
      items: rows.map((r) => ({
        store: r.store_name,
        sku: r.sku,
        campaign: r.campaign_name,
        keyword: r.target_keyword,
        matchType: r.match_type,
        actionType: r.action_type,
        oldValue: r.old_value,
        finalValue: r.final_value,
        status: r.status,
        approvedBy: r.approved_by,
        approvedAt: r.approved_at?.toISOString() ?? null,
      })),
    };
  },
};

export const ppcSharedSupportTools: AgentTool<GuideScope>[] = [
  getPpcSyncStatusTool as AgentTool<GuideScope>,
  getRecentPpcActionsTool as AgentTool<GuideScope>,
];
