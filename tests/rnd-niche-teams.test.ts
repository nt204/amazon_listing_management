import assert from "node:assert/strict";
import test from "node:test";
import { lockedBy, ownersOf, parseNicheTeams } from "../lib/rnd/store-agent/niche-teams";

const years = [1, 5, 10, 20, 25, 50].map((y) => `${y}th Anniversary`);
const cols = [
  [...years, "Pickle", "Plant Lover", "Firefighter", "Shark", "Correctional", "90th Birthday"],
  ["250th Anniversary", "Pickleball", "Golf", "Marine", "Home", "Horse", "Hunting", "Christmas"],
  ["Mother in Bride", "250th USA", "Birthday", "Grandma", "Plant", "Cancer", "Bird"],
];
const csv = [",TIÊU ĐỀ,,,,,,,,,", '"TEAM 1 (BOZSPACER+WARMSTOREY) ",,,,,TEAM 2 (LIMIMA+FASTPEACE),,,,,TEAM 3 (MALFIRST),,,', 'STT,Niche,"Độ phủ\n(tổng SKU)",SKU,,STT,Niche,a,b,,STT,Niche,a,b',
  ...Array.from({ length: 12 }, (_, i) => cols.map((c) => (c[i] ? `${i + 1},${c[i]},2,2` : ",,,")).join(",,"))].join("\n");
const teams = parseNicheTeams(csv, { EKASPEEK: 3 });
const who = (niche: string) => ownersOf(niche, teams);

test("đọc sheet: ba khối cột, store thêm ngoài sheet", () => {
  assert.deepEqual(teams.map((t) => [t.team, t.stores, t.niches.length]), [[1, ["BOZSPACER", "WARMSTOREY"], 12], [2, ["LIMIMA", "FASTPEACE"], 8], [3, ["MALFIRST", "EKASPEEK"], 7]]);
  assert.throws(() => parseNicheTeams("a,b\n1,2"), /tên team/);
});

test("ngách của team khác thì khoá, ngách mới thì mọi team làm được", () => {
  assert.deepEqual(lockedBy("pickleball", "BOZSPACER", teams), [2]);
  assert.equal(lockedBy("pickleball", "LIMIMA", teams), null);
  for (const niche of ["otter", "mahjong", "first apartment"]) for (const store of ["BOZSPACER", "LIMIMA", "EKASPEEK"]) assert.equal(lockedBy(niche, store, teams), null);
});

test("tên dài hơn vẫn thuộc ngách đã phân, tên chung chỉ khoá đúng tên đó", () => {
  assert.deepEqual([who("retired firefighter"), who("breast cancer"), who("great grandma"), who("us marine corps"), who("correctional officer")], [[1], [3], [3], [2], [1]]);
  assert.deepEqual([who("new home"), who("21st birthday"), who("bird watching"), who("twins first christmas")], [[], [], [], []]);
  assert.deepEqual([who("birthday"), who("90th birthday"), who("home"), who("christmas")], [[3], [1], [2], [2]]);
  assert.deepEqual([who("disc golf"), who("sea horse"), who("rocking horse"), who("pickle"), who("pickle ball")], [[], [], [], [1], [2]]);
});

test("ngày cưới gộp mọi năm thuộc team giữ các năm, 250 năm lập quốc là chuyện khác", () => {
  assert.deepEqual([who("wedding anniversary"), who("50th wedding anniversary"), who("12th anniversary")], [[1], [1], [1]]);
  assert.deepEqual([who("250th anniversary us"), who("mother of the bride"), who("plant")], [[2, 3], [3], [1, 3]]);
});
