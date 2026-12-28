import assert from "node:assert/strict";
import { test } from "node:test";

import type { AppIdea, AppReport } from "../lib/rnd/store-agent/app-report";
import { demandGroup, demandWords, filterMarket, pageOneOf, strayKin, withoutStrayKin, type Demand, type MarketAsin, type ProductResult } from "../lib/rnd/store-agent/core";
import { easter, missedOccasion, occasionDemand, oneTime, planLaunchMonth, reviewReport, staleSources, targetShare, wrongTop } from "../lib/rnd/store-agent/review";

const NOW = new Date("2026-12-26T00:00:00Z");
const asin = (id: string, title: string, niche = "grandma"): MarketAsin => ({ asin: id, niche, pt: "jewelry dish", material: "ceramic", form: "", title, sales: 60, basis: "asin", price: 16, reviews: 5, age: 100, parent: null });
const demand = (item: Array<[string, number]>, gift: Array<[string, number]> = [], niche = ["x"]): Demand => {
  const group = (l: Array<[string, number]>, min: number) => demandGroup(l.map(([keyword, volume]) => ({ keyword, volume, date: null, products: null })), min);
  return { item: group(item, 5000), gift: group(gift, 10000), from: null, to: null, terms: { niche, item: [], gift: [], not: [] }, other: [] };
};
const idea = (o: Partial<AppIdea>): AppIdea => ({ direction: "ngach_moi", niche: "boston", phoi: "glass ornament", decision: "Nên làm", label: "Nên làm", reason: "", plan: [], risk: "", launch: null, ...o } as AppIdea);
const report = (ideas: AppIdea[], rejected: AppReport["rejected"] = []): AppReport => ({ store: "X", year: 2026, lastMonth: 11, marketDate: "2026-12-25", notes: "Số bán dừng ở tháng 11.", generatedAt: NOW.toISOString(), ideas, rejected } as unknown as AppReport);
const problems = (r: AppReport) => reviewReport(r).map((i) => i.problem).join("\n");

test("bà cố, mẹ chồng, mẹ đỡ đầu không được đếm cho bà, mẹ", () => {
  const f = { pt: "jewelry dish", text: "grandma" };
  const market = [asin("A", "Great Grandma Gifts Jewelry Dish"), asin("B", "Gifts for Grandma, Great Grandma Jewelry Dish"), asin("C", "New Grandma Ring Dish"), asin("D", "Great Gift for Grandma Ring Dish")];
  assert.deepEqual(filterMarket(market, f).map((a) => a.asin), ["B", "C", "D"]);
  assert.deepEqual(demandWords(["great grandma gifts", "great-grandmother gifts", "grandma gifts", "great gifts for grandma"], f).gift, ["grandma gifts", "great gifts for grandma"]);
  assert.deepEqual(demandWords(["daughter in law wedding gift", "daughter wedding gift", "step daughter wedding gift"], { text: "daughter wedding" }).gift, ["daughter wedding gift"]);
  const hits = market.map((a, position) => ({ asin: a.asin, title: a.title, priceText: "", image: "", sponsored: false, position }));
  assert.equal(pageOneOf("grandma jewelry dish", "2026-12-26", hits, f).onNiche, 3);
});

test("ngách tự nó là người nhận đó thì vẫn đếm đủ", () => {
  assert.equal(filterMarket([asin("A", "Sister in Law Ring Dish", "sister in law")], { text: "sister in law" }).length, 1);
  assert.equal(withoutStrayKin("Godmother Gifts", "godmother|god mother"), "Godmother Gifts");
  // con riêng gọi bằng step hoặc bonus
  assert.deepEqual(strayKin("stepdaughter|bonus daughter", "bonus daughter"), []);
  assert.deepEqual(strayKin("new grandma|great grandma", "grandparents"), ["bà cố, ông cố"]);
});

test("lịch lên kệ phải kịp dịp đã hứa", () => {
  assert.deepEqual([easter(2026), easter(2027)], [{ month: 4, day: 5 }, { month: 3, day: 28 }]);
  assert.equal(missedOccasion("Lên kệ tháng 2 để kịp mùa rửa tội dịp Phục sinh và Ngày của Mẹ", NOW), "Phục sinh");
  assert.equal(missedOccasion("Lên kệ tháng 2 để kịp Ngày của Mẹ", NOW), null);
  assert.equal(missedOccasion("Lên kệ tháng 4 để kịp mùa ra trường tháng 5 và 6", NOW), "tháng 5");
  assert.equal(missedOccasion("Lên kệ tháng 3 nếu kịp nguồn", NOW), null);
  assert.equal(planLaunchMonth(["Làm 1 mẫu", "Đợt 1 lên kệ trong tháng 2"]), 2);
});

