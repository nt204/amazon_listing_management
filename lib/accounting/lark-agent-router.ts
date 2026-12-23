import "server-only";

import { revalidateSessionActor, type RequestActor, type SystemFeature } from "@/lib/auth";
import { getDatabaseClient } from "@/lib/db";
import { saveConversationTurn } from "@/lib/accounting/lark-conversation-memory";
import { sendLarkCardNotification, sendLarkTextNotification } from "@/lib/lark-notifications";
import { limitAccountingScope } from "@/lib/agents/accounting-reconciliation/store-limit";
import type { AccountingRunScope } from "@/lib/agents/accounting-reconciliation/tools";
import { getAgentModule, type AnyAgentModule } from "@/lib/agents/registry";
import { requiredFeature } from "@/lib/agents/types";
import { GUIDE_AGENT_NAME } from "@/lib/agents/guide/agent";
import { GUIDE_SCREENS } from "@/lib/agents/guide/screens";
import { isGuideScreenId } from "@/lib/agents/guide/types";
import { getAgentSettings } from "@/lib/agents/settings";
import { AgentBudgetError } from "@/lib/agent-core/budget";
import { executeAgentTurn } from "@/lib/agents/run";
import type { OpsRunnerScope } from "@/lib/agents/ops-runner/agent";
import { sendProposalCards } from "@/lib/ops/crawl-proposals";
import { classifyLarkMessage, isShortFollowUp, type LarkRoute } from "@/lib/agents/router";
import { TOUR_MARKER } from "@/lib/guide/types";
import type { ChatTurn } from "@/lib/agent-core/types";
import type { BusinessAnalystScope } from "@/lib/agents/business-analyst/agent";
import type { PpcAgentScope } from "@/lib/agents/ppc/agent";
import type { PpcStoreAccessStore } from "@/lib/ppc/store-user-access";

const businessAnalystName = "business-analyst";
const ppcAgentName = "ppc";

// GĐ1: nối bot Lark Report Hub vào lõi agent chung (lib/agent-core + lib/agents).
// Câu "cách dùng" → agent Hướng dẫn; câu giải thích / đối soát số → agent kế toán; câu PPC → agent PPC; còn lại → agent Điều phối.
// Bật ở Cài đặt → AI Agent (bảng agent_settings); chưa chỉnh thì theo LARK_AGENT_ROUTER: off (mặc định) | admin | all.
// Agent chuyên môn lỗi / quá giờ → chuyển sang agent Điều phối; Điều phối lỗi → báo người hỏi thử lại.

const FOLLOW_UP_WINDOW_MINUTES = 15;
const TURN_TIMEOUT_MS = 120_000;
const BUSY_REPLY = "AI đang bận, chưa trả lời được câu này. Bạn hỏi lại sau ít phút nhé.";

type Recipient = { receiveId: string; receiveIdType: string; replyToMessageId?: string };

export type RoutedReply = { replyText: string; toolsUsed: string[]; larkSent: boolean; larkDetail?: unknown };

