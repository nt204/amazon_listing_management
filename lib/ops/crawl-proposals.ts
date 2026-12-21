import "server-only";

import { ApiError } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";
import {
  ACCOUNTING_CRAWLERS,
  cancelCrawlerJob,
  enqueueCrawlerJob,
  getCrawlerOverview,
  isAccountingCrawler,
  type AccountingCrawler,
} from "@/lib/accounting/crawler-jobs";
import { sendLarkCardNotification } from "@/lib/lark-notifications";
import { crawlWarnings, validateCrawlRequest, type CrawlMode, type CrawlRequestInput } from "@/lib/ops/crawl-validate";

// Phiếu đề xuất của agent Vận hành: agent chỉ TẠO phiếu (propose*), người dùng bấm nút trên thẻ Lark mới chạy.
// Xác nhận KHÔNG do model quyết: nút mang mã phiếu; ở đây kiểm đúng người tạo + admin + còn hạn + chưa dùng.

export const OPS_CRAWL_CONFIRM = "OPS_CRAWL_CONFIRM";
export const OPS_CRAWL_CANCEL = "OPS_CRAWL_CANCEL";
const PROPOSAL_TTL_MINUTES = 10;

type Payload =
  | { kind: "crawl"; crawler: AccountingCrawler; storeName: string | null; targetDate: string | null; mode: CrawlMode }
  | { kind: "cancel"; crawler: AccountingCrawler; jobId: string };

interface ProposalRow {
  id: string;
  team_id: string;
  actor_id: string;
  kind: "crawl" | "cancel";
  payload: Payload;
  summary: string;
  warnings: string[];
  status: "pending" | "confirmed" | "cancelled" | "failed";
  decided_by: string | null;
  result: { message?: string } | null;
  expires_at: string;
}

export interface OpsActor {
  teamId: string;
  userId: string;
  displayName: string;
}

const vnToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());

function describe(payload: Payload): string {
  if (payload.kind === "cancel") return `Hủy lệnh ${ACCOUNTING_CRAWLERS[payload.crawler].label}`;
  const meta = ACCOUNTING_CRAWLERS[payload.crawler];
  const date = payload.targetDate ?? "mặc định của crawler";
  return `${meta.label} · ${payload.storeName ?? "TẤT CẢ store"} · ${payload.crawler === "accounting_monthly" ? "tháng" : "ngày"} ${date}${payload.mode === "download_only" ? " · CHỈ TẢI VỀ" : payload.mode === "apply" ? " · tải và nạp" : ""}`;
}

async function insertProposal(actor: OpsActor, sessionId: string | undefined, payload: Payload, warnings: string[]) {
  const sql = await getDatabaseClient();
  const summary = describe(payload);
  const rows = await sql<Array<{ id: string }>>`
    INSERT INTO ops_crawl_proposals (team_id, actor_id, session_id, kind, payload, summary, warnings, expires_at)
    VALUES (${actor.teamId}, ${actor.userId}, ${sessionId ?? null}, ${payload.kind}, ${sql.json(payload as never)},
            ${summary}, ${sql.json(warnings as never)}, NOW() + ${PROPOSAL_TTL_MINUTES} * INTERVAL '1 minute')
    RETURNING id
  `;
  return { proposalId: rows[0].id, summary, warnings };
}

/** Trạng thái các crawler cho agent đọc (gọn: không đưa log dài). */
export async function getOpsCrawlerStatus() {
  const overview = await getCrawlerOverview();
  const online = overview.workers.filter((worker) => worker.online);
  return {
    macOnline: online.length > 0,
    macHosts: online.map((worker) => worker.worker_id),
    stores: overview.stores,
    crawlers: overview.crawlers.map((crawler) => ({
      crawler: crawler.key,
      label: crawler.label,
      schedule: crawler.schedule,
      activeJob: crawler.activeJob
        ? { id: crawler.activeJob.id, store: crawler.activeJob.store_name, date: crawler.activeJob.target_date, status: crawler.activeJob.status, step: crawler.activeJob.current_step }
        : null,
      lastJob: crawler.lastJob
        ? { store: crawler.lastJob.store_name, date: crawler.lastJob.target_date, status: crawler.lastJob.status, finishedAt: crawler.lastJob.completed_at, error: crawler.lastJob.error_message }
        : null,
      latestDataByStore: crawler.freshness.map((row) => ({ store: row.store, latest: row.latest })),
    })),
  };
}

export async function proposeCrawl(actor: OpsActor, sessionId: string | undefined, input: CrawlRequestInput) {
  const status = await getOpsCrawlerStatus();
  const checked = validateCrawlRequest(input, {
    crawlers: Object.keys(ACCOUNTING_CRAWLERS),
    stores: status.stores,
    today: vnToday(),
  });
  if (!checked.ok) return { ok: false as const, message: checked.message };
  const request = checked.value;
  if (!isAccountingCrawler(request.crawler)) return { ok: false as const, message: "Loại crawl không hợp lệ." };
  const active = status.crawlers.find((crawler) => crawler.crawler === request.crawler)?.activeJob;
  if (active) {
    return { ok: false as const, message: `${ACCOUNTING_CRAWLERS[request.crawler].label} đang có lệnh ${active.status === "RUNNING" ? "đang chạy" : "chờ chạy"}${active.store ? ` (${active.store})` : ""}. Chờ xong hoặc hủy lệnh đó trước.` };
  }
  const warnings = crawlWarnings(request);
  if (!status.macOnline) warnings.push("Máy Mac mini đang offline: lệnh sẽ chờ tới khi máy online.");
  const proposal = await insertProposal(actor, sessionId, {
    kind: "crawl", crawler: request.crawler, storeName: request.storeName, targetDate: request.targetDate, mode: request.mode,
  }, warnings);
  return { ok: true as const, ...proposal };
}

