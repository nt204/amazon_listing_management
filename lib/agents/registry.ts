import "server-only";

import type { AgentModule } from "@/lib/agents/types";
import { accountingReconciliationAgent } from "@/lib/agents/accounting-reconciliation/agent";
import { businessAnalystAgent } from "@/lib/agents/business-analyst/agent";
import { guideAgent } from "@/lib/agents/guide/agent";
import { opsRunnerAgent } from "@/lib/agents/ops-runner/agent";
import { ppcAgent } from "@/lib/agents/ppc/agent";

// Danh sách agent của hệ thống. Thêm agent mới (tồn kho, listing…): tạo thư mục lib/agents/<tên>/
// gồm tools.ts + agent.ts rồi đăng ký ở đây. Agent tổng sau này cũng đọc danh sách này để giao việc.
export type AnyAgentModule = AgentModule<unknown, unknown>;

export const AGENT_MODULES: Record<string, AnyAgentModule> = {
  [accountingReconciliationAgent.definition.name]: accountingReconciliationAgent,
  [businessAnalystAgent.definition.name]: businessAnalystAgent as AnyAgentModule,
  [ppcAgent.definition.name]: ppcAgent as AnyAgentModule,
  [guideAgent.definition.name]: guideAgent as AnyAgentModule,
  [opsRunnerAgent.definition.name]: opsRunnerAgent as AnyAgentModule,
};

export function getAgentModule(name: string): AnyAgentModule | null {
  return Object.prototype.hasOwnProperty.call(AGENT_MODULES, name) ? AGENT_MODULES[name] : null;
}