/** Lượt trước trong cùng cuộc chat Lark (≤ 15 phút) do agent mới trả lời → câu nối tiếp ngắn đi theo agent đó. */
async function previousLarkAgent(actor: RequestActor, sessionId: string) {
  const sql = await getDatabaseClient();
  const rows = await sql<Array<{ agent: string; screen: string | null }>>`
    SELECT agent, context->>'screen' AS screen FROM agent_runs
    WHERE team_id = ${actor.teamId} AND actor_id = ${actor.userId} AND session_id = ${sessionId}
      AND channel = 'lark' AND status = 'done'
      AND created_at > NOW() - ${FOLLOW_UP_WINDOW_MINUTES} * INTERVAL '1 minute'
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

function routeFromAgent(previous: { agent: string; screen: string | null }): LarkRoute | null {
  if (previous.agent === "accounting-reconciliation") return { kind: "accounting", agent: "accounting-reconciliation", reason: "nối tiếp lượt trước" };
  if (previous.agent === "ops-runner") return { kind: "ops", agent: "ops-runner", reason: "nối tiếp lượt trước" };
  if (previous.agent === ppcAgentName) return { kind: "ppc", agent: "ppc", reason: "nối tiếp lượt trước" };
  if (previous.agent === GUIDE_AGENT_NAME) {
    return { kind: "guide", agent: "guide", screen: isGuideScreenId(previous.screen) ? previous.screen : null, reason: "nối tiếp lượt trước" };
  }
  return null;
}

/** Phân loại câu hỏi; câu ngắn nối tiếp ("còn LIMIMA thì sao") đi theo agent của lượt trước. */
async function resolveLarkRoute(message: string, actor: RequestActor, sessionId: string): Promise<LarkRoute> {
  const route = classifyLarkMessage(message);
  if (route.kind !== "legacy" || !isShortFollowUp(message)) return route;
  const previous = await previousLarkAgent(actor, sessionId).catch(() => null);
  return (previous && routeFromAgent(previous)) || route;
}

function withLarkStoreLimit(agentModule: AnyAgentModule, larkStoreNames: string[]): AnyAgentModule {
  return {
    ...agentModule,
    async createScope(actor) {
      return limitAccountingScope((await agentModule.createScope(actor)) as AccountingRunScope, larkStoreNames);
    },
  };
}

function larkAnswerText(route: LarkRoute, answer: string) {
  if (route.kind !== "guide") return answer.trim();
  // Mã [[tour:…]] chỉ chạy trên web (tự bấm trên màn hình) → trên Lark bỏ mã, nhắc mở trợ lý trên web.
  const hadTour = /\[\[tour:(?!none)[a-z0-9-]+\]\]/.test(answer);
  const text = answer.replace(TOUR_MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
  return hadTour ? `${text}\n\n👉 Muốn xem làm mẫu từng bước: mở màn đó trên NCE Hub, bấm trợ lý hướng dẫn và hỏi lại.` : text;
}

function answerCard(title: string, text: string) {
  return {
    schema: "2.0",
    config: { width_mode: "fill" },
    header: { template: "indigo", title: { tag: "plain_text", content: title } },
    body: {
      elements: [
        { tag: "markdown", content: text },
        { tag: "hr" },
        { tag: "markdown", content: "<font color='grey'>AI Agent (bản mới, thử nghiệm) · số liệu lấy trực tiếp từ NCE Hub</font>" },
      ],
    },
  };
}

/**
 * Thử trả lời bằng agent mới. Trả null khi câu này để agent Điều phối xử lý (tắt cờ, không phải admin, phân loại "legacy",
 * thiếu quyền tính năng, hoặc agent mới lỗi).
 */
export async function tryAgentCoreRoute(input: {
  message: string;
  sessionId?: string;
  teamId: string;
  actorId: string;
  /** Store được tích "Hỏi đáp" của người hỏi (đã tra ở bot cũ). Rỗng → không trả lời số liệu. */
  larkStoreNames: string[];
  recipient: Recipient | null;
  sendToLark: boolean;
}): Promise<RoutedReply | null> {
  // Bật / tắt và phạm vi do admin chỉnh ở Cài đặt → AI Agent (chưa chỉnh thì theo LARK_AGENT_ROUTER).
  const settings = await getAgentSettings().catch(() => null);
  const mode = settings?.larkRouter.mode ?? "off";
  if (mode === "off") return null;

  const actor = await revalidateSessionActor({
    teamId: input.teamId,
    userId: input.actorId,
    displayName: "",
    role: "editor",
    ruleProfile: "",
  }).catch(() => null);
  if (!actor) return null;
  if (mode === "admin" && actor.role !== "admin") return null;

  const sessionId = input.sessionId || `lark:${actor.userId}`;
  const route = await resolveLarkRoute(input.message, actor, sessionId);
  // Câu PPC cần thẻ xác nhận nên đi cùng đường với agent Điều phối (tryBusinessAgentTurn).
  if (route.kind === "legacy" || route.kind === "ppc") return null;

  const registered = getAgentModule(route.agent);
  if (!registered) return null;
  if (settings?.larkDisabled.includes(route.agent)) return null;
  // Agent Vận hành ra lệnh crawl: chỉ admin (người khác: agent Điều phối trả lời).
  if (route.kind === "ops" && actor.role !== "admin") return null;
  // Quyền tính năng (Listing / PPC / Kế toán…) tính lại mỗi lượt từ tài khoản, giống web.
  const context = route.kind === "guide" ? { screen: route.screen ?? undefined } : undefined;
  const feature = requiredFeature(registered, context ?? null);
  if (feature && !(actor.allowedFeatures || []).includes(feature as SystemFeature)) return null;
  // Agent đọc số liệu chỉ được chạy khi có store Hỏi đáp; agent hướng dẫn không đọc dữ liệu kinh doanh.
  if (route.kind === "accounting" && input.larkStoreNames.length === 0) return null;
  // Agent Vận hành: giữ lại phạm vi lượt này để biết agent đã tạo những phiếu nào (gửi thẻ xác nhận sau câu trả lời).
  let opsScope: OpsRunnerScope | null = null;
  const agentModule = route.kind === "accounting"
    ? withLarkStoreLimit(registered, input.larkStoreNames)
    : route.kind === "ops"
      ? ({
        ...registered,
        async createScope(actorArg, contextArg) {
          const scope = (await registered.createScope(actorArg, contextArg)) as OpsRunnerScope;
          scope.sessionId = sessionId;
          opsScope = scope;
          return scope;
        },
      } satisfies AnyAgentModule)
      : registered;

  try {
    const result = await executeAgentTurn({
      agentModule,
      actor,
      message: input.message,
      sessionId,
      context,
      channel: "lark",
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
      emit: () => undefined,
    });
    const replyText = larkAnswerText(route, result.answer);
    if (!replyText) return null;

    let larkSent = false;
    let larkDetail: unknown = { status: "not_sent", route };
    if (input.sendToLark && input.recipient) {
      const cardTitle = route.kind === "guide" && route.screen ? GUIDE_SCREENS[route.screen].title : agentModule.definition.title;
      const card = answerCard(`AI Agent · ${cardTitle}`, replyText);
      try {
        const sent = await sendLarkCardNotification(card, input.recipient);
        larkSent = sent.sent;
        if (!sent.sent) throw new Error(sent.reason || "Lark not configured");
        larkDetail = { status: "sent_card", route, runId: result.runId };
      } catch (error) {
        const sent = await sendLarkTextNotification(replyText, input.recipient);
        larkSent = sent.sent;
        larkDetail = { status: sent.sent ? "sent_text_fallback" : "failed", route, runId: result.runId, cardError: String(error) };
      }
    }
    // Thẻ xác nhận cho phiếu agent Vận hành vừa tạo (nút bấm mới là thứ chạy lệnh, không phải câu trả lời của model).
    const proposalIds = (opsScope as OpsRunnerScope | null)?.proposals ?? [];
    if (proposalIds.length && input.sendToLark && input.recipient) {
      await sendProposalCards(proposalIds, input.recipient);
    }
    // Ghi vào lịch sử chung của cuộc chat: câu sau đi agent Điều phối vẫn hiểu ngữ cảnh.
    if (input.sessionId) await saveConversationTurn(input.sessionId, input.message, replyText).catch(() => undefined);
    return { replyText, toolsUsed: [`agent:${route.agent}`, ...result.toolsUsed], larkSent, larkDetail };
  } catch (error) {
    // Hết hạn mức: báo thẳng, không chuyển sang agent khác (sẽ thành lách trần).
    if (error instanceof AgentBudgetError) {
      const sent = input.sendToLark && input.recipient ? await sendLarkTextNotification(error.message, input.recipient) : { sent: false };
      return { replyText: error.message, toolsUsed: [], larkSent: sent.sent, larkDetail: { status: "budget", route } };
    }
    console.error(`[LarkAgentRouter] ${route.agent} lỗi, chuyển agent Điều phối:`, error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Câu PPC → agent PPC; các câu còn lại (số liệu, tồn kho, KPI, nhiều mảng) → agent Điều phối (business-analyst). Đang tắt, chưa mở cho
 * người này, hết hạn mức hoặc lỗi → trả câu báo, không chạy AI nào ngoài lõi. Lịch sử: dùng lịch sử chung của cuộc chat (Redis), gồm cả lượt agent khác.
 */
export async function tryBusinessAgentTurn(input: {
  message: string;
  sessionId?: string;
  teamId: string;
  actorId: string;
  allowedStores: PpcStoreAccessStore[];
  history: ChatTurn[];
  channel: "lark" | "web";
}): Promise<{ answer: string; toolsUsed: string[]; runId: string } | { unavailable: string }> {
  const settings = await getAgentSettings().catch(() => null);
  const mode = settings?.larkRouter.mode ?? "off";
  const turnedOff = { unavailable: "Admin đang tắt phần hỏi đáp này trên Lark. Bạn xem số liệu trên NCE Hub nhé." };
  if (mode === "off") return turnedOff;
  const actor = await revalidateSessionActor({
    teamId: input.teamId,
    userId: input.actorId,
    displayName: "",
    role: "editor",
    ruleProfile: "",
  }).catch(() => null);
  if (!actor) return { unavailable: "Tài khoản của bạn không còn hiệu lực trên NCE Hub." };
  if (mode === "admin" && actor.role !== "admin") return { unavailable: "Phần hỏi đáp trên Lark hiện chỉ mở cho admin." };

  const route = await resolveLarkRoute(input.message, actor, input.sessionId || `lark:${actor.userId}`);
  const agentName = route.kind === "ppc" ? ppcAgentName : businessAnalystName;
  if (settings?.larkDisabled.includes(agentName)) return turnedOff;
  const registered = getAgentModule(agentName);
  if (!registered) return { unavailable: BUSY_REPLY };
  // Phạm vi lượt này: đúng store bot cũ đã tra cho người hỏi + phiên chat (giữ yêu cầu chờ xác nhận).
  const agentModule: AnyAgentModule = {
    ...registered,
    async createScope() {
      const base = {
        allowedStores: input.allowedStores,
        actor: { teamId: actor.teamId, actorId: actor.userId },
        sessionId: input.sessionId,
        turn: { skuInsightCalls: 0 },
      };
      // Quyền "Hỏi đáp" của store cho xem cả doanh thu / lãi, giống agent Điều phối.
      if (agentName === ppcAgentName) return { ...base, mode: "lark", canSeeProfit: true } satisfies PpcAgentScope;
      return {
        ...base,
        requester: actor,
        delegation: { count: 0 },
        // Admin tắt agent Kế toán / PPC trên Lark thì agent điều phối cũng không gọi được.
        disabledAgents: settings?.larkDisabled ?? [],
      } satisfies BusinessAnalystScope;
    },
  };
  try {
    const result = await executeAgentTurn({
      agentModule,
      actor,
      message: input.message,
      sessionId: input.sessionId || `lark:${actor.userId}`,
      channel: input.channel,
      history: input.history,
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
      emit: () => undefined,
    });
    return { answer: result.answer, toolsUsed: result.toolsUsed, runId: result.runId };
  } catch (error) {
    if (error instanceof AgentBudgetError) return { unavailable: error.message };
    console.error(`[LarkAgentRouter] ${agentName} lỗi:`, error instanceof Error ? error.message : error);
    return { unavailable: BUSY_REPLY };
  }
}
