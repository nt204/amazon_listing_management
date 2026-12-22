import type { z } from "zod";
import type { RequestActor, SystemFeature } from "@/lib/auth";
import type { DailyTokenLimits } from "@/lib/agent-core/budget";
import type { AgentDefinition } from "@/lib/agent-core/types";

/**
 * Một agent "cắm" vào hệ thống: định nghĩa (prompt + tool) + cách dựng phạm vi dữ liệu từ phân quyền
 * + quyền tính năng cần có + bối cảnh màn hình nhận từ giao diện. Đăng ký ở lib/agents/registry.ts là
 * dùng được ngay qua /api/agents/<name> và khung chat chung (components/agents/agent-chat-panel.tsx).
 */
export interface AgentModule<Scope, Context = unknown> {
  definition: AgentDefinition<Scope>;
  /** Agent làm việc gì, 1 dòng — hiện ở Cài đặt → AI Agent. */
  summary?: string;
  /** Tính năng người dùng phải được cấp (lib/auth.ts). Bỏ trống khi quyền tùy bối cảnh (xem featureFor). */
  feature?: SystemFeature;
  /**
   * Quyền tính năng theo bối cảnh của lượt hỏi (vd agent Hướng dẫn: màn PPC cần "ppc", màn Mockup cần "mockups").
   * null = không đòi tính năng riêng. Có hàm này thì dùng thay `feature`.
   */
  featureFor?(context: Context | null): SystemFeature | null;
  /** Trường bối cảnh tách lịch sử chat (vd "screen": mỗi màn một lịch sử). Web gửi kèm ?<trường>=… khi tải lịch sử. */
  historyKey?: string;
  rateLimitPerMinute: number;
  /** Trần token mỗi ngày (lib/agent-core/budget.ts); ghi đè bằng <envPrefix>_DAILY_TOKENS_PER_USER / _TOTAL. */
  dailyTokens?: DailyTokenLimits;
  /** Kênh được dùng; bỏ trống = mọi kênh. Agent chỉ có "lark" không mở qua /api/agents trên web. */
  channels?: Array<"web" | "lark">;
  /** Ghi chú phân quyền riêng hiện ở Cài đặt → AI Agent (khi quyền không theo `feature`). */
  accessNote?: string;
  /** Dựng phạm vi dữ liệu MỖI LƯỢT từ phân quyền hiện tại của người hỏi (không cache quyền). */
  createScope(actor: RequestActor, context?: Context | null): Promise<Scope>;
  contextSchema?: z.ZodType<Context>;
  formatContext?(context: Context): string;
  /** Nhãn ngắn của bối cảnh (vd "Profit · 01/11–18/11 · Tất cả store"): tên cuộc chat + nhãn trên câu hỏi. */
  describeContext?(context: Context): string | null;
  /** Gợi ý câu hỏi tiếp theo dưới câu trả lời (theo bối cảnh + tool agent đã dùng). */
  followUps?(context: Context | null, toolsUsed: string[]): string[];
}

/** Tính năng cần có cho 1 lượt với bối cảnh này (null = chỉ cần đăng nhập). */
export function requiredFeature<Scope, Context>(agentModule: AgentModule<Scope, Context>, context: Context | null): SystemFeature | null {
  return agentModule.featureFor ? agentModule.featureFor(context) : (agentModule.feature ?? null);
}
