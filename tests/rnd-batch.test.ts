import assert from "node:assert/strict";
import test from "node:test";
import type { AppReport } from "../lib/rnd/store-agent/app-report";
import { takeBatch, tierOf } from "../lib/rnd/store-agent/batch";
import { DOUBT_MAX, doubtsOf } from "../lib/rnd/store-agent/doubt";
import { joinNotes, parseDraftAction, parseReopen } from "../lib/rnd/store-agent/draft";
import { pairId, reviewNeed, type HistoryRow } from "../lib/rnd/store-agent/history";
import { asTips, mergeReports, reportDiff, sameElsewhere } from "../lib/rnd/store-agent/merge";
import { reasonIssues, type ReasonFacts } from "../lib/rnd/store-agent/reasons";
import { nicheKey, nicheWords, type ScanItem } from "../lib/rnd/store-agent/scan";

const item = (niche: string, phoi: string, more: Partial<ScanItem> = {}) => ({
  niche, phoi, kind: "x", direction: "ngach_moi", like: { win: 0, tested: 0, wins: [], losses: [] }, rate: 0, crowd: 5, item: 1000, gift: 0, keywords: [], strong: null, paid: 0, lane: "thu", enough: true, score: 0, ...more,
}) as unknown as ScanItem;
const like = (win: number, tested: number) => ({ win, tested }) as ScanItem["like"];

test("chia đợt: mỗi nhóm bằng chứng đều có lượt, lấy trọn mọi phôi của một ngách, không vượt mức", () => {
  const open = [
    ...Array.from({ length: 50 }, (_, n) => item(`untried${n}`, "mug", { item: 9000 + n })),
    item("bought", "mug", { paid: 9 }), item("bought", "candle"), item("winner", "mug", { like: like(4, 4), rate: 0.9 }), item("sells", "sock", { direction: "phoi_moi", strongHere: 2 }),
  ];
  const batch = takeBatch(open, 6);
  assert.deepEqual(batch.map((i) => i.niche), ["bought", "bought", "winner", "sells", "untried49", "untried48"]);
  assert.equal(takeBatch(open, 1000).length, open.length);
  assert.deepEqual(open.slice(-4).map(tierOf), [0, 3, 1, 2]);
  assert.equal(takeBatch([item("big", "mug"), item("big", "candle")], 1).length, 2);
});

test("chia đợt ưu tiên tốt trước: hết nhóm tốt mới tới nhóm chưa thử", () => {
  const good = Array.from({ length: 4 }, (_, n) => item(`sells${n}`, "sock", { direction: "phoi_moi", strongHere: 2 }));
  const open = [...Array.from({ length: 9 }, (_, n) => item(`untried${n}`, "mug")), ...good];
  assert.equal(takeBatch(open, 4).filter((i) => tierOf(i) < 3).length, 2, "cách cũ chia đều");
  assert.ok(takeBatch(open, 4, true).every((i) => tierOf(i) < 3));
  assert.equal(takeBatch(open, 6, true).filter((i) => tierOf(i) === 3).length, 2, "còn chỗ thì lấy tiếp nhóm sau");
  assert.equal(takeBatch(open, 1000, true).length, open.length);
});

test("chia đợt: cùng mức bằng chứng thì phôi dễ có đi trước, món mang sang thử đi lượt cuối", () => {
  const sells = (niche: string, level: 1 | 2 | 3) => item(niche, "sock", { direction: "phoi_moi", strongHere: 4 - level, source: { level } });
  assert.deepEqual(takeBatch([sells("c", 3), sells("b", 2), sells("a", 1)].reverse()).map((i) => i.niche), ["a", "b", "c"]);
  const carry = item("horse", "sticker", { direction: "phoi_moi", enough: false, strongHere: 0, soldAt: ["cat", "dog"] });
  assert.equal(tierOf(carry), 4);
  assert.equal(tierOf({ ...carry, enough: true }), 3);
  assert.deepEqual(takeBatch([carry, item("x", "mug")]).map((i) => i.niche), ["x", "horse"]);
});

