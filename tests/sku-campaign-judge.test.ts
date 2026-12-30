import assert from "node:assert/strict";
import test from "node:test";
import {
  visibilityBlockers, isNewCampaign, pickVisibilityTests, VISIBILITY_TESTS, type VisibilityInput,
  bidCapFor, campaignFamily, isOffSeason, judgeCampaign, offSeasonShare, judgeTarget, salesPace, scaleBlockers, seasonAt, suggestNewCampaigns, targetText, wasteTermAction,
  type CampaignInput, type ScaleContext, type TargetInput,
} from "../lib/ppc/sku-campaign-judge";

const ok: ScaleContext = { profitBeforeAds: 10, daysOfCover: 90, seasonNow: 1, offSeasonShare: null };
const camp = (o: Partial<CampaignInput>): CampaignInput => ({
  enabled: true, clicks: 100, orders: 10, spend: 60, dailyBudget: 10, daysSinceChange: null, profitableTargets: 1, ...o,
});
const target = (o: Partial<TargetInput>): TargetInput => ({
  bid: 1, clicks: 40, orders: 5, spend: 30, cap: null, daysSinceChange: null, rule: null, ...o,
});

test("nhận loại camp và trần bid: SB chỉ được 80% Max Bid", () => {
  assert.equal(campaignFamily("ABC SP04 Auto Mug"), "SP04");
  assert.equal(campaignFamily("ABC VIDEO Exact"), "SB05");
  assert.equal(bidCapFor("ABC SB05 VIDEO", 1), 0.8);
  assert.equal(bidCapFor("ABC SP03 KW Exact", 1), 1);
  assert.equal(bidCapFor("ABC SP03", null), null);
  assert.equal(targetText("Our+First+Christmas"), "our first christmas");
});

test("camp ít click chưa kết luận; đủ 30 click không đơn thì tắt kèm phần được mất", () => {
  assert.equal(judgeCampaign(camp({ clicks: 8, orders: 0 }), ok, 30).verdict, "CHƯA KẾT LUẬN");
  assert.equal(judgeCampaign(camp({ clicks: 20, orders: 0 }), ok, 30).verdict, "GIỮ");
  const off = judgeCampaign(camp({ clicks: 30, orders: 0, spend: 45 }), ok, 30);
  assert.equal(off.verdict, "TẮT");
  assert.deepEqual("ifPaused" in off && off.ifPaused, { savedSpend: 45, lostOrders: 0, profitChange: 45 });
});

test("camp lỗ: còn target lãi thì siết, vừa chỉnh thì chờ, siết rồi vẫn lỗ mới tắt", () => {
  const losing = { orders: 5, spend: 80 };
  assert.equal(judgeCampaign(camp({ ...losing, daysSinceChange: 40, profitableTargets: 1 }), ok, 30).verdict, "SIẾT");
  assert.equal(judgeCampaign(camp({ ...losing, daysSinceChange: null, profitableTargets: 0 }), ok, 30).verdict, "SIẾT");
  assert.equal(judgeCampaign(camp({ ...losing, daysSinceChange: 5, profitableTargets: 0 }), ok, 30).verdict, "GIỮ");
  // Chỉnh sau ngày cuối báo cáo: số liệu chưa phản ánh.
  assert.equal(judgeCampaign(camp({ ...losing, daysSinceChange: -3, profitableTargets: 0 }), ok, 30).verdict, "GIỮ");
  assert.equal(judgeCampaign(camp({ ...losing, daysSinceChange: 14, profitableTargets: 0 }), ok, 30).verdict, "TẮT");
});

test("tăng ngân sách chỉ khi có lãi, gần hết ngân sách, còn hàng và còn mùa", () => {
  const full = camp({ orders: 40, spend: 285 }); // 9,5$/ngày trên ngân sách 10$
  const up = judgeCampaign(full, ok, 30);
  assert.equal(up.verdict, "TĂNG NGÂN SÁCH");
  assert.equal("newDailyBudget" in up && up.newDailyBudget, 12);
  assert.equal(judgeCampaign(camp({ orders: 40, spend: 60 }), ok, 30).verdict, "GIỮ");
  assert.equal(judgeCampaign(full, { ...ok, daysOfCover: 16 }, 30).verdict, "GIỮ");
  assert.equal(judgeCampaign(full, { ...ok, seasonNow: 0.23 }, 30).verdict, "GIỮ");
});

test("thiếu chi phí: không kết luận lãi lỗ", () => {
  assert.equal(judgeCampaign(camp({}), { ...ok, profitBeforeAds: null }, 30).verdict, "CHƯA KẾT LUẬN");
  assert.equal(scaleBlockers({ profitBeforeAds: -1, daysOfCover: null, seasonNow: null, offSeasonShare: null }).length, 1);
});

