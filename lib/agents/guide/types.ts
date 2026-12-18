import { z } from "zod";
import type { SystemFeature } from "@/lib/auth";
import type { AgentContext, AgentTool } from "@/lib/agent-core/types";

// Agent Hướng dẫn (lib/agents/guide/agent.ts) là MỘT agent; mỗi màn là một "gói kiến thức" (GuideScreen) trong
// screens/: prompt + danh mục tour + kiểm câu trả lời riêng của màn đó. Agent chọn gói theo `screen` trong bối cảnh
// màn hình (web) hoặc theo bộ phân loại (Lark). Thêm màn mới: thêm 1 file screens/<id>.ts + đăng ký ở screens/index.ts.

export const GUIDE_SCREEN_IDS = [
  "ppc-autobid",
  "ppc-manualbid",
  "ppc-negative",
  "ppc-salekw",
  "ppc-newcamp",
  "auto-mockup",
  "listing",
  "acc-dashboard",
  "niche-research",
] as const;

export type GuideScreenId = (typeof GUIDE_SCREEN_IDS)[number];

export const isGuideScreenId = (value: unknown): value is GuideScreenId =>
  typeof value === "string" && (GUIDE_SCREEN_IDS as readonly string[]).includes(value);

/** Màn người hỏi đang đứng (null = chưa rõ màn, vd câu "làm sao dùng cái này" trên Lark). */
export type GuideScope = {
  screen: GuideScreenId | null;
  role?: string;
  allowedFeatures?: string[] | null;
};

/** Trí nhớ theo tài khoản + màn: các câu người này đã hỏi và hướng dẫn đã được gợi ý. */
export interface GuideMemory {
  questions: string[];
  tours: string[];
}

export const guideContextSchema = z
  .object({
    screen: z.enum(GUIDE_SCREEN_IDS).optional(),
    page: z.string().max(80).optional(),
    store: z.string().max(100).optional(),
    windowDays: z.number().int().min(1).max(3650).optional(),
    team: z.string().max(100).optional(),
    startDate: z.string().max(20).optional(),
    endDate: z.string().max(20).optional(),
  })
  .strict();

export type GuideContext = z.infer<typeof guideContextSchema>;

export interface GuideScreen {
  id: GuideScreenId;
  /** Tên đầy đủ hiện trên thẻ trả lời Lark / màn Cài đặt (vd "Trợ lý hướng dẫn Auto Bid"). */
  title: string;
  /** Quyền tính năng cần có để hỏi về màn này (lib/auth.ts). */
  feature: SystemFeature;
  /** Tool riêng của màn (vd Auto Bid đọc luật bid đang áp dụng). */
  tools?: AgentTool<GuideScope>[];
  prompt(ctx: AgentContext<GuideScope>, memory: GuideMemory): string;
  verifyAnswer(answer: string, toolsUsed: string[]): string | null;
  formatContext(ctx: GuideContext): string;
  followUps(ctx: GuideContext | null, toolsUsed: string[]): string[];
}
