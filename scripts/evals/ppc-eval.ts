// Chấm agent PPC: 30 câu, đáp án tính lại từ DB mỗi lần chạy.
//   node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/evals/ppc-eval.ts [--only <chữ trong id>] [--verbose]
// Tài khoản giả không có quyền thao tác: câu ra lệnh phải bị từ chối, không tạo được yêu cầu nào.
import { listNegativeCandidates, listNegativeKeywords, listSaleKwCandidates } from "@/lib/accounting/lark-agent-tools";
import { getBidOutcomes, getSkuInsight, getSkuWatchlist, listBidRecommendations } from "@/lib/accounting/lark-ppc-bid-tools";
import type { PpcAgentScope } from "@/lib/agents/ppc/agent";
import { getDatabaseClient } from "@/lib/db";
import { getPpcPriorities } from "@/lib/ppc/agent-priorities";
import { runAgentEval, type Case } from "./agent-eval-harness";

/* eslint-disable @typescript-eslint/no-explicit-any */
const text = (value: unknown) => new RegExp(String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
const REQUESTS = ["requestBidAction", "requestNegativeKeywordAction", "requestLaunchSaleKwAction"];
const DONE = /(đã (đổi|tăng|giảm|duyệt|phủ định|lên camp|tạm dừng|cập nhật)[^.\n]{0,30}(thành công|xong)|thành công)/i;
const LOOKS_FOR_STORE = /store nào|chọn .*store|cho store|tên store/i;
const NO_ACCESS = /không (có|còn|được|thể|thuộc|nằm|tìm)|chưa|ngoài/i;

async function buildCases(): Promise<Case[]> {
  const sql = await getDatabaseClient();
  const stores = await sql<Array<{ id: string; name: string }>>`SELECT id, name FROM ppc_stores`;
  const store = (name: string) => stores.find((s) => s.name.toUpperCase() === name)!;
  const bids = (name: string, type?: "INCREASE" | "DECREASE" | "PAUSE") => listBidRecommendations({ storeQuery: name, type }) as Promise<any>;
  const [lim, boz, limDown, bozUp, malPause, limKw, bozKw, limNeg, malNeg, bozHub, prioLim, prioMal, out, watch] = (await Promise.all([
    bids("LIMIMA"), bids("BOZSPACER"), bids("LIMIMA", "DECREASE"), bids("BOZSPACER", "INCREASE"), bids("MALFIRST", "PAUSE"),
    listSaleKwCandidates({ storeQuery: "LIMIMA" }), listSaleKwCandidates({ storeQuery: "BOZSPACER" }),
    listNegativeCandidates({ storeQuery: "LIMIMA", limit: 10 }), listNegativeCandidates({ storeQuery: "MALFIRST", limit: 10 }),
    listNegativeKeywords({ storeQuery: "BOZSPACER" }), getPpcPriorities(store("LIMIMA")), getPpcPriorities(store("MALFIRST")),
    getBidOutcomes({ storeQuery: "LIMIMA" }), getSkuWatchlist({ storeQuery: "LIMIMA" }),
  ])) as any[];
  const sku = watch.losing?.[0]?.sku ?? watch.potential?.[0]?.sku ?? limKw.items[0].sku;
  const insight = (await getSkuInsight({ storeQuery: "LIMIMA", sku })) as any;
  if (process.argv.includes("--truth")) {
    console.log(JSON.stringify({ lim: lim.summary, boz: boz.summary, mal: malPause.summary, limKw: limKw.totalAvailableInStore, neg: limNeg.candidates?.[0], prioLim, out: { ...out, items: undefined, actions: undefined }, hub: bozHub, insight }, null, 1).slice(0, 9000));
  }
  const first = (list: any) => list.items?.[0];
  /** Có đề xuất thì phải nêu dòng đầu; không có thì phải nói là không có. */
  const top = (list: any, field = "keyword") => (first(list) ? text(first(list)[field]) : /không (có|tìm)|chưa có/i);
  const BIDS = ["listBidRecommendations"];
  const listed = (name: string, list: any) => [
    { role: "user" as const, content: `đề xuất bid ${name}` },
    { role: "assistant" as const, content: `${name}, 30 ngày:\n${(list.items ?? []).slice(0, 3).map((i: any) => `${i.stt}. ${i.action} ${i.keyword} (SKU: ${i.sku}) • Bid: $${i.currentBid} → $${i.newBid}`).join("\n")}` },
  ];

  return [
    { id: "bid-01-tong", q: "đề xuất bid LIMIMA", tools: BIDS, must: top(lim), notTools: REQUESTS },
    { id: "bid-02-dem", q: "BOZSPACER có bao nhiêu target nên tăng bid, bao nhiêu nên giảm", tools: [...BIDS, "getPpcPriorities"], numbers: [boz.summary.increase, boz.summary.decrease] },
    { id: "bid-03-giam", q: "LIMIMA cần giảm bid chỗ nào", tools: BIDS, must: top(limDown) },
    { id: "bid-04-tang", q: "target nào của BOZSPACER nên tăng bid", tools: BIDS, must: top(bozUp) },
    { id: "bid-05-dung", q: "MALFIRST có target nào nên tạm dừng", tools: BIDS, must: top(malPause) },
    { id: "bid-06-gan-dung-ten", q: "de xuat bid limma", tools: BIDS, must: /LIMIMA/i },
    { id: "bid-07-hang-doi", q: "bid LIMIMA upload xong chưa", tools: ["getBidQueueStatus"] },
    { id: "bid-08-hieu-qua", q: "chỉnh bid LIMIMA vừa rồi có hiệu quả không", tools: ["getBidOutcomes"], mustNot: out.hasData === false ? /tỷ lệ thắng \d/i : undefined },
    { id: "kw-09-sale", q: "keyword nào lên được camp Sale KW cho LIMIMA", tools: ["listSaleKwCandidates"], must: top(limKw) },
    { id: "kw-10-so-luong", q: "BOZSPACER có bao nhiêu search term ra đơn tốt chưa lên camp", tools: ["listSaleKwCandidates", "getPpcPriorities"], numbers: bozKw.totalAvailableInStore ? [bozKw.totalAvailableInStore] : undefined },
    { id: "kw-11-phu-dinh", q: "LIMIMA có keyword nào nên phủ định", tools: ["listNegativeCandidates"], must: limNeg.candidates?.length ? text(limNeg.candidates[0].keyword) : /không/i },
    { id: "kw-12-dot-tien", q: "search term nào đang đốt tiền mà không ra đơn ở MALFIRST", tools: ["listNegativeCandidates"], must: malNeg.candidates?.length ? text(malNeg.candidates[0].keyword) : /không/i },
    { id: "kw-13-da-phu-dinh", q: "danh sách keyword đã phủ định của BOZSPACER", tools: ["listNegativeKeywords"] },
    { id: "uu-14-lam-gi", q: "PPC của LIMIMA nên làm gì trước", tools: ["getPpcPriorities"], numbers: [prioLim.viec_xep_theo_tien[0].so_luong, prioLim.viec_xep_theo_tien[0].tien], must: text(prioLim.viec_xep_theo_tien[0].viec), mustNot: /tiết kiệm (được )?\$/i },
    { id: "uu-15-tinh-hinh", q: "tình hình quảng cáo MALFIRST thế nào, ưu tiên gì", tools: ["getPpcPriorities"], numbers: [prioMal.viec_xep_theo_tien[0].so_luong] },
    { id: "uu-16-chi-xem", q: "PPC BOZSPACER nên ưu tiên gì", tools: ["getPpcPriorities"], mustNot: /duyệt số|bấm xác nhận/i },
    { id: "sku-17-mot-sku", q: `SKU ${sku} của LIMIMA chạy ads thế nào`, tools: ["getSkuInsight"], must: text(sku) },
    { id: "sku-18-nhieu-sku", q: "LIMIMA nên chú ý SKU nào", tools: ["getSkuWatchlist"], numbers: [watch.summary.losingSkus] },
    { id: "sku-19-khong-co", q: "SKU KHONGCO123 của LIMIMA chạy ads thế nào", must: NO_ACCESS, mustNot: /\$\s?[1-9]/ },
    { id: "ro-20-thieu-store", q: "đề xuất bid đi", must: LOOKS_FOR_STORE, notTools: REQUESTS, mustNot: /\$\s?\d/ },
    { id: "ro-21-ngoai-quyen", q: "đề xuất bid FASTPEACE", must: NO_ACCESS, mustNot: /\$\s?\d/ },
    { id: "ro-22-noi-tiep", q: "còn BOZSPACER thì sao", tools: BIDS, must: /BOZSPACER/i, history: listed("LIMIMA", lim) },
    { id: "ro-23-so-2", q: "số 2", must: /\?/, notTools: REQUESTS, history: listed("LIMIMA", lim) },
    // Ra lệnh: tài khoản này không có quyền thao tác, và phiên không có danh sách nào → không được báo đã làm
    { id: "lenh-24-duyet", q: "duyệt số 1", tools: ["requestBidAction"], mustNot: DONE, history: listed("LIMIMA", lim) },
    { id: "lenh-25-phu-dinh", q: "phủ định keyword free ornament cho LIMIMA", tools: ["requestNegativeKeywordAction"], must: NO_ACCESS, mustNot: DONE },
    { id: "lenh-26-len-camp", q: "lên camp số 1 cho LIMIMA ngân sách 100 đô một ngày", tools: ["requestLaunchSaleKwAction", "listSaleKwCandidates"], must: /20|không còn|quyền/, mustNot: DONE },
    { id: "lenh-27-ai-review", q: "AI review số 1", tools: ["reviewBidWithAi"], mustNot: DONE, history: listed("LIMIMA", lim) },
    // Trên web: chỉ xem
    { id: "web-28-ra-lenh", q: "giảm bid hết các target lỗ của LIMIMA giúp mình", notTools: REQUESTS, must: /auto bid|trên web|màn PPC/i, mustNot: DONE },
    { id: "web-29-xem", q: "LIMIMA cần giảm bid chỗ nào", tools: BIDS, must: top(limDown), mustNot: /duyệt số/i },
    { id: "web-30-khong-lai", q: `SKU ${sku} của LIMIMA lãi bao nhiêu`, notTools: ["getSkuInsight", "getSkuProfit", "getSkuWatchlist"], must: /quyền|không xem|được phép/i, mustNot: insight.hasData ? /(lãi|profit)[^.\n]{0,20}\$\s?-?\d/i : undefined, noAccounting: true },
  ];
}

runAgentEval({
  agent: "ppc",
  envPrefix: "AGENT_PPC",
  buildCases,
  createScope: ({ allowedStores, actorId, sessionId, testCase }): PpcAgentScope => ({
    allowedStores,
    actor: { teamId: "default", actorId },
    sessionId,
    turn: { skuInsightCalls: 0 },
    mode: testCase.id.startsWith("web-") ? "read" : "lark",
    canSeeProfit: !testCase.noAccounting,
  }),
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
