import "server-only";

import { z } from "zod";
import type { AgentTool } from "@/lib/agent-core/types";
import { filterAccessibleStores, getAccountingAccess, storeChannelsFor } from "@/lib/accounting/access";
import { listStores } from "@/lib/accounting/accounting-db";
import { getDatabaseClient } from "@/lib/db";
import type { RequestActor } from "@/lib/auth";
import type { GuideScope } from "@/lib/agents/guide/types";
import { ACC_DASHBOARD_KNOWLEDGE } from "@/lib/agents/guide/knowledge/acc-dashboard";
import { AUTO_MOCKUP_KNOWLEDGE } from "@/lib/agents/guide/knowledge/auto-mockup";
import { LISTING_KNOWLEDGE } from "@/lib/agents/guide/knowledge/listing";
import { NICHE_RESEARCH_KNOWLEDGE } from "@/lib/agents/guide/knowledge/niche-research";
import { PPC_AUTOBID_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-autobid";
import { PPC_MANUAL_BID_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-manualbid";
import { PPC_NEGATIVE_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-negative";
import { PPC_NEW_CAMP_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-newcamp";
import { PPC_SALE_KW_KNOWLEDGE } from "@/lib/agents/guide/knowledge/ppc-salekw";

const KNOWLEDGE_INDEX: Array<{ screen: string; title: string; keywords: string[]; body: string }> = [
  { screen: "acc-dashboard", title: "Kế toán (Dashboard, KQKD, Inventory, Import, KPI)", keywords: ["kế toán", "dashboard", "profit", "margin", "kqkd", "bảng mã", "basecost", "import", "tồn kho", "payout"], body: ACC_DASHBOARD_KNOWLEDGE },
  { screen: "ppc-autobid", title: "PPC Auto Bid", keywords: ["auto bid", "autobid", "luật bid", "đề xuất bid", "giảm bid"], body: PPC_AUTOBID_KNOWLEDGE },
  { screen: "ppc-manualbid", title: "PPC Manual Bid (Chỉnh bid tay)", keywords: ["bid tay", "manual bid", "chỉnh bid"], body: PPC_MANUAL_BID_KNOWLEDGE },
  { screen: "ppc-negative", title: "PPC Negative Keyword", keywords: ["negative", "phủ định", "từ khóa phủ định"], body: PPC_NEGATIVE_KNOWLEDGE },
  { screen: "ppc-salekw", title: "PPC Sale KW", keywords: ["sale kw", "scale kw", "camp sale"], body: PPC_SALE_KW_KNOWLEDGE },
  { screen: "ppc-newcamp", title: "PPC New Camp (Lên camp SKU mới)", keywords: ["new camp", "sku mới", "lên camp mới"], body: PPC_NEW_CAMP_KNOWLEDGE },
  { screen: "auto-mockup", title: "Auto Mockup", keywords: ["mockup", "preset", "ảnh sản phẩm"], body: AUTO_MOCKUP_KNOWLEDGE },
  { screen: "listing", title: "Tạo & Quản lý Listing", keywords: ["listing", "title", "bullet", "brand", "template"], body: LISTING_KNOWLEDGE },
  { screen: "niche-research", title: "Nghiên cứu ngách (Niche Research)", keywords: ["ngách", "niche", "new releases", "asin", "sellersprite", "helium10"], body: NICHE_RESEARCH_KNOWLEDGE },
];

const SCREEN_URLS: Record<string, { url: string; label: string }> = {
  "acc-dashboard": { url: "/?view=accounting", label: "Mở Dashboard Kế toán" },
  "acc-inventory": { url: "/?view=accounting&section=inventory", label: "Mở Tồn kho & Bảng mã" },
  "acc-kqkd": { url: "/?view=accounting&section=kqkd", label: "Mở Báo cáo KQKD tháng" },
  "acc-import": { url: "/?view=accounting&section=import", label: "Mở màn Đầu vào (Import)" },
  "acc-kpi": { url: "/?view=accounting&section=kpi", label: "Mở KPI kinh doanh" },
  "ppc-autobid": { url: "/ppc?tab=autobid", label: "Mở PPC Auto Bid" },
  "ppc-manualbid": { url: "/ppc?tab=manualbid", label: "Mở PPC Manual Bid" },
  "ppc-negative": { url: "/ppc?tab=negative", label: "Mở PPC Negative Keyword" },
  "ppc-salekw": { url: "/ppc?tab=salekw", label: "Mở PPC Sale KW" },
  "ppc-newcamp": { url: "/ppc?tab=newcamp", label: "Mở PPC New Camp" },
  "auto-mockup": { url: "/?view=auto-mockup", label: "Mở Auto Mockup" },
  listing: { url: "/?view=listing", label: "Mở Quản lý Listing" },
  "niche-research": { url: "/?view=niche-research", label: "Mở Nghiên cứu ngách" },
  fulfill: { url: "/fulfill", label: "Mở Fulfill" },
  kanban: { url: "/kanban", label: "Mở Kanban" },
};

export const diagnoseMyAccessAndStateTool: AgentTool<GuideScope, { focus?: string }> = {
  name: "diagnose_my_access_and_state",
  label: "Đang kiểm tra quyền & trạng thái hệ thống",
  description:
    "Kiểm tra quyền thực tế của người đang hỏi (role, tính năng được cấp, các store kế toán & kênh FBA/FBM được xem) và trạng thái các job chạy nền gần đây (crawler kế toán, import Excel, đồng bộ PPC). Dùng khi người dùng hỏi tại sao không thấy nút/tab, không thấy store, hoặc tại sao dữ liệu chưa cập nhật.",
  permission: "read",
  input: z.object({
    focus: z.string().max(80).optional().describe("Vấn đề cần kiểm tra: 'access', 'accounting', 'ppc', hoặc bỏ trống để kiểm tra tổng thể."),
  }),
  async run(_input, ctx) {
    const role = ctx.scope.role ?? ctx.actor.role;
    const allowedFeatures = ctx.scope.allowedFeatures ?? null;
    const actorLike: RequestActor = {
      teamId: ctx.actor.teamId,
      userId: ctx.actor.userId,
      displayName: ctx.actor.displayName,
      role,
      ruleProfile: "default",
      allowedFeatures: allowedFeatures ?? undefined,
    };

    const sql = await getDatabaseClient();
    const [accountingInfo, crawlerJobs, importJobs, ppcJobs] = await Promise.all([
      (async () => {
        try {
          const allStores = await listStores();
          const access = await getAccountingAccess(actorLike, allStores);
          const stores = filterAccessibleStores(access, allStores).map((s) => ({
            name: s.name,
            channels: storeChannelsFor(access, s.id),
          }));
          return { fullAccountingAccess: access.full, storeCount: stores.length, stores };
        } catch {
          return null;
        }
      })(),
      sql<Record<string, unknown>[]>`
        SELECT crawler, store_name, target_date::text, status, error_message, created_at::text
        FROM accounting_crawler_jobs
        WHERE created_at >= NOW() - INTERVAL '2 days'
        ORDER BY created_at DESC
        LIMIT 8
      `.catch(() => []),
      sql<Record<string, unknown>[]>`
        SELECT file_name, status, stage, error_message, created_at::text
        FROM accounting_import_jobs
        WHERE team_id = ${ctx.actor.teamId} AND created_at >= NOW() - INTERVAL '2 days'
        ORDER BY created_at DESC
        LIMIT 5
      `.catch(() => []),
      sql<Record<string, unknown>[]>`
        SELECT status, error_message, created_at::text
        FROM ppc_ingestion_jobs
        WHERE created_at >= NOW() - INTERVAL '2 days'
        ORDER BY created_at DESC
        LIMIT 5
      `.catch(() => []),
    ]);

    return {
      user: {
        displayName: ctx.actor.displayName,
        role,
        allowedFeatures: allowedFeatures ?? "Tất cả (theo role)",
      },
      accountingAccess: accountingInfo,
      recentJobs: {
        accountingCrawlers: crawlerJobs,
        accountingImports: importJobs,
        ppcIngestion: ppcJobs,
      },
    };
  },
};

export const searchHelpDocsTool: AgentTool<GuideScope, { query: string }> = {
  name: "search_help_docs",
  label: "Đang tìm trong tài liệu hướng dẫn",
  description:
    "Tìm kiếm nhanh trong toàn bộ tài liệu hướng dẫn của các màn hình NCE Hub (Kế toán, PPC, Mockup, Listing, Nghiên cứu ngách). Dùng khi chưa rõ người dùng đang hỏi về màn nào hoặc câu hỏi liên quan tới màn khác.",
  permission: "read",
  input: z.object({
    query: z.string().min(2).max(150).describe("Từ khóa cần tìm (tiếng Việt hoặc tên tính năng)."),
  }),
  async run({ query }) {
    const tokens = query
      .toLowerCase()
      .normalize("NFC")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = KNOWLEDGE_INDEX.map((doc) => {
      const hay = `${doc.title}\n${doc.keywords.join(" ")}\n${doc.body}`.toLowerCase().normalize("NFC");
      let score = 0;
      for (const tk of tokens) {
        if (doc.title.toLowerCase().includes(tk)) score += 4;
        if (doc.keywords.some((k) => k.includes(tk))) score += 3;
        if (hay.includes(tk)) score += 1;
      }
      const lines = doc.body.split("\n").filter((l) => l.trim());
      const matchedLines = lines.filter((l) => tokens.some((tk) => l.toLowerCase().normalize("NFC").includes(tk))).slice(0, 6);
      return {
        screen: doc.screen,
        title: doc.title,
        score,
        excerpts: matchedLines.length ? matchedLines : lines.slice(0, 4),
      };
    })
      .filter((d) => d.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return {
      query,
      matches: scored,
      availableScreens: KNOWLEDGE_INDEX.map((d) => ({ screen: d.screen, title: d.title })),
    };
  },
};

export const navigateToScreenTool: AgentTool<
  GuideScope,
  {
    target:
      | "acc-dashboard"
      | "acc-inventory"
      | "acc-kqkd"
      | "acc-import"
      | "acc-kpi"
      | "ppc-autobid"
      | "ppc-manualbid"
      | "ppc-negative"
      | "ppc-salekw"
      | "ppc-newcamp"
      | "auto-mockup"
      | "listing"
      | "niche-research"
      | "fulfill"
      | "kanban";
    customLabel?: string;
  }
> = {
  name: "navigate_to_screen",
  label: "Đang tạo link mở màn hình",
  description:
    "Tạo link Markdown bấm được để người dùng mở thẳng đúng màn hình trên NCE Hub (dùng khi cần điều hướng họ sang một màn khác).",
  permission: "read",
  input: z.object({
    target: z.enum([
      "acc-dashboard",
      "acc-inventory",
      "acc-kqkd",
      "acc-import",
      "acc-kpi",
      "ppc-autobid",
      "ppc-manualbid",
      "ppc-negative",
      "ppc-salekw",
      "ppc-newcamp",
      "auto-mockup",
      "listing",
      "niche-research",
      "fulfill",
      "kanban",
    ]),
    customLabel: z.string().max(80).optional(),
  }),
  async run({ target, customLabel }) {
    const entry = SCREEN_URLS[target];
    const label = customLabel?.trim() || entry.label;
    return {
      url: entry.url,
      markdownLink: `[${label}](${entry.url})`,
    };
  },
};

export const GUIDE_SHARED_TOOLS: AgentTool<GuideScope>[] = [
  diagnoseMyAccessAndStateTool as AgentTool<GuideScope>,
  searchHelpDocsTool as AgentTool<GuideScope>,
  navigateToScreenTool as AgentTool<GuideScope>,
];