test("lên kệ mà đặt hàng bây giờ cũng không kịp thì phải dời, trừ khi dùng hàng đang có", () => {
  const order = { launch: "2/2027", safe: "2026-11-03", last: "2026-12-07", late: "last", arrive: "2027-02-22" };
  const say = (o: Partial<AppIdea>, late = order) => problems(report([idea({ plan: ["Lên kệ tháng 2, bán quanh năm"], cost: { facts: { order: late } } as unknown as AppIdea["cost"], ...o })]));
  assert.match(say({}), /lên kệ tháng 2\/2027 không kịp hàng: phải đặt từ 07\/12\/2026, nay đặt thì 22\/02\/2027 mới vào kho/);
  assert.equal(say({ plan: ["Lên kệ tháng 2, dùng hàng đang có"] }), "");
  assert.equal(say({ direction: "hien_co" }), "");
  assert.equal(say({}, { ...order, late: "safe" }), "");
});
test("soát ra lời văn chọi với số", () => {
  const like = { name: "địa danh", win: 11, tested: 14 } as AppIdea["like"];
  const boston = idea({ like, reason: "Nơi nhiều người gõ đúng tên nhất trong nhóm.", demand: demand([["boston ornament", 6463]]) });
  const chicago = idea({ niche: "chicago", like, demand: demand([["chicago ornament", 17626]]) });
  assert.match(problems(report([boston, chicago])), /chicago có 17,626/);
  assert.equal(problems(report([boston, idea({ niche: "nashville", like, demand: demand([["nashville ornament", 5400]]) })])), "");
  assert.match(problems(report([idea({ risk: "Gần như chỉ bán từ tháng 9 tới tháng 11." })])), /dừng đúng tháng 11/);
  assert.equal(problems(report([idea({ risk: "Gần như chỉ bán từ tháng 9 tới tháng 10." })])), "");
  assert.match(problems(report([idea({ plan: ["Lên kệ tháng 2"], launch: { by: "9/2027", late: false } })])), /tháng 2, thẻ lại in mốc 9\/2027/);
  assert.match(problems(report([idea({ niche: "grandparents", demand: demand([], [["great grandma gifts", 9]], ["new grandma", "great grandma"]) })])), /bà cố/);
});

test("soát ra ý giữ chọi với danh sách loại", () => {
  const phoi = "ceramic tray";
  assert.match(problems(report([idea({ niche: "godmother", phoi })], [{ niche: "god mother", phoi, reason: "Để sau." }])), /vừa nằm trong ý đang giữ/);
  assert.match(problems(report([], [{ niche: "sobriety", phoi, reason: "Có người mua. Không có mẫu pha lê nào bán mạnh." }])), /không bị chấm theo số đó/);
  assert.equal(problems(report([], [{ niche: "sobriety", phoi, reason: "Trang đầu đã kín. Không có mẫu nào bán mạnh." }])), "");
  assert.match(problems(report([], [
    { niche: "son in law", phoi: "glass ornament", reason: "Thử tumbler trước vì bán quanh năm." }, { niche: "son in law", phoi: "20oz tumbler", reason: "Trang đầu đã kín." },
  ])), /tumbler cho ngách này cũng đã loại/);
});

test("mẫu vẽ cho dịp hẹp: tách riêng lượt tìm có nhắc dịp đó", () => {
  const d = demand([], [["granddaughter gifts", 80000], ["granddaughter graduation gifts", 830]], ["granddaughter"]);
  assert.deepEqual(occasionDemand("granddaughter", ["Làm 1 mẫu: bà gửi cháu gái ngày ra trường"], d), { vi: "ra trường", volume: 830, total: 80830 });
  // Dịp chính là ngách, hoặc chỉ nhắc tới mẫu gốc, thì không tách
  assert.equal(occasionDemand("graduation", ["Mẫu 1: ngày ra trường"], d), null);
  assert.equal(occasionDemand("first job", ["Mẫu 1: cốc cà phê, cùng kiểu với mẫu ra trường đang win"], d), null);
});

test("số cũ so với ngày lập thì phải nói ra; có tháng chưa chốt sổ thì tính theo ngày đơn cuối", () => {
  const base = { year: 2026, lastMonth: 11, openTo: null, marketDate: "2026-12-25", generatedAt: NOW.toISOString(), notes: "" };
  assert.match(staleSources(base).join(), /dừng trước ngày lập 26 ngày/);
  assert.deepEqual(staleSources({ ...base, notes: "Số bán của store dừng ở ngày 25/11 vì đơn chưa được nhập." }), []);
  assert.deepEqual(staleSources({ ...base, lastMonth: 12, openTo: "2026-12-24" }), []);
  assert.match(staleSources({ ...base, lastMonth: 12, openTo: "2026-12-24", marketDate: "2026-11-20" }).join(), /thị trường cũ 36 ngày/);
  assert.match(staleSources({ ...base, lastMonth: 12, openTo: "2026-12-24", marketDate: null }).join(), /không rõ số thị trường/);
});

