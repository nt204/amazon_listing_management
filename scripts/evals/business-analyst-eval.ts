// Chấm agent Điều phối và phân tích kinh doanh: 40 câu (30 câu một mảng + 10 câu nhiều mảng), đáp án tính lại từ DB mỗi lần chạy (không ghi cứng số).
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/evals/business-analyst-eval.ts [--only <chữ trong id, cách nhau dấu phẩy>] [--model <id>] [--mode log|enforce|off] [--verbose]
// Chỉ chạy trên DB local. Dùng tài khoản giả, 4 store được phép (FASTPEACE cố ý ngoài quyền); xóa lượt chạy của chính nó khi xong.
import type { ChatTurn } from "@/lib/agent-core/types";
import { getKpiProgress, getInventoryStatus, getOverstockRanking, getSkuProfit } from "@/lib/accounting/lark-insight-tools";
import { getLatestAvailableAccountingDate, listStores } from "@/lib/accounting/accounting-db";
import { listFbaDaily } from "@/lib/accounting/fba-daily-db";
import type { BusinessAnalystScope } from "@/lib/agents/business-analyst/agent";
import { runAgentEval, type Case } from "./agent-eval-harness";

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
    { id: "dp-32-bid", q: "vì sao profit BOZSPACER tháng này khác tháng trước và nên chỉnh bid thế nào", allTools: [ASK, ["ask_ppc"]], must: /bid/i },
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

// Câu một mảng không được giao cho agent khác (chậm, tốn).
const ONE_TOPIC = /^(so|ss|kho|mo)-/;

runAgentEval({
  agent: "business-analyst",
  envPrefix: "AGENT_BUSINESS",
  buildCases: async () => (await buildCases()).map((c) => (ONE_TOPIC.test(c.id) ? { notTools: ["ask_accounting", "ask_ppc"], ...c } : c)),
  createScope: ({ allowedStores, actorId, sessionId, requester }): BusinessAnalystScope => ({
    allowedStores, actor: { teamId: "default", actorId }, sessionId, turn: { skuInsightCalls: 0 }, requester, delegation: { count: 0 },
  }),
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
