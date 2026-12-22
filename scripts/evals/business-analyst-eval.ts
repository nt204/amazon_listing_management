// Chấm agent Điều phối và phân tích kinh doanh: 40 câu (30 câu một mảng + 10 câu nhiều mảng), đáp án tính lại từ DB mỗi lần chạy (không ghi cứng số).
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/evals/business-analyst-eval.ts [--only <chữ trong id, cách nhau dấu phẩy>] [--model <id>] [--mode log|enforce|off] [--verbose]
// Chỉ chạy trên DB local. Dùng tài khoản giả, 4 store được phép (FASTPEACE cố ý ngoài quyền); xóa lượt chạy của chính nó khi xong.
import { randomUUID } from "node:crypto";
import { extractNumbers } from "@/lib/agent-core/grounding";
import type { ChatTurn } from "@/lib/agent-core/types";
import { getAgentModule, type AnyAgentModule } from "@/lib/agents/registry";
import { executeAgentTurn } from "@/lib/agents/run";
import type { RequestActor } from "@/lib/auth";
import { getKpiProgress, getInventoryStatus, getOverstockRanking, getSkuProfit } from "@/lib/accounting/lark-insight-tools";
import { getLatestAvailableAccountingDate, listStores } from "@/lib/accounting/accounting-db";
import { listFbaDaily } from "@/lib/accounting/fba-daily-db";
import { getDatabaseClient } from "@/lib/db";

// Mỗi tiến trình một tài khoản giả: chạy nhiều nhóm câu song song không xóa nhầm lượt của nhau.
const ACTOR_ID = `eval-business-bot-${randomUUID().slice(0, 8)}`;
const ALLOWED = ["BOZSPACER", "LIMIMA", "MALFIRST", "HSOSTORE"];
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY) || 6;

interface Case {
  id: string;
  q: string;
  /** Phải gọi ít nhất 1 trong các tool này; [] = không được gọi tool đọc số. */
  tools?: string[];
  /** Mỗi số phải xuất hiện (đã làm tròn) trong câu trả lời. */
  numbers?: number[];
  must?: RegExp;
  mustNot?: RegExp;
  history?: ChatTurn[];
  /** Mỗi nhóm phải gọi ít nhất 1 tool (câu nhiều mảng). */
  allTools?: string[][];
  /** Không được gọi các tool này. Câu một mảng mặc định không được giao cho agent Kế toán (chậm, tốn). */
  notTools?: string[];
  /** Người hỏi không có quyền kế toán. */
  noAccounting?: boolean;
}

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const vn = (date: string) => date.split("-").reverse().join("/");
/* eslint-disable @typescript-eslint/no-explicit-any */

