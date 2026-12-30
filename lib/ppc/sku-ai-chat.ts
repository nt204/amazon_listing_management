import "server-only";

import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsBase,
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

import type { DataScope } from "@/lib/db";
import {
  buildSkuSnapshot,
  loadBidHistory,
  loadTargetViews,
  MIN_CLICKS_FOR_NEGATIVE,
  querySearchTerms,
  resolveSkuChatScope,
  snapshotForAi,
  targetForAi,
  type SearchTermFilter,
  type SkuChatScope,
  type SkuRules,
} from "./sku-ai-chat-data";
import {
  analyzeProfit,
  comparePeers,
  findKeywordOpportunities,
  loadCompetitors,
  loadKeywordSeason,
  loadStockAndSeason,
  runScenario,
} from "./sku-insight-data";
import { checkAdvice, parseAdvice, rewriteRequest, visiblePart, warningNote, type AdviceFacts } from "./sku-advice-check";
import type { ScaleContext } from "./sku-campaign-judge";
import { parseScenario } from "./sku-insight-calc";
import { calculate, parseGoal, planGoal, type GoalFacts } from "./sku-goal";
import {
  addSkuNote,
  appendThreadMessage,
  deleteSkuNote,
  listSkuNotes,
  listThreadMessages,
  type SkuNote,
  type SkuNoteBaseline,
  type SkuNoteKind,
  type SkuThread,
} from "./sku-ai-chat-memory";
import { buildSkuChatSystemPrompt, type SkuChatGoal } from "./sku-ai-chat-skill";

// Câu vừa so nhóm vừa thử kịch bản cần nhiều vòng tra hơn; vòng cuối luôn dành để trả lời.
const MAX_STEPS = 7;
// Bình thường model ra chữ sau 3–16s; im quá 25s coi như nghẽn: chuyển sang model dự phòng thay vì thử lại cùng model.
const MODEL_TIMEOUT_MS = 25_000;
/** Trần cho một lượt gọi, kể cả khi model vẫn nhỏ giọt. Model chính hết giờ sớm hơn để còn kịp chuyển sang dự phòng. */
const MODEL_TOTAL_MS = 45_000;
const RETRY_TOTAL_MS = 90_000;
const MAX_HISTORY_MESSAGES = 12;
// Đo trên cheapkey (30/12/2026, 1 SKU × 2 câu): claude-haiku-5-5 rẻ hơn claude-sonnet-4-6 khoảng 25 lần, tính đúng, 7–20s.
// gpt-5.4-mini cộng gộp hai kịch bản thành một và có lần treo quá 150s nên không dùng.
const DEFAULT_MODEL = "claude-haiku-5-5";
const DEFAULT_FALLBACK_MODEL = "claude-sonnet-5-6";
const DEFAULT_BASE_URL = "https://cheapkeyai.shop/v1";

export type SkuChatEvent =
  | { type: "status"; text: string }
  | { type: "tool"; name: string; label: string }
  /** Chữ AI đang viết (stream). Bị hủy bởi "tool" (AI đổi ý đi tra thêm) hoặc thay bằng "answer". */
  | { type: "delta"; text: string }
  /** Bỏ phần chữ đang viết: chuyển sang model dự phòng, hoặc AI phải viết lại sau khi đối chiếu số. */
  | { type: "reset" }
  | { type: "notes"; notes: SkuNote[] }
  | { type: "answer"; text: string; toolsUsed: string[]; model: string }
  | { type: "error"; error: string };

// ---------------- Tools (luôn khóa trong store + SKU đang mở) ----------------

const TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "getSearchTerms",
      description: "Danh sách search term của SKU. filter: 'waste' = nhiều click 0 đơn (đốt tiền), 'converting' = có đơn (ứng viên harvest/Sale KW), 'top_spend' = chi nhiều nhất. Có thể lọc theo một phần tên campaign.",
      parameters: {
        type: "object",
        properties: {
          filter: { type: "string", enum: ["waste", "converting", "top_spend"] },
          campaignContains: { type: "string", description: "Một phần tên campaign để lọc (tùy chọn)." },
          days: { type: "number", enum: [7, 14, 30], description: "Cửa sổ ngày tính tới ngày report mới nhất, mặc định 30." },
          minClicks: { type: "number", description: "Ngưỡng click tối thiểu cho filter waste (mặc định 15, không cắt mẫu quá nhỏ)." },
          limit: { type: "number", description: "Số dòng, mặc định 15, tối đa 40." },
        },
        required: ["filter"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getCampaignTargets",
      description: "Mọi target/keyword trong một campaign của SKU (30 ngày), kể cả camp Auto và target không cần đổi bid: click, đơn, lãi sau ads, bid, trần, việc nên làm (action) và bid mới.",
      parameters: {
        type: "object",
        properties: {
          campaignContains: { type: "string", description: "Một phần tên campaign (bắt buộc)." },
          limit: { type: "number", description: "Số target, mặc định 20, tối đa 50." },
        },
        required: ["campaignContains"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getBidRecommendations",
      description: "Các target đang bật cần tăng / giảm bid hoặc tắt, kèm bid mới và lý do do code chấm, sắp theo spend.",
      parameters: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["ALL", "INCREASE", "DECREASE", "PAUSE"] },
          campaignContains: { type: "string" },
          limit: { type: "number", description: "Mặc định 15, tối đa 40." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getBidHistory",
      description: "Lịch sử chỉnh bid của SKU hoặc của một keyword cụ thể, kèm kết quả (Tốt / Xấu / Trung tính).",
      parameters: {
        type: "object",
        properties: {
          keyword: { type: "string", description: "Keyword/target cụ thể (tùy chọn)." },
          limit: { type: "number", description: "Mặc định 10, tối đa 20." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analyzeProfit",
      description: "Tách lãi của SKU theo từng khoản (giá, giá vốn, phí Amazon, thuế, khuyến mãi, trả hàng, ads), tính trên mỗi cái, và lãi tăng / giảm vì khoản nào so với kỳ liền trước. Snapshot đã có sẵn kỳ 14 ngày; dùng tool khi cần kỳ khác.",
      parameters: { type: "object", properties: { days: { type: "number", enum: [7, 30, 60, 90], description: "Độ dài kỳ, mặc định 30." } } },
    },
  },
  {
    type: "function",
    function: {
      name: "simulateScenario",
      description: "Thử kịch bản trên số 30 ngày gần nhất: đổi giá bán, CPC, click, CVR, giá vốn thì lãi, ACOS hòa vốn, Max Bid ra sao và cần bán tối thiểu bao nhiêu để không kém lãi hiện tại. BẮT BUỘC gọi trước khi nêu số tiền ước tính cho một thay đổi. Không tự đoán khách phản ứng thế nào khi đổi giá.",
      parameters: {
        type: "object",
        properties: {
          priceChange: { type: "number", description: "Tăng / giảm giá bán bao nhiêu $, ví dụ 2 hoặc -1.5 (không phải giá mới)." },
          newBaseCost: { type: "number", description: "Giá vốn mới mỗi cái ($)." },
          cpcChangePct: { type: "number", description: "% đổi CPC, -15 = giảm 15%." },
          clicksChangePct: { type: "number", description: "% đổi số click ads." },
          cvrChangePct: { type: "number", description: "% đổi CVR của ads." },
          organicUnitsChangePct: { type: "number", description: "% đổi số bán không từ ads." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "planGoal",
      description: "BẮT BUỘC gọi khi người dùng đưa mục tiêu bằng số (ACOS muốn đạt, số cái muốn bán, thời hạn). Tính ngược: mỗi đơn được chi bao nhiêu, CPC hoặc CVR phải về mức nào, tổng tiền ads, lãi, số ngày, thiếu bao nhiêu hàng, mục tiêu có thực tế không.",
      parameters: {
        type: "object",
        properties: {
          acosPct: { type: "number", description: "ACOS mục tiêu, 30 = 30%." },
          units: { type: "number", description: "Số cái muốn bán thêm." },
          days: { type: "number", description: "Thời hạn tính bằng ngày. Bỏ trống nếu người dùng không nói, không tự đoán." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculate",
      description: "Máy tính. Dùng khi cần một con số chưa có sẵn (cộng, trừ, chia trung bình, nhân theo số ngày). Số đầu vào phải lấy từ dữ liệu hoặc từ người dùng. Gộp mọi phép tính vào một lần gọi; phép sau dùng được kết quả phép trước.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string", description: "Số này là gì." },
                expression: { type: "string", description: "Ví dụ (14.57 - 8.4) * 200. Chỉ số, + - * / và ngoặc." },
              },
              required: ["label", "expression"],
            },
          },
        },
        required: ["items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "comparePeers",
      description: "So SKU với SKU khác trong cùng store, cùng phôi hoặc cùng ngách (30 ngày): CTR, CVR, CPC, giá, lãi mỗi cái, và các SKU lãi nhất nhóm. Snapshot đã có sẵn nhóm cùng phôi; dùng tool để so theo ngách hoặc xem nhiều SKU hơn.",
      parameters: {
        type: "object",
        properties: {
          groupBy: { type: "string", enum: ["productType", "niche"], description: "productType = cùng phôi, niche = cùng ngách." },
          limit: { type: "number", description: "Số SKU trả về, mặc định 5, tối đa 10." },
        },
        required: ["groupBy"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "findKeywordOpportunities",
      description: "Cơ hội từ khóa, ghép search term với hạng tự nhiên và lượt tìm Helium 10: grow = đang ra đơn có lãi, đáng đẩy; testLowerBid = hạng tự nhiên đã top 10, thử giảm bid; untapped = đã có hạng 11–50 mà chưa có click ads.",
      parameters: { type: "object", properties: { limit: { type: "number", description: "Số từ mỗi nhóm, mặc định 8, tối đa 15." } } },
    },
  },
  {
    type: "function",
    function: {
      name: "getStockAndSeason",
      description: "Tồn kho chi tiết (số ngày còn bán, hàng đang về, tuổi hàng, phí nếu giữ thêm 90 ngày), số bán từng tháng 13 tháng và lượt tìm theo tháng của từ khóa chính. Dùng khi hỏi về mùa vụ, hết hàng, nên đẩy hay xả.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "getCompetitors",
      description: "Đối thủ trên Amazon từ lượt Nghiên cứu ngách đã quét: giá, đánh giá, số review, số bán ước tính. Dùng khi hỏi về giá, vì sao CVR thấp, hoặc so với thị trường.",
      parameters: { type: "object", properties: { keyword: { type: "string", description: "Từ khóa tiếng Anh của ngách, ví dụ 'fishing'. Bỏ trống = ngách trong Bảng mã." } } },
    },
  },
  {
    type: "function",
    function: {
      name: "saveSkuNote",
      description: "Ghi nhớ lâu dài cho SKU (cả team cùng thấy, các lần chat sau AI đọc lại). Chỉ dùng cho thông tin KHÔNG có trong dữ liệu: bối cảnh (sắp tăng giá, đổi listing, hết hàng dự kiến), quyết định đã chốt, kế hoạch kèm mốc thời gian. KHÔNG lưu số liệu có sẵn trong hệ thống.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["FACT", "DECISION", "PLAN"], description: "FACT = bối cảnh, DECISION = quyết định đã chốt, PLAN = kế hoạch có mốc thời gian." },
          note: { type: "string", description: "Một câu ngắn, rõ, có ngày tháng nếu liên quan thời gian." },
        },
        required: ["kind", "note"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "deleteSkuNote",
      description: "Xóa một ghi nhớ đã lỗi thời hoặc người dùng yêu cầu bỏ (theo id trong danh sách ghi nhớ).",
      parameters: {
        type: "object",
        properties: { noteId: { type: "number" } },
        required: ["noteId"],
      },
    },
  },
];

const TOOL_LABELS: Record<string, string> = {
  getSearchTerms: "Đang xem search term",
  getCampaignTargets: "Đang xem target trong campaign",
  getBidRecommendations: "Đang xem đề xuất bid",
  getBidHistory: "Đang xem lịch sử chỉnh bid",
  analyzeProfit: "Đang tách các khoản lãi",
  simulateScenario: "Đang thử kịch bản",
  planGoal: "Đang tính ngược từ mục tiêu",
  calculate: "Đang tính",
  comparePeers: "Đang so với SKU cùng loại",
  findKeywordOpportunities: "Đang tìm cơ hội từ khóa",
  getStockAndSeason: "Đang xem tồn kho và mùa vụ",
  getCompetitors: "Đang xem đối thủ",
  saveSkuNote: "Đang ghi nhớ",
  deleteSkuNote: "Đang xóa ghi nhớ",
};

function clampLimit(value: unknown, fallback: number, max: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.floor(n)) : fallback;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function toolGetSearchTerms(ctx: SkuChatScope, args: Record<string, unknown>, rules: SkuRules) {
  return querySearchTerms(ctx, {
    filter: (["waste", "converting", "top_spend"].includes(String(args.filter)) ? args.filter : "top_spend") as SearchTermFilter,
    days: [7, 14, 30].includes(Number(args.days)) ? Number(args.days) : 30,
    campaignContains: text(args.campaignContains),
    minClicks: clampLimit(args.minClicks, MIN_CLICKS_FOR_NEGATIVE, 1000),
    limit: clampLimit(args.limit, 15, 40),
  }, rules);
}

async function toolGetCampaignTargets(tc: ToolContext, args: Record<string, unknown>) {
  const campaign = text(args.campaignContains).toLowerCase();
  if (!campaign) return { error: "Cần campaignContains." };
  const loaded = await loadTargetViews(tc.ctx, tc.rules, tc.scaleContext);
  if (!loaded) return { hasData: false, message: "Store chưa có báo cáo campaign 30 ngày." };
  const targets = loaded.targets.filter((t) => t.campaign.toLowerCase().includes(campaign));
  return {
    windowDays: 30,
    reportEnd: loaded.reportEnd,
    campaigns: [...new Set(targets.map((t) => t.campaign))].slice(0, 20),
    total: targets.length,
    targets: targets.slice(0, clampLimit(args.limit, 20, 50)).map(targetForAi),
  };
}

async function toolGetBidRecommendations(tc: ToolContext, args: Record<string, unknown>) {
  const wanted = ({ INCREASE: "TĂNG", DECREASE: "GIẢM", PAUSE: "TẮT" } as Record<string, string>)[String(args.type || "ALL")];
  const campaign = text(args.campaignContains).toLowerCase();
  const loaded = await loadTargetViews(tc.ctx, tc.rules, tc.scaleContext);
  if (!loaded) return { hasData: false, message: "Store chưa có báo cáo campaign 30 ngày." };
  const items = loaded.targets
    .filter((t) => (wanted ? t.action === wanted : ["TĂNG", "GIẢM", "TẮT"].includes(t.action)))
    .filter((t) => !campaign || t.campaign.toLowerCase().includes(campaign));
  return {
    windowDays: 30,
    reportEnd: loaded.reportEnd,
    total: items.length,
    items: items.slice(0, clampLimit(args.limit, 15, 40)).map(targetForAi),
  };
}

interface ToolContext {
  goalFacts: GoalFacts;
  /** Mọi chữ AI đã được đọc tới lúc này. */
  sourceText: () => string;
  /** Tiền ads mỗi đơn ở ACOS mục tiêu, khác mức hòa vốn; để bắt lỗi gọi nhầm. */
  goalSpendPerOrder: number | null;
  ctx: SkuChatScope;
  thread: SkuThread;
  rules: SkuRules;
  scaleContext: ScaleContext;
  notesChanged: boolean;
  /** Số kế toán hiện tại, lưu kèm quyết định / kế hoạch. */
  baseline: SkuNoteBaseline | null;
}

async function executeTool(tc: ToolContext, name: string, rawArgs: string): Promise<string> {
  try {
    const args = JSON.parse(rawArgs || "{}") as Record<string, unknown>;
    switch (name) {
      case "getSearchTerms":
        return JSON.stringify(await toolGetSearchTerms(tc.ctx, args, tc.rules));
      case "getCampaignTargets":
        return JSON.stringify(await toolGetCampaignTargets(tc, args));
      case "getBidRecommendations":
        return JSON.stringify(await toolGetBidRecommendations(tc, args));
      case "getBidHistory":
        return JSON.stringify(await loadBidHistory(tc.ctx, {
          keyword: text(args.keyword) || undefined,
          limit: clampLimit(args.limit, 10, 20),
        }));
      case "analyzeProfit":
        return JSON.stringify(await analyzeProfit(tc.ctx, [7, 30, 60, 90].includes(Number(args.days)) ? Number(args.days) : 30));
      case "simulateScenario": {
        const input = parseScenario(args);
        return JSON.stringify("error" in input ? input : await runScenario(tc.ctx, input));
      }
      case "planGoal": {
        const goal = parseGoal(args);
        if ("error" in goal) return JSON.stringify(goal);
        const plan = planGoal(goal, tc.goalFacts);
        if (plan.hasData && goal.acosPct) tc.goalSpendPerOrder = plan.perOrder.adSpendAtTarget;
        return JSON.stringify(plan);
      }
      case "calculate":
        return JSON.stringify(calculate(args, tc.sourceText()));
      case "comparePeers":
        return JSON.stringify(await comparePeers(tc.ctx, args.groupBy === "niche" ? "niche" : "productType", clampLimit(args.limit, 5, 10)));
      case "findKeywordOpportunities":
        return JSON.stringify(await findKeywordOpportunities(tc.ctx, clampLimit(args.limit, 8, 15)));
      case "getStockAndSeason": {
        const [stock, keywordVolumeByMonth] = await Promise.all([loadStockAndSeason(tc.ctx), loadKeywordSeason(tc.ctx)]);
        return JSON.stringify(stock ? { ...stock, keywordVolumeByMonth } : { hasData: false, message: "Store này chưa nối với Kế toán." });
      }
      case "getCompetitors":
        return JSON.stringify(await loadCompetitors(tc.ctx, text(args.keyword)));
      case "saveSkuNote": {
        const kind = (["FACT", "DECISION", "PLAN"].includes(String(args.kind)) ? args.kind : "FACT") as SkuNoteKind;
        const note = text(args.note).slice(0, 500);
        if (!note) return JSON.stringify({ error: "Ghi nhớ trống." });
        const saved = await addSkuNote(tc.thread, kind, note, kind === "FACT" ? null : tc.baseline);
        tc.notesChanged = true;
        return JSON.stringify({ saved: true, id: saved.id });
      }
      case "deleteSkuNote": {
        const deleted = await deleteSkuNote(tc.thread, Number(args.noteId));
        if (deleted) tc.notesChanged = true;
        return JSON.stringify({ deleted });
      }
      default:
        return JSON.stringify({ error: `Không có tool ${name}.` });
    }
  } catch (err) {
    return JSON.stringify({ error: err instanceof Error ? err.message : "Lỗi chạy tool." });
  }
}

/** Chỉ dùng chung API key với các tính năng AI khác; model và base URL cấu hình riêng. */
function resolveModelConfig() {
  const apiKey = (process.env.SKU_AI_CHAT_API_KEY
    || process.env.PPC_AI_REVIEWER_API_KEY
    || process.env.CHEAPKEYAI_TEXT_API_KEY
    || process.env.CHEAPKEYAI_API_KEY
    || "").trim();
  const baseURL = (process.env.SKU_AI_CHAT_BASE_URL || DEFAULT_BASE_URL).trim();
  const model = (process.env.SKU_AI_CHAT_MODEL || DEFAULT_MODEL).trim();
  const fallbackModel = (process.env.SKU_AI_CHAT_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL).trim();
  if (!apiKey) throw new Error("Chưa cấu hình API key cho AI chat SKU (SKU_AI_CHAT_API_KEY) trong .env");
  return { apiKey, baseURL, model, fallbackModel };
}

/**
 * Gọi model dạng stream: chữ được đẩy ra ngay qua onText, tool call được ghép lại từ các mảnh.
 */
async function streamCompletion(
  client: OpenAI,
  params: Pick<ChatCompletionCreateParamsBase, "model" | "messages" | "tools" | "tool_choice">,
  signal: AbortSignal | undefined,
  onText: (text: string) => void,
  totalMs: number,
): Promise<{ content: string; toolCalls: ChatCompletionMessageFunctionToolCall[] }> {
  // timeout của SDK chỉ tính tới lúc server bắt đầu trả lời, nên tự ngắt khi stream im giữa chừng.
  // Cổng có thể gửi mẩu rỗng để giữ kết nối: chỉ chữ, suy nghĩ hoặc tool call mới tính là có tiến triển.
  const stop = new AbortController();
  let onStop: (error: Error) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { onStop = reject; });
  stopped.catch(() => {});
  const giveUp = (seconds: number) => {
    onStop(new Error(`Model không trả lời xong sau ${seconds} giây.`));
    stop.abort();
  };
  let idleTimer = setTimeout(() => giveUp(MODEL_TIMEOUT_MS / 1000), MODEL_TIMEOUT_MS);
  const totalTimer = setTimeout(() => giveUp(totalMs / 1000), totalMs);
  const read = async () => {
    const stream = await client.chat.completions.create(
      { ...params, stream: true },
      { signal: signal ? AbortSignal.any([signal, stop.signal]) : stop.signal },
    );
    return readStream(stream, (text) => { if (!stop.signal.aborted) onText(text); }, () => {
      clearTimeout(idleTimer);
      if (!stop.signal.aborted) idleTimer = setTimeout(() => giveUp(MODEL_TIMEOUT_MS / 1000), MODEL_TIMEOUT_MS);
    });
  };
  try {
    return await Promise.race([read(), stopped]);
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

export async function readStream(
  stream: AsyncIterable<ChatCompletionChunk>,
  onText: (text: string) => void,
  onProgress: () => void,
): Promise<{ content: string; toolCalls: ChatCompletionMessageFunctionToolCall[] }> {
  let content = "";
  const calls: Array<{ id: string; name: string; arguments: string }> = [];
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta;
    if (!delta) continue;
    if (delta.content || delta.tool_calls?.length || (delta as { reasoning_content?: string }).reasoning_content) onProgress();
    if (delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta.tool_calls || []) {
      const call = (calls[part.index] ||= { id: "", name: "", arguments: "" });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.name += part.function.name;
      if (part.function?.arguments) call.arguments += part.function.arguments;
    }
  }
  return {
    content,
    toolCalls: calls.filter(Boolean).map((call) => ({
      id: call.id,
      type: "function" as const,
      function: { name: call.name, arguments: call.arguments },
    })),
  };
}

export async function resolveSkuThread(scope: DataScope, storeId: string, sku: string): Promise<SkuThread> {
  const ctx = await resolveSkuChatScope(scope, storeId, sku);
  return { scope, storeId: ctx.storeId, sku: ctx.sku };
}

export async function loadSkuChatState(scope: DataScope, storeId: string, sku: string) {
  const thread = await resolveSkuThread(scope, storeId, sku);
  const [messages, notes] = await Promise.all([listThreadMessages(thread), listSkuNotes(thread)]);
  return { thread, messages, notes };
}

export async function runSkuAiChat(
  input: { scope: DataScope; storeId: string; sku: string; goal: SkuChatGoal; message: string },
  emit: (event: SkuChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { apiKey, baseURL, model: primaryModel, fallbackModel } = resolveModelConfig();
  let model = primaryModel;
  const ctx = await resolveSkuChatScope(input.scope, input.storeId, input.sku);
  const thread: SkuThread = { scope: input.scope, storeId: ctx.storeId, sku: ctx.sku };

  emit({ type: "status", text: "Đang tổng hợp dữ liệu SKU…" });
  const [snapshot, history, notes] = await Promise.all([
    buildSkuSnapshot(ctx),
    listThreadMessages(thread, MAX_HISTORY_MESSAGES),
    listSkuNotes(thread),
  ]);
  // Lưu câu hỏi trước khi gọi AI để không mất nếu AI lỗi giữa chừng.
  await appendThreadMessage(thread, { role: "user", content: input.message, goal: input.goal });

  const now = snapshot.accounting?.current;
  const baseline: SkuNoteBaseline | null = snapshot.accounting && now ? {
    asOf: snapshot.accounting.dataAsOf,
    days: snapshot.accounting.period.days,
    revenue: now.revenue,
    units: now.units,
    adsSpend: now.adsSpend,
    profit: now.profit,
  } : null;

  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: buildSkuChatSystemPrompt(input.goal, snapshotForAi(snapshot), notes, baseline) },
    ...history.map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }) as ChatCompletionMessageParam),
    { role: "user", content: input.message },
  ];

  const client = new OpenAI({ apiKey, baseURL, timeout: MODEL_TIMEOUT_MS, maxRetries: 0 });
  const sourceText = () => messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  const stock = snapshot.stockAndSeason;
  const toolContext: ToolContext = {
    goalFacts: {
      windowDays: 30,
      ppc: snapshot.ppc30d,
      profitBeforeAds: snapshot.judgeBy.profitBeforeAds,
      unitsPerDayAll: stock?.pace.perDay30 ?? null,
      stockUnits: stock?.stock ? stock.stock.onHandEstimate : null,
      scaleContext: snapshot.scaleContext,
      families: snapshot.campaigns?.byFamily ?? [],
    },
    sourceText,
    goalSpendPerOrder: null,
    ctx,
    thread,
    rules: snapshot.judgeBy,
    scaleContext: snapshot.scaleContext,
    notesChanged: false,
    baseline,
  };
  const toolsUsed: string[] = [];
  emit({ type: "status", text: "AI đang phân tích…" });

  /** Gọi model, chỉ đẩy ra phần người dùng được đọc (không đẩy phần thẻ). Lỗi thì đổi model. */
  const ask = async (allowTools: boolean) => {
    const call = (useModel: string, totalMs: number) => {
      let raw = "";
      let shown = 0;
      return streamCompletion(
        client,
        { model: useModel, messages, ...(allowTools ? { tools: TOOLS, tool_choice: "auto" as const } : {}) },
        signal,
        (text) => {
          raw += text;
          const visible = visiblePart(raw);
          if (visible.length > shown) emit({ type: "delta", text: visible.slice(shown) });
          shown = Math.max(shown, visible.length);
        },
        totalMs,
      );
    };
    // Cổng nghẽn theo từng lượt gọi, có lúc cả hai model cùng im: đổi model, vẫn lỗi thì quay lại model đầu.
    const order = [model, model === fallbackModel ? primaryModel : fallbackModel, model];
    for (let i = 0; ; i++) {
      model = order[i];
      try {
        return await call(model, i === 0 ? MODEL_TOTAL_MS : RETRY_TOTAL_MS);
      } catch (error) {
        if (signal?.aborted || i === order.length - 1) throw error;
        console.warn(`[SKU AI Chat] ${model} lỗi, chuyển sang ${order[i + 1]}:`, error instanceof Error ? error.message : error);
        // Có thể đã viết dở: bỏ phần dở.
        emit({ type: "reset" });
        emit({ type: "status", text: "AI đang phản hồi chậm, thử lại bằng model khác…" });
      }
    }
  };

  /** Đối chiếu đề xuất với số thật; sai thì cho AI viết lại một lần, vẫn sai thì ghi cảnh báo dưới câu trả lời. */
  const verified = async (raw: string): Promise<string> => {
    const facts: AdviceFacts = {
      index: snapshot.adviceIndex, scaleContext: snapshot.scaleContext, newCampaigns: snapshot.newCampaigns,
      maxBid: snapshot.judgeBy.maxBid, goal: input.goal,
      sourceText: sourceText(),
      goalSpendPerOrder: toolContext.goalSpendPerOrder,
      profitBeforeAds: snapshot.judgeBy.profitBeforeAds,
    };
    const hardCount = (list: ReturnType<typeof checkAdvice>) => list.filter((i) => i.hard).length;
    let best = raw;
    let issues = checkAdvice(raw, facts);
    if (issues.length) {
      console.warn(`[SKU AI Chat] ${ctx.sku} ${model} phải viết lại:`, issues.map((i) => `${i.lesson}: ${i.text}`).join(" | "));
      // Lưu cùng danh sách tool để sau này đếm được bài học nào AI hay vi phạm.
      toolsUsed.push(...new Set(issues.map((i) => `sua:${i.lesson}`)));
      emit({ type: "reset" });
      emit({ type: "status", text: "Đang đối chiếu đề xuất với số liệu và viết lại…" });
      messages.push({ role: "assistant", content: raw }, { role: "user", content: rewriteRequest(issues) });
      try {
        const second = (await ask(false)).content;
        const left = checkAdvice(second, facts);
        if (parseAdvice(second).text && hardCount(left) <= hardCount(issues)) {
          best = second;
          issues = left;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn("[SKU AI Chat] Không viết lại được:", error instanceof Error ? error.message : error);
      }
      if (hardCount(issues)) console.warn(`[SKU AI Chat] ${ctx.sku} vẫn còn sai:`, issues.map((i) => i.text).join(" | "));
    }
    const { text: answer } = parseAdvice(best);
    return answer ? answer + warningNote(issues) : "";
  };

  // Vòng cuối không gửi tools để model buộc phải trả lời.
  for (let step = 0; step < MAX_STEPS; step++) {
    const { content, toolCalls } = await ask(step < MAX_STEPS - 1);

    if (toolCalls.length === 0) {
      // Báo thiếu dữ liệu do code ghi, không trông vào AI tự nhắc.
      const missing = snapshot.failedSources.length
        ? `**Lưu ý:** chưa tải được ${snapshot.failedSources.join(", ")}, nhận xét dưới đây thiếu phần này. Bạn hỏi lại sau ít phút.\n\n`
        : "";
      const answer = missing + ((await verified(content)) || "AI chưa đưa ra được câu trả lời.");
      await appendThreadMessage(thread, { role: "assistant", content: answer, goal: input.goal, toolsUsed, model });
      if (toolContext.notesChanged) emit({ type: "notes", notes: await listSkuNotes(thread) });
      emit({ type: "answer", text: answer, toolsUsed, model });
      return;
    }

    messages.push({ role: "assistant", content: content || null, tool_calls: toolCalls });
    for (const call of toolCalls) {
      toolsUsed.push(call.function.name);
      emit({ type: "tool", name: call.function.name, label: TOOL_LABELS[call.function.name] || call.function.name });
    }
    const results: string[] = [];
    if (toolCalls.some((call) => call.function.name.endsWith("SkuNote"))) {
      // Tool ghi nhớ chạy tuần tự để giữ đúng thứ tự lưu / xóa.
      for (const call of toolCalls) results.push(await executeTool(toolContext, call.function.name, call.function.arguments));
    } else {
      results.push(...await Promise.all(
        toolCalls.map((call) => executeTool(toolContext, call.function.name, call.function.arguments)),
      ));
    }
    toolCalls.forEach((call, index) => {
      messages.push({ role: "tool", tool_call_id: call.id, content: results[index] });
    });
  }
  throw new Error("AI không hoàn tất được câu trả lời.");
}