test("target: vượt trần hạ về trần, đổi tối đa 20%, thiếu hàng không tăng", () => {
  assert.deepEqual([judgeTarget(target({ bid: 1.5, cap: 0.8 }), ok)].map((r) => [r.action, r.newBid]), [["GIẢM", 0.8]]);
  const up = { type: "BID_INCREASE" as const, newBid: 1.5 };
  assert.equal(judgeTarget(target({ rule: up, cap: 2 }), ok).newBid, 1.2);
  assert.equal(judgeTarget(target({ rule: up, cap: 2 }), { ...ok, daysOfCover: 10 }).action, "GIỮ");
  assert.equal(judgeTarget(target({ rule: up, cap: 2, daysSinceChange: 5 }), ok).action, "GIỮ");
  assert.equal(judgeTarget(target({ clicks: 8, orders: 0 }), ok).action, "GIỮ");
  assert.equal(judgeTarget(target({ clicks: 35, orders: 0 }), ok).action, "TẮT");
});

test("target lỗ không có luật: hạ về CPC hòa vốn, không quá 20%", () => {
  // CVR 12,5% × 10$ = CPC hòa vốn 1,25$; đang trả 1,4$ → hạ khoảng 11%.
  const small = judgeTarget(target({ bid: 2, orders: 5, spend: 56 }), ok);
  assert.equal(small.action, "GIẢM");
  assert.ok(Math.abs(small.newBid! - 1.79) < 0.011);
  assert.equal(judgeTarget(target({ bid: 2, orders: 5, spend: 200 }), ok).newBid, 1.6);
});

test("lên camp: bỏ từ đã có Exact, chặn khi hết mùa", () => {
  const input = {
    activeFamilies: ["SP03"], exactKeywords: new Set(["dad mug"]), targetedAsins: new Set<string>(), breakEvenAcosPct: 40, maxBid: 0.9, context: ok, today: "2026-12-30", averageCpc: 1.2,
    terms: [
      { term: "dad mug", clicks: 20, orders: 3, spend: 20, acosPct: 20 },
      { term: "best dad mug", clicks: 20, orders: 3, spend: 24, acosPct: 25 },
      { term: "christmas dad mug", clicks: 30, orders: 6, spend: 20, acosPct: 12 },
      { term: "funny dad mug", clicks: 1, orders: 2, spend: 1, acosPct: 2 },
      { term: "mug", clicks: 50, orders: 2, spend: 60, acosPct: 80 },
      { term: "b0abcdef12", clicks: 12, orders: 2, spend: 6, acosPct: 12 },
    ],
  };
  const s = suggestNewCampaigns(input);
  assert.equal(s.allowed, true);
  assert.deepEqual(s.exactForSp03.map((t) => [t.term, t.startBid]), [["best dad mug", 0.9]]);
  assert.deepEqual(s.asinsForSp02.map((t) => t.term), ["b0abcdef12"]);
  assert.deepEqual(s.newAuto, { type: "SP04 Auto", startBid: 0.9 });
  assert.equal(s.stopWhen.maxLoss, 30);
  assert.equal(suggestNewCampaigns({ ...input, context: { ...ok, seasonNow: 0.23 } }).allowed, false);
});

test("mùa lấy theo hôm nay; tốc độ bán so 7 với 30 ngày", () => {
  const forecast = [{ from: "2026-11-01", to: "2026-11-30", timesRecent30Days: 2 }, { from: "2026-12-26", to: "2027-01-24", timesRecent30Days: 0.23 }];
  assert.equal(seasonAt("2026-12-30", forecast, true), 0.23);
  assert.equal(seasonAt("2027-03-01", forecast, true), null);
  assert.equal(seasonAt("2026-12-30", forecast, false), null);
  const sales = new Map(Array.from({ length: 30 }, (_, age) => [age, age < 7 ? 1 : 2] as [number, number]));
  const pace = salesPace(sales);
  assert.equal(pace.perDay7, 1);
  assert.equal(pace.trend, "CHẬM ĐI");
  assert.equal(pace.lastYearChange7vs30Pct, null);
  assert.equal(salesPace(new Map([[0, 5]])).trend, "CHƯA ĐỦ SỐ BÁN");
});

test("từ khóa dịp lễ: hết mùa theo ngày, chặn đẩy khi quá nửa số đơn đã hết mùa", () => {
  assert.equal(isOffSeason("first christmas married ornament", "2026-12-30"), true);
  assert.equal(isOffSeason("first christmas married ornament", "2026-11-10"), false);
  assert.equal(isOffSeason("valentines gift for him", "2026-12-30"), false);
  assert.equal(isOffSeason("valentines gift for him", "2027-03-01"), true);
  assert.equal(isOffSeason("mothers day gift", "2026-12-30"), true);
  assert.equal(isOffSeason("gift for mom", "2026-12-30"), false);
  const share = offSeasonShare([{ term: "xmas ornament", orders: 6 }, { term: "new home gift", orders: 4 }], "2026-12-30");
  assert.equal(share, 0.6);
  assert.equal(scaleBlockers({ ...ok, seasonNow: null, offSeasonShare: share }).length, 1);
  const up = judgeTarget(target({ rule: { type: "BID_INCREASE", newBid: 1.1 }, offSeason: true }), ok);
  assert.equal(up.action, "GIỮ");
});