const facts = (more: Partial<ReasonFacts> = {}): ReasonFacts => ({ seen: () => true, pages: ["mahjong water bottle"], hasCost: () => false, kept: () => false, ...more });
test("lý do bỏ: chặn câu nói điều chưa kiểm", () => {
  const issues = (reason: string, more?: Partial<ReasonFacts>, niche = "mahjong") => reasonIssues([{ niche, phoi: "water bottle", reason }], facts(more));
  assert.deepEqual(issues("Đã mở trang 1: kín bình mahjong"), []);
  assert.match(issues("Đã mở trang 1: kín bình disc golf", {}, "disc golf")[0], /chưa mở trang 1/);
  assert.deepEqual(issues("Bỏ theo giá, chưa mở trang 1 Amazon", {}, "disc golf"), []);
  assert.match(issues("Giá thấp, sau phí không còn lãi")[0], /chưa có giá xưởng/);
  assert.deepEqual(issues("Giá thấp, sau phí không còn lãi", { hasCost: () => true }), []);
  assert.match(issues("Khách mua bình của hãng", { seen: () => false })[0], /xem-cap/);
});
test("lý do bỏ: món có từ ba mẫu bán chạy thì phải mở trang 1", () => {
  const issues = (strong: number, niche: string) => reasonIssues([{ niche, phoi: "water bottle", reason: "Khách mua bình của hãng, chưa mở trang 1 Amazon" }], facts({ strong: () => strong }));
  assert.match(issues(3, "disc golf")[0], /phải mở trang 1/);
  assert.deepEqual(issues(2, "disc golf"), []);
  assert.deepEqual(issues(3, "mahjong"), []);
});
test("lý do bỏ: một câu không dán được cho quá năm ngách, trừ ngách đã giữ ở phôi khác", () => {
  const rows = ["a1", "b2", "c3", "d4", "e5", "f6"].map((niche) => ({ niche, phoi: "mug", reason: "Cốc đã nhiều mẫu" }));
  assert.match(reasonIssues(rows, facts())[0], /Một câu dùng cho 6 ngách/);
  assert.deepEqual(reasonIssues(rows.slice(1), facts()), []);
  assert.deepEqual(reasonIssues(rows, facts({ kept: () => true })), []);
});

const report = (ideas: Array<[string, string, string?]>, more: Partial<AppReport> = {}) => ({
  store: "X", ideas: ideas.map(([niche, phoi, direction = "ngach_moi"]) => ({ niche, phoi, direction })), phoi: [], rejected: [], later: [], notes: "cũ", ...more,
}) as unknown as AppReport;
test("gộp phần làm thêm: giữ nguyên ý cũ, chỉ nối ý mới, cặp thành ý thì rời mục bỏ và để sau", () => {
  const live = report([["nurse", "mug"]], { later: [{ niche: "golf", phoi: "mug", reason: "r", missing: "m" }], rejected: [{ niche: "italy, hawaii", phoi: "mug", reason: "r" }, { niche: "cat", phoi: "mug", reason: "r" }] });
  const extra = report([["nurse", "mug"], ["golf", "mug"], ["dad", "mug", "hien_co"]], { notes: "mới", later: [{ niche: "cat", phoi: "mug", reason: "r", missing: "m" }], rejected: [{ niche: "dog", phoi: "mug", reason: "r" }] });
  const { report: out, added } = mergeReports(live, extra);
  assert.deepEqual(added, [{ niche: "golf", phoi: "mug" }]);
  assert.deepEqual(out.ideas.map((i) => i.niche), ["nurse", "golf"]);
  assert.deepEqual(out.later!.map((i) => i.niche), ["cat"]);
  assert.deepEqual(out.rejected.map((i) => i.niche), ["italy, hawaii", "dog"]);
  assert.equal(out.notes, "cũ");
});
test("gộp bản nháp: chỉ ý mới ghi là gợi ý, ý cũ và cặp đang bán không bị gắn", () => {
  const { report: out } = mergeReports(report([["nurse", "mug"]]), asTips(report([["nurse", "mug"], ["golf", "mug"]])));
  assert.deepEqual(out.ideas.map((i) => [i.niche, i.tip ?? false]), [["nurse", false], ["golf", true]]);
  assert.equal(asTips(report([["dad", "mug", "hien_co"]])).ideas[0].tip, undefined);
});
test("so hai bản: thứ tự trường không tính là khác; trùng store khác tính theo loại món", () => {
  assert.deepEqual(reportDiff({ a: 1, b: { c: 2, d: 3 } } as never, { b: { d: 3, c: 2 }, a: 1 } as never), []);
  assert.deepEqual(reportDiff(report([["a", "mug"]]), report([["b", "mug"]])), ["ideas"]);
  assert.deepEqual(sameElsewhere([{ niche: "nurse", phoi: "11oz ceramic mug" }], [{ niche: "nurses", phoi: "mug", store: "Y" }, { niche: "nurse", phoi: "candle", store: "Z" }]).map((s) => s.store), ["Y"]);
});
test("trang 1: chữ đếm ô là tên ngách, bỏ tên món", () => {
  assert.equal(nicheWords("mahjong water bottle"), "mahjong");
  assert.equal(nicheWords("disc golf water bottle"), "disc golf");
  assert.equal(nicheWords("personalized nurse christmas ornament"), "nurse");
  assert.equal(nicheWords("water bottle"), "water bottle");
});
test("bản nháp: bỏ phải có lý do; gửi thêm khi chưa duyệt thì cộng dồn", () => {
  const body = { storeId: "s", at: "2026-12-29T10:00:00.000Z", action: "approve" };
  assert.deepEqual(parseDraftAction(body), { ...body, reason: null });
  assert.equal(typeof parseDraftAction({ ...body, action: "discard", reason: " " }), "string");
  assert.equal(typeof parseDraftAction({ ...body, at: "hôm qua" }), "string");
  const note = (niche: string, rest: number) => ({ added: [{ niche, phoi: "mug" }], same: [], checked: 10, rest });
  assert.deepEqual(joinNotes(null, note("a", 5)), note("a", 5));
  assert.deepEqual(joinNotes(note("a", 5), { ...note("b", 2), added: [{ niche: "a", phoi: "mug" }, { niche: "b", phoi: "mug" }] }), { added: [{ niche: "a", phoi: "mug" }, { niche: "b", phoi: "mug" }], same: [], checked: 20, rest: 2 });
});