export async function proposeCancel(actor: OpsActor, sessionId: string | undefined, crawler: string) {
  if (!isAccountingCrawler(crawler)) return { ok: false as const, message: `Loại crawl "${crawler}" không có.` };
  const status = await getOpsCrawlerStatus();
  const active = status.crawlers.find((item) => item.crawler === crawler)?.activeJob;
  if (!active) return { ok: false as const, message: `${ACCOUNTING_CRAWLERS[crawler].label} không có lệnh nào đang chờ hoặc đang chạy.` };
  const warnings = active.status === "RUNNING" ? ["Lệnh đang chạy: máy Mac sẽ dừng ở nhịp heartbeat kế tiếp, file đã tải dở có thể bỏ lại."] : [];
  const proposal = await insertProposal(actor, sessionId, { kind: "cancel", crawler, jobId: active.id }, warnings);
  return { ok: true as const, ...proposal };
}

/* ------------------------------------------------------------------ */
/* Thẻ Lark                                                             */
/* ------------------------------------------------------------------ */

type CardState = { kind: "pending" } | { kind: "confirmed" | "cancelled" | "failed"; by?: string; note?: string };

export function buildProposalCard(proposal: { id: string; summary: string; warnings: string[]; kind: "crawl" | "cancel"; payload?: Payload }, state: CardState) {
  const ask = proposal.kind === "crawl" && proposal.payload?.kind === "crawl" && proposal.payload.mode === "ask";
  const btn = (content: string, type: string, value: Record<string, unknown>) => ({
    tag: "column", width: "weighted", weight: 1,
    elements: [{ tag: "button", type, width: "fill", text: { tag: "plain_text", content }, value }],
  });
  const pending = state.kind === "pending";
  const template = pending ? "orange" : state.kind === "confirmed" ? "green" : state.kind === "failed" ? "red" : "grey";
  const title = pending
    ? proposal.kind === "cancel" ? "🛑 Xác nhận hủy lệnh crawl" : "🕹️ Xác nhận chạy crawl"
    : state.kind === "confirmed" ? (proposal.kind === "cancel" ? "✅ Đã gửi yêu cầu hủy" : "✅ Đã xếp lệnh") : state.kind === "failed" ? "❌ Không chạy được" : "Đã bỏ phiếu";
  const elements: Array<Record<string, unknown>> = [
    { tag: "markdown", content: `**${proposal.summary}**` },
  ];
  if (proposal.warnings.length) {
    elements.push({ tag: "markdown", content: proposal.warnings.map((w) => `⚠️ ${w}`).join("\n") });
  }
  if (pending) {
    elements.push({ tag: "markdown", content: `<font color='grey'>Phiếu có hiệu lực ${PROPOSAL_TTL_MINUTES} phút, chỉ người yêu cầu (admin) bấm được.</font>` });
    elements.push({
      tag: "column_set",
      flex_mode: "none",
      columns: ask
        ? [
            btn("Chỉ tải về", "primary", { action: OPS_CRAWL_CONFIRM, proposalId: proposal.id, mode: "download_only" }),
            btn("Tải và nạp", "default", { action: OPS_CRAWL_CONFIRM, proposalId: proposal.id, mode: "apply" }),
            btn("Bỏ", "default", { action: OPS_CRAWL_CANCEL, proposalId: proposal.id }),
          ]
        : [
            btn(proposal.kind === "cancel" ? "Hủy lệnh" : "Chạy", "primary", { action: OPS_CRAWL_CONFIRM, proposalId: proposal.id }),
            btn("Bỏ", "default", { action: OPS_CRAWL_CANCEL, proposalId: proposal.id }),
          ],
    });
  } else {
    const detail = [state.by ? `Bởi **${state.by}**.` : "", state.note || ""].filter(Boolean).join(" ");
    if (detail) elements.push({ tag: "markdown", content: detail });
  }
  return {
    schema: "2.0",
    config: { width_mode: "fill", update_multi: true },
    header: { template, title: { tag: "plain_text", content: title } },
    body: { elements },
  };
}

async function loadProposal(id: string): Promise<ProposalRow | null> {
  const sql = await getDatabaseClient();
  const rows = await sql<ProposalRow[]>`
    SELECT id, team_id, actor_id, kind, payload, summary, warnings, status, decided_by, result, expires_at::text
    FROM ops_crawl_proposals WHERE id = ${id}::uuid LIMIT 1
  `;
  return rows[0] ?? null;
}