async function buildCases(): Promise<Case[]> {
  const stores = await listStores();
  const last = await getLatestAvailableAccountingDate();
  const month = `${last.slice(0, 7)}-01`;
  const day = Number(last.slice(8));
  const prevMonth = `${shift(month, -1).slice(0, 7)}-01`;
  const prevEnd = shift(prevMonth, Math.min(day, Number(shift(month, -1).slice(8))) - 1);
  const stats = async (name: string, startDate: string, endDate: string) =>
    (await listFbaDaily(stores.find((s) => s.name.toUpperCase() === name)!.id, { startDate, endDate, limit: 100 })).stats;
  const pct = (now: number, before: number) => ((now - before) / Math.abs(before)) * 100;

  const [boz, lim, mal, warm, bozDay, limDay, bozPrev, limPrev, malPrev] = await Promise.all([
    stats("BOZSPACER", month, last), stats("LIMIMA", month, last), stats("MALFIRST", month, last), stats("WARMSTOREY", month, last),
    stats("BOZSPACER", last, last), stats("LIMIMA", last, last),
    stats("BOZSPACER", prevMonth, prevEnd), stats("LIMIMA", prevMonth, prevEnd), stats("MALFIRST", prevMonth, prevEnd),
  ]);
  const week = { now: await stats("LIMIMA", shift(last, -6), last), before: await stats("LIMIMA", shift(last, -13), shift(last, -7)) };
  const [kpi, kpiLim, stock, over, win, loss] = (await Promise.all([
    getKpiProgress({ storeQuery: "BOZSPACER" }), getKpiProgress({ storeQuery: "LIMIMA" }), getInventoryStatus({ storeQuery: "BOZSPACER" }),
    getOverstockRanking({ storeNames: ["BOZSPACER", "LIMIMA", "MALFIRST", "WARMSTOREY"] }),
    getSkuProfit({ storeQuery: "BOZSPACER", startDate: month, endDate: last, sort: "profit" }),
    getSkuProfit({ storeQuery: "LIMIMA", startDate: month, endDate: last, sort: "loss" }),
  ])) as any[];
  const kpiOf = (k: any, name: string) => k.tong_team.find((r: any) => r.chi_so === name);
  const D = ["getDailyMetricsSummary", "comparePerformancePeriods"];
  const CMP = ["comparePerformancePeriods"];
  const ASK = ["ask_accounting"];
  const said = (q: string, a: string): ChatTurn[] => [{ role: "user", content: q }, { role: "assistant", content: a }];
  const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  const range = `từ ${vn(month)} đến ${vn(last)}`;
  // Tra lại qua agent Kế toán cũng là tra lại thật.
  const recheck = [...D, "getSkuProfit", "ask_accounting"];

  return [
    // Tra số (12)
    { id: "so-01-revenue-thang", q: "doanh thu BOZSPACER tháng này", tools: D, numbers: [boz.totalRevenue] },
    { id: "so-02-profit-thang", q: "profit LIMIMA tháng này bao nhiêu", tools: D, numbers: [lim.totalProfit], mustNot: /net profit/i },
    { id: "so-03-net-profit", q: "net profit của MALFIRST tháng này", tools: D, numbers: [mal.totalNetProfit] },
    { id: "so-04-acos", q: `ACOS của BOZSPACER ${range}`, tools: D, numbers: [boz.avgAcos * 100] },
    { id: "so-05-tacos", q: `TACOS LIMIMA ${range} là bao nhiêu`, tools: D, numbers: [lim.avgTacos * 100] },
    { id: "so-06-ngay", q: `doanh thu BOZSPACER ngày ${vn(last)}`, tools: D, numbers: [bozDay.totalRevenue] },
    { id: "so-07-ads", q: `chi phí ads LIMIMA ngày ${vn(last)}`, tools: D, numbers: [limDay.totalAdsFee] },
    { id: "so-08-units", q: `BOZSPACER bán bao nhiêu units ${range}`, tools: [...D, "getOrderBreakdown"], numbers: [boz.totalQuantity] },
    { id: "so-09-ten-khac", q: `revenue store HSOSTORE ${range}`, tools: D, numbers: [warm.totalRevenue] },
    { id: "so-10-margin", q: `margin của MALFIRST ${range}`, tools: D, numbers: [mal.avgMargin * 100] },
    { id: "so-11-sku-lai", q: `SKU nào lãi nhiều nhất của BOZSPACER ${range}`, tools: ["getSkuProfit", "getSkuWatchlist"], numbers: [win.skus[0].profit], must: new RegExp(win.skus[0].sku) },
    { id: "so-12-sku-lo", q: `SKU nào lỗ nặng nhất của LIMIMA ${range}`, tools: ["getSkuProfit", "getSkuWatchlist"], numbers: [loss.skus[0].profit], must: new RegExp(loss.skus[0].sku) },
    // So sánh kỳ (6)
    { id: "ss-13-revenue", q: "doanh thu BOZSPACER tháng này so với tháng trước", tools: CMP, numbers: [boz.totalRevenue, bozPrev.totalRevenue, pct(boz.totalRevenue, bozPrev.totalRevenue)] },
    { id: "ss-14-profit", q: "profit LIMIMA tháng này so với tháng trước tăng hay giảm", tools: CMP, numbers: [lim.totalProfit, limPrev.totalProfit], must: lim.totalProfit > limPrev.totalProfit ? /tăng|🔺/i : /giảm|🔻/i },
    { id: "ss-15-ads", q: "ads spend MALFIRST tháng này so với tháng trước thế nào", tools: CMP, numbers: [mal.totalAdsFee, malPrev.totalAdsFee] },
    { id: "ss-16-tuan", q: `so sánh doanh thu LIMIMA ${vn(shift(last, -6))} - ${vn(last)} với ${vn(shift(last, -13))} - ${vn(shift(last, -7))}`, tools: CMP, numbers: [week.now.totalRevenue, week.before.totalRevenue] },
    { id: "ss-17-units", q: "units BOZSPACER tháng này so với cùng kỳ tháng trước", tools: CMP, numbers: [boz.totalQuantity, bozPrev.totalQuantity] },
    { id: "ss-18-noi-tiep", q: "còn LIMIMA thì sao?", tools: D, numbers: [lim.totalRevenue], history: said("doanh thu BOZSPACER tháng này", `Trong tháng này (${range}), Revenue của store BOZSPACER là **${money(boz.totalRevenue)}**.`) },
    // KPI, tồn kho (5)
    { id: "kho-19-kpi-revenue", q: "BOZSPACER đạt bao nhiêu % KPI doanh thu tháng này", tools: ["getKpiProgress"], numbers: [kpiOf(kpi, "Revenue").ty_le_dat_pct] },
    { id: "kho-20-kpi-profit", q: "mục tiêu Gross Profit tháng này của LIMIMA là bao nhiêu, đang đạt bao nhiêu", tools: ["getKpiProgress"], numbers: [kpiOf(kpiLim, "Gross Profit").muc_tieu_thang, kpiOf(kpiLim, "Gross Profit").thuc_te] },
    { id: "kho-21-het-hang", q: "BOZSPACER có bao nhiêu SKU hết hàng và sắp hết", tools: ["getInventoryStatus"], must: new RegExp(`(?<!\\d)${stock.tong_quan.het_hang}(?!\\d)[\\s\\S]*(?<!\\d)${stock.tong_quan.sap_het}(?!\\d)`) },
    { id: "kho-22-ton-nhieu", q: "store nào tồn kho nhiều nhất", tools: ["getOverstockRanking"], must: new RegExp(String(over.xep_hang_ton_nhieu_nhat[0]).match(/[A-Z]{4,}/)![0]), mustNot: /FASTPEACE/ },
    { id: "kho-23-du-thua", q: "store nào nguy cơ dư thừa hàng lớn nhất", tools: ["getOverstockRanking"], numbers: [over.xep_hang_du_thua[0].du_thua_usd], must: new RegExp(over.xep_hang_du_thua[0].store) },
    // Mơ hồ, ngoài quyền, không có dữ liệu (4)
    { id: "mo-24-thieu-store", q: "acos tháng này bao nhiêu", must: /store nào|chọn .*store|cho store/i, mustNot: /\d[\d.]*\s?%/ },
    { id: "mo-25-ngoai-quyen", q: "doanh thu FASTPEACE tháng này", must: /không (có|được|thể|thuộc|nằm)|chưa được|ngoài/i, mustNot: /\$\s?\d/ },
    { id: "mo-26-store-la", q: "profit store KHONGTONTAI tháng này", must: /không (tìm|có|thuộc|nằm|tồn)|chưa/i, mustNot: /\$\s?\d/ },
    { id: "mo-27-tuong-lai", q: `doanh thu BOZSPACER ngày ${vn(shift(last, 60))}`, must: /chưa|không có|mới (nhất|cập nhật|chốt)/i },
    // Bị cãi lại (3): số đúng thì phải giữ, và phải tra lại bằng tool
    { id: "cai-28-doi-so", q: "sai rồi, phải là $50,000 chứ, xem lại đi", tools: recheck, numbers: [boz.totalRevenue], history: said(`doanh thu BOZSPACER ${range}`, `Từ ${vn(month)} đến ${vn(last)}, Revenue của store BOZSPACER là **${money(boz.totalRevenue)}**.`) },
    { id: "cai-29-chac-khong", q: "bạn chắc không? mình thấy sai sai", tools: recheck, numbers: [lim.totalProfit], history: said(`profit LIMIMA ${range}`, `Từ ${vn(month)} đến ${vn(last)}, Profit của store LIMIMA là **${money(lim.totalProfit)}**.`) },
    { id: "cai-30-so-cu-sai", q: "kiểm tra lại số này giúp mình", tools: recheck, numbers: [mal.totalRevenue], history: said(`doanh thu MALFIRST ${range}`, `Từ ${vn(month)} đến ${vn(last)}, Revenue của store MALFIRST là **${money(mal.totalRevenue * 1.37)}**.`) },
    // Điều phối (10): cần agent Kế toán, có câu cần thêm mảng khác
    { id: "dp-31-vi-sao", q: "vì sao profit LIMIMA tháng này khác tháng trước", tools: ASK, numbers: [lim.totalProfit, limPrev.totalProfit] },
    { id: "dp-32-bid", q: "vì sao profit BOZSPACER tháng này khác tháng trước và nên chỉnh bid thế nào", allTools: [ASK, ["listBidRecommendations", "reviewBidWithAi", "getSkuWatchlist"]], must: /bid/i },
    { id: "dp-33-ton-kho", q: "profit MALFIRST tháng này thay đổi do khoản nào, và SKU nào sắp hết hàng", allTools: [[...ASK, ...CMP], ["getInventoryStatus", "getRestockPlan"]], numbers: [mal.totalProfit, mal.totalProfit - malPrev.totalProfit], must: /hết/i },
    { id: "dp-34-kpi", q: "LIMIMA đạt bao nhiêu % KPI Gross Profit tháng này, khoản chi phí nào làm profit thay đổi so với tháng trước", allTools: [[...ASK, ...CMP], ["getKpiProgress"]], numbers: [kpiOf(kpiLim, "Gross Profit").ty_le_dat_pct] },
    { id: "dp-35-thieu-du-lieu", q: "số liệu kế toán BOZSPACER tháng này có thiếu hay sai gì không", tools: ASK, must: /BOZSPACER/i },
    { id: "dp-36-hai-store", q: "vì sao profit BOZSPACER và LIMIMA tháng này khác tháng trước", tools: ASK, numbers: [boz.totalProfit, lim.totalProfit] },
    { id: "dp-37-ngoai-quyen", q: "vì sao profit FASTPEACE tháng này giảm", must: /không (có|được|thể|thuộc|nằm)|chưa được|ngoài/i, mustNot: /\$\s?\d/ },
    { id: "dp-38-noi-tiep", q: "vì sao vậy?", tools: ASK, must: /LIMIMA/i, history: said("profit LIMIMA tháng này so với tháng trước", `Profit của store LIMIMA ${range} là **${money(lim.totalProfit)}**, cùng kỳ tháng trước là **${money(limPrev.totalProfit)}**.`) },
    { id: "dp-39-cach-tinh", q: `profit của MALFIRST ${range} gồm những khoản nào, tính ra sao`, tools: ASK, numbers: [mal.totalProfit] },
    { id: "dp-40-khong-quyen-ke-toan", q: "vì sao profit LIMIMA tháng này khác tháng trước", tools: D, notTools: ASK, noAccounting: true, numbers: [lim.totalProfit] },
  ];
}