const row = (more: Partial<HistoryRow> = {}) => ({ phoi: "mug", niche_key: "", status: "rejected", reason: "đoán", reviewed_metrics: null, first_seen_at: new Date(0), reviewed_at: new Date(), by_team: false, ...more }) as HistoryRow;
test("cặp AI bỏ dù số liệu tốt: chỉ báo cặp có bằng chứng, còn ít người bán, không phải team bỏ", () => {
  const items = [
    item("weak", "mug"), item("sells", "mug", { direction: "phoi_moi", strongHere: 3 }), item("crowded", "mug", { like: like(9, 9), crowd: 30 }), item("winner", "mug", { like: like(9, 9) }),
    item("team", "mug", { like: like(9, 9) }), item("bought", "mug", { paid: 8 }), item("kept", "mug", { paid: 8 }),
  ];
  const history = new Map(items.map((i) => [pairId(i.phoi, nicheKey(i.niche)), row({ by_team: i.niche === "team", status: i.niche === "kept" ? "proposed" : "rejected" })]));
  const { doubt, total } = doubtsOf(items, history);
  assert.deepEqual(doubt.map((d) => d.niche), ["bought", "winner", "sells"]);
  assert.match(doubt[1].sign, /9\/9/);
  assert.equal(total, 3);
  const many = Array.from({ length: 20 }, (_, n) => item(`zz${n}`, "mug", { paid: 8 }));
  const all = doubtsOf(many, new Map(many.map((i) => [pairId(i.phoi, nicheKey(i.niche)), row()])));
  assert.deepEqual([all.doubt.length, all.total], [DOUBT_MAX, 20]);
});
test("team mở lại: lần quét sau đưa lại, vào đợt đầu tiên, phải mở trang 1 mới được bỏ nữa", () => {
  const now = { crowd: 1, item: 1, gift: 1 };
  assert.equal(reviewNeed(row({ status: "new", by_team: true }), now, new Date()), "team mở lại");
  assert.equal(reviewNeed(row({ status: "new" }), now, new Date()), "chưa xét");
  assert.equal(takeBatch([item("bought", "mug", { paid: 99 }), item("again", "mug", { reopened: true })], 1)[0].niche, "again");
  const issues = (niche: string) => reasonIssues([{ niche, phoi: "water bottle", reason: "Khách mua bình của hãng" }], facts({ reopened: () => true }));
  assert.match(issues("disc golf")[0], /Team đã mở lại/);
  assert.deepEqual(issues("mahjong"), []);
  assert.equal(typeof parseReopen({ storeId: "s", at: "2026-12-30T00:00:00Z", niche: "a" }), "string");
  const into = (niche: string) => ({ added: [], same: [], checked: 1, rest: 0, entered: [{ niche, phoi: "mug" }] });
  assert.deepEqual(joinNotes(into("a"), into("b")).entered!.map((p) => p.niche), ["a", "b"]);
  const d = (niche: string) => ({ niche, phoi: "mug", sign: "s", reason: "r" });
  const note = (niche: string) => ({ added: [], same: [], checked: 1, rest: 0, doubt: [d(niche)], doubtTotal: 1 });
  assert.deepEqual(joinNotes(note("a"), note("b")), { added: [], same: [], checked: 2, rest: 0, doubt: [d("a"), d("b")], doubtTotal: 2 });
});