test("nhãn khuyên làm tiếp không được đi với lời bảo ngừng, hay với dịp chỉ có một lần", () => {
  const now = idea({ direction: "hien_co", niche: "army", label: "Còn tiềm năng" });
  assert.match(problems(report([{ ...now, reason: "Bán nốt hàng có năm, không vẽ thêm." }])), /chọi với câu "Bán nốt"/);
  assert.match(problems(report([{ ...now, niche: "250th anniversary" }])), /dịp chỉ có một lần/);
  assert.equal(problems(report([{ ...now, niche: "250th anniversary", label: "Dịp một lần, không thêm mẫu", reason: "Không vẽ thêm." }])), "");
  assert.equal(problems(report([{ ...now, reason: "Chỉ dùng chữ, không vẽ phù hiệu." }])), "");
  assert.deepEqual(["50th anniversary", "class of 2027", "class of 2026"].map((n) => oneTime(n, NOW)), [false, false, true]);
});

test("một lời khách chỉ làm bằng chứng cho một ý", () => {
  const edge = { seen: "", gap: "", ours: "", worth: "", quotes: [{ asin: "B0", text: "Good quality for the guy who has everything" }] };
  assert.match(problems(report([idea({ niche: "sheriff", edge }), idea({ niche: "national guard", edge })])), /đã dùng ở ý sheriff × glass ornament/);
  assert.equal(problems(report([idea({ niche: "sheriff", edge })])), "");
});

test("câu xếp hạng phải đúng với số từng SKU", () => {
  const sku = (name: string, niche: string, perItem: number, q = 500) => ({ sku: name, niche, phoi: "bullet tumbler", totals: { perItem, q } }) as unknown as ProductResult;
  const base = [{ niche: "christian", phoi: "bullet tumbler", profit: 10 }] as AppIdea["base"];
  const skus = [sku("NAVY", "navy", 13.12), sku("GOD", "christian", 12.23), sku("ITBAN", "army", 20, 5)];
  assert.match(wrongTop("Mẫu Man of God lãi mỗi cái cao nhất trong các cốc viên đạn.", { base }, [], skus) ?? "", /NAVY/);
  assert.equal(wrongTop("Lãi mỗi cái cao nhất trong các cốc viên đạn.", { base }, [], [skus[1], skus[2]]), null, "mẫu bán vài cái không đem ra xếp hạng");
  assert.equal(wrongTop("Lãi mỗi cái thuộc loại cao nhất.", { base }, [], skus), null);
  assert.equal(wrongTop("Khay mẹ cô dâu và mẹ chú rể là hai khay lãi nhất của store.", { base }, [{ niche: "marine", phoi: "bullet tumbler", profit: 99 }] as AppReport["wins"], []), null);
  assert.match(wrongTop("Cặp lãi nhất store.", { base }, [{ niche: "marine", phoi: "bullet tumbler", profit: 99 }, ...base] as AppReport["wins"], []) ?? "", /marine/);
});

test("mẫu đề xuất hẹp hơn nhóm đã cộng: tách riêng lượt gọi đúng mẫu", () => {
  const cards = demand([["anniversary card", 28722], ["anniversary card for husband", 23257], ["anniversary card for son and daughter in law", 740]]);
  assert.deepEqual(targetShare([{ text: "son and daughter in law anniversary" }], cards), { volume: 740, total: 52719, enough: false });
  assert.equal(targetShare([{ text: "anniversary card" }], cards), null, "gọi đúng cả nhóm thì không tách");
  assert.equal(targetShare(undefined, cards), null);
  assert.equal(targetShare([{ text: "son in law" }], demand([["son in law card", 6000], ["anniversary card", 20000]]))?.enough, true);
});

test("ghi chú là danh sách việc, không phải một khối chữ; câu đoán về kho bị bắt khi store có số tồn", () => {
  const base = report([]);
  assert.match(problems({ ...base, notes: `Số bán dừng ở tháng 11. ${"Giải thích thêm. ".repeat(40)}` }), /mỗi dòng một việc/);
  assert.match(problems({ ...base, notes: Array(9).fill("Một việc.").join("\n"), about: "Số bán dừng ở tháng 11." }), /tối đa 7 dòng/);
  assert.equal(problems({ ...base, notes: "Nhập lại cốc lục quân.\nLên kệ tháng 3.", about: "Số bán dừng ở tháng 11." }), "");
  const guess = { ...base, about: "Nhiều khả năng do hết hàng." };
  assert.match(problems({ ...guess, stock: [] }), /đoán về kho/);
  assert.doesNotMatch(problems({ ...guess, stock: null }), /đoán về kho/);
});
