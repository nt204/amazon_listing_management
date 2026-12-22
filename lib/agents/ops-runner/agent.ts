import "server-only";

import { z } from "zod";
import type { AgentDefinition, AgentTool } from "@/lib/agent-core/types";
import type { AgentModule } from "@/lib/agents/types";
import {
  getOpsCrawlerStatus,
  proposeCancel,
  proposeCrawl,
  type OpsActor,
} from "@/lib/ops/crawl-proposals";

// Agent Vận hành (ops-runner): admin nhắn "tải kế toán BOZSPACER hôm qua", "tồn kho AWD store nào thiếu thì chạy bù"…
// Agent chỉ ĐỌC trạng thái và TẠO PHIẾU; không có tool nào chạy lệnh. Chạy thật khi admin bấm nút trên thẻ Lark
// (lib/ops/crawl-proposals.ts → handleOpsCrawlCardAction). Bản đầu: 4 loại crawl kế toán / tồn kho có sẵn, 1 ngày hoặc 1 tháng.

export interface OpsRunnerScope {
  actor: OpsActor;
  sessionId?: string;
  /** Phiếu agent đã tạo trong lượt này — router gửi thẻ xác nhận cho từng phiếu sau khi agent trả lời. */
  proposals: string[];
}

const CRAWLER_KEYS = ["accounting_daily", "accounting_monthly", "inventory_ledger", "awd_ledger"] as const;

const statusTool: AgentTool<OpsRunnerScope, Record<string, never>> = {
  name: "crawler_status",
  label: "Xem trạng thái crawler",
  description:
    "Trạng thái 4 crawler kế toán/tồn kho: Mac mini online không, lệnh đang chờ/chạy, lần chạy gần nhất, ngày dữ liệu mới nhất của từng store (dùng để tìm store còn thiếu). Gọi trước khi đề xuất lệnh.",
  permission: "read",
  input: z.object({}),
  async run() {
    return getOpsCrawlerStatus();
  },
};

const proposeCrawlTool: AgentTool<OpsRunnerScope, { crawler: (typeof CRAWLER_KEYS)[number]; store?: string | null; date?: string | null; mode?: "download_only" | "apply" | null }> = {
  name: "propose_crawl",
  label: "Tạo phiếu chạy crawl",
  description:
    "Tạo PHIẾU đề xuất chạy 1 crawler cho 1 store và 1 ngày (hoặc 1 tháng với accounting_monthly). Chưa chạy gì: người dùng phải bấm nút trên thẻ. " +
    "crawler: accounting_daily | accounting_monthly | inventory_ledger | awd_ledger. store: tên store, bỏ trống = tất cả store. " +
    "date: YYYY-MM-DD (accounting_monthly: YYYY-MM), bỏ trống = để crawler tự chọn ngày mặc định. " +
    "mode: download_only khi người dùng chỉ nói TẢI/DOWNLOAD file; apply khi nói rõ đồng bộ/nạp/cập nhật/tính lại; KHÔNG rõ thì bỏ trống (thẻ sẽ có 2 nút để người bấm chọn).",
  permission: "propose",
  input: z.object({
    crawler: z.enum(CRAWLER_KEYS),
    store: z.string().nullish(),
    date: z.string().nullish(),
    mode: z.enum(["download_only", "apply"]).nullish(),
  }),
  async run(input, ctx) {
    const result = await proposeCrawl(ctx.scope.actor, ctx.scope.sessionId, input);
    if (!result.ok) return { created: false, error: result.message };
    ctx.scope.proposals.push(result.proposalId);
    return {
      created: true,
      summary: result.summary,
      warnings: result.warnings,
      note: "Thẻ xác nhận sẽ hiện ngay dưới câu trả lời. CHƯA chạy gì: nhắc người dùng bấm nút Chạy trên thẻ.",
    };
  },
};

const proposeCancelTool: AgentTool<OpsRunnerScope, { crawler: (typeof CRAWLER_KEYS)[number] }> = {
  name: "propose_cancel",
  label: "Tạo phiếu hủy lệnh crawl",
  description: "Tạo PHIẾU đề xuất hủy lệnh đang chờ hoặc đang chạy của 1 crawler. Chưa hủy gì: người dùng phải bấm nút trên thẻ.",
  permission: "propose",
  input: z.object({ crawler: z.enum(CRAWLER_KEYS) }),
  async run(input, ctx) {
    const result = await proposeCancel(ctx.scope.actor, ctx.scope.sessionId, input.crawler);
    if (!result.ok) return { created: false, error: result.message };
    ctx.scope.proposals.push(result.proposalId);
    return { created: true, summary: result.summary, warnings: result.warnings, note: "Thẻ xác nhận sẽ hiện ngay dưới câu trả lời. CHƯA hủy gì." };
  },
};

const vnToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());

