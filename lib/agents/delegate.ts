import "server-only";

import { z } from "zod";
import type { RequestActor } from "@/lib/auth";
import type { AgentTool } from "@/lib/agent-core/types";
import { executeAgentTurn } from "@/lib/agents/run";
import { requiredFeature, type AgentModule } from "@/lib/agents/types";

// Agent điều phối gọi agent chuyên môn như một tool ("agents as tools"): agent con chạy trong ngữ cảnh riêng, chỉ trả
// câu trả lời cuối về; agent điều phối giữ hội thoại và viết câu trả lời cho người dùng.
// Các chốt nằm ở code, không dựa vào lời dặn:
//   - độ sâu 1: agent con không giao việc tiếp;
//   - tối đa MAX_DELEGATIONS lần mỗi lượt, mỗi lần có giới hạn thời gian;
//   - quyền dựng lại từ chính tài khoản người hỏi, thu hẹp thêm theo kênh (narrowScope), không bao giờ rộng hơn;
//   - agent con chỉ được dùng tool đọc;
//   - số trong câu trả lời của agent con phải khớp tool của nó, vì agent điều phối coi câu trả lời đó là nguồn số.

export const MAX_DELEGATIONS = 3;
const DEFAULT_TIMEOUT_MS = 70_000;
const MAX_CHILD_STEPS = 8;

/** Phạm vi của agent điều phối phải có: người hỏi đã xác thực + bộ đếm lần giao việc của lượt này. */
export interface DelegatingScope {
  requester: RequestActor;
  delegation: { count: number };
}

export interface DelegateInput {
  question: string;
  startDate?: string;
  endDate?: string;
  compareStartDate?: string;
  compareEndDate?: string;
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày phải dạng YYYY-MM-DD");

/** Kỳ xem đi thành trường riêng: hai agent so cùng một kỳ, không phụ thuộc agent con hiểu "tháng trước" thế nào. */
function withPeriod(input: DelegateInput) {
  if (!input.startDate || !input.endDate) return input.question;
  const compare = input.compareStartDate && input.compareEndDate
    ? `\nKỳ so sánh (dùng đúng các ngày này, không tự chọn kỳ khác): ${input.compareStartDate} đến ${input.compareEndDate}`
    : "";
  return `${input.question}\n\nKỳ xem: ${input.startDate} đến ${input.endDate}${compare}`;
}

export function delegateTool<Scope extends DelegatingScope, ChildScope>(options: {
  name: string;
  label: string;
  description: string;
  agentModule: AgentModule<ChildScope, unknown>;
  /** Thu hẹp phạm vi của agent con theo phạm vi lượt này (vd chỉ store được tích "Hỏi đáp"). */
  narrowScope(child: ChildScope, parent: Scope): ChildScope;
  timeoutMs?: number;
  /** false = không đòi quyền tính năng của agent con; chỉ dùng khi narrowScope đã giới hạn dữ liệu theo quyền của kênh. */
  requireFeature?: boolean;
  /** false = agent con tự có kỳ dữ liệu cố định, không cần điền ngày. */
  withPeriod?: boolean;
  /** Test truyền hàm chạy giả. */
  execute?: typeof executeAgentTurn;
}): AgentTool<Scope, DelegateInput> {
  const { agentModule } = options;
  const child = agentModule.definition;
  const question = z.string().trim().min(8).max(1_500).describe("Một câu hỏi trọn vẹn, đọc riêng vẫn hiểu: chỉ số, tên store, kênh FBA/FBM.");
  const periodInput = z.object({
    question,
    startDate: DATE.describe("Ngày đầu kỳ xem, YYYY-MM-DD (tháng này = ngày 01)"),
    endDate: DATE.describe("Ngày cuối kỳ xem, YYYY-MM-DD, không quá ngày mới nhất có dữ liệu"),
    compareStartDate: DATE.optional().describe("Bắt buộc khi hỏi tăng / giảm / so sánh. So với tháng trước = ngày 01 tháng trước"),
    compareEndDate: DATE.optional().describe("Đi cùng compareStartDate. So với tháng trước = cùng số ngày với kỳ xem"),
  });
  return {
    name: options.name,
    label: options.label,
    description: options.description,
    permission: "read",
    input: options.withPeriod === false ? z.object({ question }) : periodInput,
    async run(input, ctx) {
      if ((ctx.depth ?? 0) >= 1) throw new Error("Agent được giao việc không được giao tiếp cho agent khác.");
      const { requester, delegation } = ctx.scope;
      if (requester.userId !== ctx.actor.userId || requester.teamId !== ctx.actor.teamId) {
        throw new Error("Không xác định được người hỏi.");
      }
      const feature = options.requireFeature === false ? null : requiredFeature(agentModule, null);
      if (feature && !(requester.allowedFeatures ?? []).includes(feature)) {
        throw new Error("Người hỏi chưa được cấp quyền dùng phần này.");
      }
      // Tăng trước khi chờ: các lần gọi song song trong cùng một bước cũng bị đếm.
      if (delegation.count >= MAX_DELEGATIONS) {
        throw new Error(`Đã hỏi agent khác ${MAX_DELEGATIONS} lần trong lượt này. Trả lời bằng dữ liệu đang có.`);
      }
      delegation.count += 1;

      const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const childModule: AgentModule<ChildScope, unknown> = {
        ...agentModule,
        definition: {
          ...child,
          allowedPermissions: ["read"],
          maxSteps: Math.min(child.maxSteps ?? MAX_CHILD_STEPS, MAX_CHILD_STEPS),
          grounding: () => "enforce",
        },
        async createScope(actor, context) {
          return options.narrowScope(await agentModule.createScope(actor, context), ctx.scope);
        },
      };
      try {
        const result = await (options.execute ?? executeAgentTurn)({
          agentModule: childModule as AgentModule<unknown, unknown>,
          actor: requester,
          message: withPeriod(input),
          sessionId: `delegate:${ctx.runId}`,
          channel: ctx.channel === "eval" ? "eval" : "delegate",
          parent: { runId: ctx.runId, rootAgent: ctx.agentName ?? "", depth: (ctx.depth ?? 0) + 1 },
          history: [],
          signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
          // Chỉ chuyển tiếp "đang làm gì"; chữ và câu trả lời của agent con không được lẫn vào khung chat.
          emit: (event) => {
            if (event.type === "tool") ctx.emit(event);
          },
        });
        return { answered_by: child.title, answer: result.answer, checked_with_tools: result.toolsUsed.length > 0 };
      } catch (error) {
        if (timeout.aborted) throw new Error(`${child.title} trả lời quá lâu. Trả lời bằng dữ liệu đang có và nói rõ phần nào chưa kiểm được.`);
        console.error(`[delegate] ${child.name}:`, error instanceof Error ? error.message : error);
        throw new Error(`${child.title} đang lỗi. Trả lời bằng dữ liệu đang có và nói rõ phần nào chưa kiểm được.`);
      }
    },
  };
}