test("đổi bid quá nhỏ thì giữ", () => {
  assert.equal(judgeTarget(target({ rule: { type: "BID_DECREASE", newBid: 0.99 } }), ok).action, "GIỮ");
});

test("term đốt tiền sát sản phẩm chỉ giảm bid, không phủ định", () => {
  const sold = ["personalized family christmas ornament", "custom ornaments for family of 3"];
  assert.equal(wasteTermAction("family ornaments personalized", sold), "GIẢM BID");
  assert.equal(wasteTermAction("glass vase", sold), "XEM PHỦ ĐỊNH");
  assert.equal(wasteTermAction("b0abcdef12", sold), "XEM PHỦ ĐỊNH");
});

test("camp gần như không hiển thị: không bảo chờ click; camp mới hoặc vừa chỉnh thì vẫn chờ", () => {
  const starved = { clicks: 1, orders: 1, spend: 0.9, impressions: 42 };
  assert.equal(judgeCampaign(camp(starved), ok, 30).verdict, "THIẾU HIỂN THỊ");
  assert.match(judgeCampaign(camp({ ...starved, clicks: 0, impressions: 0 }), ok, 30).reason, /không hiển thị lần nào/);
  assert.equal(judgeCampaign(camp({ ...starved, isNew: true }), ok, 30).verdict, "CHƯA KẾT LUẬN");
  assert.equal(judgeCampaign(camp({ ...starved, daysSinceChange: 3 }), ok, 30).verdict, "CHƯA KẾT LUẬN");
  assert.equal(judgeCampaign(camp({ ...starved, impressions: 2000 }), ok, 30).verdict, "CHƯA KẾT LUẬN");
  assert.equal(isNewCampaign("ABC SP03 KW Exact 20261225 P01", "2026-12-30"), true);
  assert.equal(isNewCampaign("ABC SP03 KW Exact 20261113 P01", "2026-12-30"), false);
});

test("thử bid cho từ không hiển thị: vài từ, tối đa 20%, trong trần, đủ hàng tới lúc đọc kết quả", () => {
  const t = (o: Partial<VisibilityInput>): VisibilityInput => ({
    ref: "T-1", keyword: "a", campaignVerdict: "THIẾU HIỂN THỊ", impressions: 10, clicks: 0, orders: 0, bid: 0.89, cap: 1.06, daysSinceChange: null, offSeason: false, ...o,
  });
  const many = Array.from({ length: 12 }, (_, i) => t({ ref: `T-${i}`, keyword: `k${i}`, impressions: i }));
  assert.equal(pickVisibilityTests(many, ok).size, VISIBILITY_TESTS);
  assert.equal(pickVisibilityTests([...many, t({ ref: "sold", keyword: "sold", orders: 1, impressions: 1 })], ok).keys().next().value, "sold");
  assert.equal(pickVisibilityTests([t({})], ok).get("T-1"), 1.06);
  assert.equal(pickVisibilityTests([t({ cap: 5 })], ok).get("T-1"), 1.06);
  // 29 ngày hàng không đủ để scale nhưng đủ cho một lần thử 14 ngày.
  assert.equal(pickVisibilityTests([t({})], { ...ok, daysOfCover: 29 }).size, 1);
  assert.equal(pickVisibilityTests([t({})], { ...ok, daysOfCover: 10 }).size, 0);
  assert.equal(pickVisibilityTests([t({})], { ...ok, daysOfCover: null, unitsOnHand: 6 }).size, 0);
  assert.equal(pickVisibilityTests([t({})], { ...ok, daysOfCover: null, unitsOnHand: 20 }).size, 1);
  assert.equal(pickVisibilityTests([t({})], { ...ok, profitBeforeAds: -1 }).size, 0);
  for (const no of [{ cap: null }, { cap: 0.9 }, { offSeason: true }, { daysSinceChange: 5 }, { campaignVerdict: "GIỮ" as const }]) {
    assert.equal(pickVisibilityTests([t(no)], ok).size, 0);
  }
  assert.match(visibilityBlockers([t({ cap: 0.9 }), t({ cap: 0.9 }), t({ offSeason: true })], ok)[0], /^2\/3 từ khóa: bid đã sát/);
  assert.match(visibilityBlockers([t({})], { ...ok, daysOfCover: 5 })[0], /5 ngày hàng/);
});