const definition: AgentDefinition<OpsRunnerScope> = {
  name: "ops-runner",
  title: "Agent Vận hành",
  envPrefix: "AGENT_OPS",
  defaultModel: "gemini-3.5-flash-lite",
  modelEnvFallback: { apiKey: ["LARK_AGENT_KEY"], baseURL: ["LARK_AGENT_BASE_URL"], model: ["LARK_AGENT_MODEL"] },
  allowedPermissions: ["read", "propose"],
  maxSteps: 5,
  temperature: 0.1,
  tools: [statusTool, proposeCrawlTool, proposeCancelTool] as AgentTool<OpsRunnerScope>[],
  // Model không được nói như thể đã chạy: chỉ người dùng bấm nút mới chạy.
  verifyAnswer(answer) {
    if (/(đã|đang)\s+(xếp|tạo|gửi|chạy|khởi động|hủy|huỷ)\s+(lệnh|crawl|crawler|việc)/i.test(answer)) {
      return "Bạn KHÔNG chạy được lệnh nào. Bạn chỉ tạo PHIẾU chờ xác nhận. Viết lại: nói rõ đã tạo phiếu và người dùng cần bấm nút Chạy trên thẻ bên dưới; tuyệt đối không nói đã chạy / đã xếp lệnh.";
    }
    return null;
  },
  instructions: () => `Bạn là Agent Vận hành của NCE Hub, chỉ làm việc với admin. Hôm nay là ${vnToday()} (giờ Việt Nam).
Việc của bạn: hiểu yêu cầu tải báo cáo / chạy crawler, kiểm tra trạng thái, rồi TẠO PHIẾU để admin bấm nút xác nhận.

Quy tắc bắt buộc:
- Bạn KHÔNG chạy được gì. Chỉ có 2 cách tác động: propose_crawl và propose_cancel đều chỉ TẠO PHIẾU. Người dùng bấm "Chạy" trên thẻ mới chạy. Không bao giờ nói "đã chạy / đã xếp lệnh".
- Luôn gọi crawler_status trước khi tạo phiếu (kiểm tra Mac online, lệnh đang chạy, tên store đúng).
- Bốn loại crawl (khóa → việc):
  • accounting_daily: báo cáo kế toán hằng ngày (đơn hàng, ads, returns, phí…) theo ngày chốt sổ.
  • accounting_monthly: báo cáo kế toán THÁNG (date dạng YYYY-MM). Tải xong sẽ TÍNH LẠI và GHI ĐÈ số tháng đó và tháng trước → luôn nói rõ điều này khi đề xuất.
  • inventory_ledger: tồn kho FBA (Inventory Ledger).
  • awd_ledger: tồn kho kho AWD.
- Chế độ: "tải file / download" → mode=download_only (chỉ tải về máy Mac, KHÔNG nạp, KHÔNG đổi số liệu). "đồng bộ / nạp / cập nhật / tính lại / chạy crawl" → mode=apply. Mơ hồ → để trống mode, thẻ có 2 nút Chỉ tải về / Tải và nạp. Không bao giờ tự chọn apply khi người dùng chỉ nói tải. File tải về chưa nạp thì CHƯA hỗ trợ nạp sau từ agent.
- Đổi ngày tự nhiên ("hôm qua", "20/12") sang YYYY-MM-DD dựa vào ngày hôm nay. Không rõ ngày/store thì hỏi lại 1 câu ngắn, không đoán.
- Mỗi lượt chỉ tạo phiếu cho đúng việc người dùng nêu. Một phiếu = một store + một ngày (hoặc một tháng).
- CHƯA hỗ trợ: khoảng ngày / nhiều tháng cùng lúc ("từ đầu năm"), crawl PPC, đối soát shipment, báo cáo tiền về, đồng bộ Google Sheet, so sánh số mới với số cũ. Gặp các yêu cầu này: nói thẳng là chưa hỗ trợ, gợi ý làm từng tháng một nếu phù hợp, không tự ghép nhiều phiếu.
- "Store nào thiếu" → đọc latestDataByStore trong crawler_status, nêu store có ngày mới nhất cũ hơn các store khác, rồi hỏi có muốn tạo phiếu không (không tự tạo hàng loạt).
- Trả lời tiếng Việt, ngắn (tối đa 4 câu), xưng hô nhất quán, không nhắc tên bảng hay trường kỹ thuật.`,
};

export const opsRunnerAgent: AgentModule<OpsRunnerScope> = {
  definition,
  // Quyền thật: chỉ admin (kiểm ở createScope, router và nút bấm). Không theo quyền tính năng.
  accessNote: "Chỉ admin, bấm nút xác nhận trên thẻ Lark mới chạy",
  summary: "Chạy, hủy crawler",
  channels: ["lark"],
  rateLimitPerMinute: 10,
  dailyTokens: { perUser: 500_000, total: 2_000_000 },
  async createScope(actor) {
    if (actor.role !== "admin") throw new Error("Agent Vận hành chỉ dành cho admin.");
    return {
      actor: { teamId: actor.teamId, userId: actor.userId, displayName: actor.displayName || actor.userId },
      proposals: [],
    };
  },
};