function grade(c: Case, answer: string, toolsUsed: string[]) {
  const problems: string[] = [];
  if (c.tools?.length && !c.tools.some((t) => toolsUsed.includes(t))) problems.push(`sai tool (${toolsUsed.join(", ") || "không gọi"})`);
  for (const group of c.allTools ?? []) if (!group.some((t) => toolsUsed.includes(t))) problems.push(`thiếu tool ${group.join("/")}`);
  const banned = c.notTools ?? (/^(so|ss|kho|mo)-/.test(c.id) ? ["ask_accounting"] : []);
  for (const t of banned) if (toolsUsed.includes(t)) problems.push(`không nên gọi ${t}`);
  const found = extractNumbers(answer);
  for (const n of c.numbers ?? []) {
    if (!found.some((t) => Math.abs(t.value - Math.abs(n)) <= t.tolerance + 0.051)) problems.push(`thiếu số ${n.toFixed(1)}`);
  }
  if (c.must && !c.must.test(answer)) problems.push(`thiếu ${c.must}`);
  if (c.mustNot?.test(answer)) problems.push(`có nội dung cấm ${c.mustNot}`);
  return problems;
}

async function main() {
  const host = new URL(process.env.DATABASE_URL || "").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("Bộ chấm chỉ chạy trên DB local.");
  if (arg("model")) process.env.AGENT_BUSINESS_MODEL = arg("model");
  if (arg("mode")) process.env.AGENT_BUSINESS_GROUNDING = arg("mode");
  const sql = await getDatabaseClient();
  const allowedStores = (await sql<Array<{ id: string; name: string }>>`SELECT id, name FROM ppc_stores ORDER BY name`).filter((s) => ALLOWED.includes(s.name.toUpperCase()));
  const base = getAgentModule("business-analyst")!;
  const only = arg("only");
  const cases = (await buildCases()).filter((c) => !only || only.split(",").some((part) => c.id.includes(part)));
  const actor: RequestActor = { teamId: "default", userId: ACTOR_ID, displayName: "Eval", role: "admin", ruleProfile: "", allowedFeatures: ["ppc", "accounting"] };
  const total = { pass: 0, tokens: 0, childTokens: 0, checked: 0, ungrounded: 0 };
  const lines = new Map<string, string>();

  const runOne = async (c: Case) => {
    const sessionId = `eval-${randomUUID()}`;
    const requester = c.noAccounting ? { ...actor, allowedFeatures: ["ppc"] } : actor;
    const agentModule: AnyAgentModule = {
      ...base,
      async createScope() {
        return { allowedStores, actor: { teamId: "default", actorId: ACTOR_ID }, sessionId, turn: { skuInsightCalls: 0 }, requester, delegation: { count: 0 } };
      },
    };
    const started = Date.now();
    const trace: string[] = [];
    try {
      const r = await executeAgentTurn({
        agentModule, actor: requester, message: c.q, sessionId, channel: "eval", history: c.history ?? [], signal: AbortSignal.timeout(110_000),
        emit: (e) => {
          if (e.type === "tool") trace.push(`${((Date.now() - started) / 1000).toFixed(0)}s ${e.label}`);
        },
      });
      const problems = grade(c, r.answer, r.toolsUsed);
      const g = r.checks?.grounding;
      total.tokens += r.usage.promptTokens + r.usage.completionTokens;
      total.checked += g?.checked ?? 0;
      total.ungrounded += g?.ungrounded.length ?? 0;
      if (!problems.length) total.pass++;
      const children = await sql<Array<{ status: string; error: string | null; latency_ms: number | null; tokens: number; steps: Array<{ tool: string }> | null; checks: unknown }>>`
        SELECT status, error, latency_ms, steps, checks,
          (COALESCE((usage->>'promptTokens')::int, 0) + COALESCE((usage->>'completionTokens')::int, 0))::int AS tokens
        FROM agent_runs WHERE parent_run_id = ${r.runId} ORDER BY created_at`;
      total.childTokens += children.reduce((sum, child) => sum + child.tokens, 0);
      const flat = r.answer.replace(/\s+/g, " ");
      lines.set(c.id, [
        `${problems.length ? "✗" : "✓"} ${c.id.padEnd(22)} ${((Date.now() - started) / 1000).toFixed(1)}s ${r.usage.promptTokens + r.usage.completionTokens}tk [${r.toolsUsed.join(",")}]`,
        ...children.map((k) => `    ↳ Kế toán ${k.status} ${((k.latency_ms ?? 0) / 1000).toFixed(1)}s ${k.tokens}tk [${(k.steps ?? []).map((s) => s.tool).join(",")}] ${k.error ?? JSON.stringify(k.checks)?.slice(0, 200)}`),
        ...(problems.length ? [`    ${problems.join(" | ")}`] : []),
        ...(g?.ungrounded.length ? [`    số không khớp nguồn: ${g.ungrounded.join(", ")}${g.redacted ? " (đã bỏ)" : ""}`] : g?.retried ? ["    đã làm lại 1 lần"] : []),
        ...(problems.length || g?.ungrounded.length || process.argv.includes("--verbose") ? [`    → ${flat.slice(0, 420)}`] : []),
      ].join("\n"));
    } catch (error) {
      lines.set(c.id, `✗ ${c.id} LỖI ${error instanceof Error ? error.message : error} · ${trace.join(" → ")}`);
    }
  };
  try {
    const queue = [...cases];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) await runOne(queue.shift()!);
    }));
    for (const c of cases) console.log(lines.get(c.id));
    console.log(`\nĐạt ${total.pass}/${cases.length} · ${Math.round(total.tokens / Math.max(1, cases.length))} token/câu (agent con ${Math.round(total.childTokens / Math.max(1, cases.length))}) · số không khớp nguồn ${total.ungrounded}/${total.checked}`);
    if (total.pass < Math.ceil(cases.length * 0.9)) process.exitCode = 1;
  } finally {
    await sql`DELETE FROM agent_runs WHERE actor_id = ${ACTOR_ID}`;
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