/** Gửi thẻ xác nhận cho các phiếu agent vừa tạo trong lượt này. */
export async function sendProposalCards(ids: string[], recipient: { receiveId: string; receiveIdType: string; replyToMessageId?: string }) {
  for (const id of ids) {
    const proposal = await loadProposal(id);
    if (!proposal || proposal.status !== "pending") continue;
    await sendLarkCardNotification(buildProposalCard(proposal, { kind: "pending" }), recipient).catch((error) =>
      console.warn("[ops-runner] Gửi thẻ xác nhận lỗi:", error instanceof Error ? error.message : error));
  }
}

/* ------------------------------------------------------------------ */
/* Nút bấm                                                              */
/* ------------------------------------------------------------------ */

type LarkResponse = { toast: { type: string; content: string }; card?: { type: "raw"; data: Record<string, unknown> } };
const toast = (type: string, content: string): LarkResponse => ({ toast: { type, content } });

export async function handleOpsCrawlCardAction(actionType: string, proposalId: string, operatorIds: string[], chosenMode?: string): Promise<LarkResponse> {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) return toast("error", "Phiếu không hợp lệ.");
  const proposal = await loadProposal(proposalId);
  if (!proposal) return toast("error", "Không tìm thấy phiếu.");

  const { resolveActorFromLark } = await import("@/lib/ppc/auto-decrease");
  const who = await resolveActorFromLark(operatorIds, proposal.team_id);
  if (!who) return toast("error", "Tài khoản Lark của bạn chưa được liên kết với hệ thống.");
  if (who.actorId !== proposal.actor_id) return toast("warning", "Chỉ người đã yêu cầu mới được bấm phiếu này.");

  const sql = await getDatabaseClient();
  const roles = await sql<Array<{ role: string }>>`
    SELECT role FROM app_users WHERE team_id = ${proposal.team_id} AND user_id = ${who.actorId} AND status = 'approved' LIMIT 1
  `;
  if (roles[0]?.role !== "admin") return toast("error", "Chỉ admin mới được ra lệnh crawl.");

  if (actionType === OPS_CRAWL_CANCEL) {
    const rows = await sql<Array<{ id: string }>>`
      UPDATE ops_crawl_proposals SET status = 'cancelled', decided_by = ${who.actorId}, decided_at = NOW()
      WHERE id = ${proposalId}::uuid AND status = 'pending' RETURNING id
    `;
    if (!rows.length) return toast("info", "Phiếu đã được xử lý hoặc hết hạn.");
    return { ...toast("info", "Đã bỏ phiếu, không chạy gì."), card: { type: "raw", data: buildProposalCard(proposal, { kind: "cancelled", by: who.displayName }) } };
  }

  // Giữ chỗ nguyên tử: chỉ 1 lần bấm thắng, phiếu hết hạn không dùng được.
  const claimed = await sql<Array<{ id: string }>>`
    UPDATE ops_crawl_proposals SET status = 'confirmed', decided_by = ${who.actorId}, decided_at = NOW()
    WHERE id = ${proposalId}::uuid AND status = 'pending' AND expires_at > NOW() RETURNING id
  `;
  if (!claimed.length) return toast("info", "Phiếu đã được xử lý hoặc đã hết hạn (10 phút). Nhờ agent tạo lại.");

  try {
    const payload = proposal.payload;
    if (payload.kind === "cancel") {
      await cancelCrawlerJob(payload.jobId);
    } else {
      // Phiếu chưa chọn chế độ: bắt buộc bấm đúng nút; không bao giờ ngầm nạp dữ liệu.
      const declared = payload.mode ?? "ask";
      const mode = declared === "ask" ? (chosenMode === "apply" ? "apply" : "download_only") : declared;
      await enqueueCrawlerJob(payload.crawler, { storeName: payload.storeName, targetDate: payload.targetDate, downloadOnly: mode === "download_only" }, `${who.displayName} (agent Vận hành)`);
    }
    await sql`UPDATE ops_crawl_proposals SET result = ${sql.json({ ok: true } as never)} WHERE id = ${proposalId}::uuid`;
    const note = payload.kind === "cancel" ? "Đã gửi yêu cầu hủy." : (payload.mode === "download_only" || ((payload.mode ?? "ask") === "ask" && chosenMode !== "apply") ? "Chỉ tải file về máy Mac, KHÔNG nạp vào hệ thống. " : "") + "Máy Mac sẽ nhận lệnh trong vài chục giây; kết quả báo về Telegram.";
    return { ...toast("success", payload.kind === "cancel" ? "Đã gửi yêu cầu hủy." : "Đã xếp lệnh."), card: { type: "raw", data: buildProposalCard(proposal, { kind: "confirmed", by: who.displayName, note }) } };
  } catch (error) {
    const message = error instanceof ApiError || error instanceof Error ? error.message : String(error);
    await sql`
      UPDATE ops_crawl_proposals SET status = 'failed', result = ${sql.json({ ok: false, message } as never)} WHERE id = ${proposalId}::uuid
    `;
    return { ...toast("error", message), card: { type: "raw", data: buildProposalCard(proposal, { kind: "failed", note: message }) } };
  }
}
