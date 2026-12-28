import assert from "node:assert/strict";
import test from "node:test";
import { hasSup, phoiCost, readSupRows, supShort, supsFor, type PhoiLot } from "../lib/rnd/store-agent/phoi-cost";
import { lotText, trialText } from "../lib/rnd/store-agent/report";

const HEAD = ["Mã SP", "Mã Sup", "Tên sản phẩm / phôi", "Ảnh (link)", "Vật liệu & Kích thước", "Phương pháp in", "Giá vốn/unit ($)", "MOQ", "Giá theo bậc SL", "Freight ~/unit ($)", "Lead time (ngày)", "Ưu điểm", "Nhược điểm / rủi ro", "Trạng thái", "RD phụ trách", "Ngày cập nhật"];
const r = (sup: string, name: string, price: string, moq: string, o: Partial<Record<"material" | "freight" | "lead" | "updated" | "id", unknown>> = {}) =>
  [o.id ?? "", sup, name, "", o.material ?? "", "", price, moq, "", o.freight ?? "", o.lead ?? "", "", "", "Đang bán", "", o.updated ?? ""];
const rows = readSupRows([
  ["BẢNG 2"], HEAD,
  r("SUP-01", "Glass Ornament", "1.85", "50", { id: "SP-001", freight: "0.4" }),
  r("BFF", "Circle Glass Ornament", "1.26$", "50", { material: "Thủy tinh", updated: "26/09/2026" }),
  r("Ella", "Glass Ornament", "1.75", "100"),
  r("ELLA", "Glass Ornament", "1.82", "50", { freight: "weight: 115-120g", lead: "Sx: 10 days - đi hàng 20-30 days", updated: "26/09/2026" }),
  r("Ella", "Blanket", "6.29", "30", { material: "Polyester 50x60 inch", freight: "1,35lbs" }),
  r("Ella", "Blanket Hoodie", "10.44", "20"),
  r("BFF", "Tumbler 20 Oz", "3.66$", "50"), r("Ella", "20 Oz Tumbler", "4", "50"), r("Ella", "Bullet Tumbler", "4.6", "50"),
  r("BFF", "Square Ceramic Tray", "1.57$", "100"), r("BFF", "Heart Ceramic Tray", "1.59$", "50"),
  r("Bác Kim Anh", "3D Card", "1.1", "200"), r("Chị Nga Sỏi", "Pepple Card", "1.35$", "50"), r("BFF", "Stained Glass", "4.83", "100"),
  r("Ella", "Hat", "", ""), [], ["", "", "Dòng thiếu sup"],
]);
const show = (phoi: string) => supsFor(rows, phoi).map((s) => `${s.sup} ${s.name} ${s.price}`);

test("file sup: bỏ dòng ví dụ, đọc giá có dấu $, cân nặng ở cột freight, kích thước chỉ khi có số đo", () => {
  assert.equal(rows.length, 14);
  assert.ok(!rows.some((x) => x.sup === "SUP-01"));
  const glass = rows.find((x) => x.price === 1.82)!;
  assert.deepEqual([glass.sup, glass.weight, glass.lead, glass.updated, glass.size], ["Ella", "115-120g", "SX 10 ngày - đi hàng 20-30 ngày", "2026-09-26", null]);
  assert.deepEqual(rows.filter((x) => x.name === "Blanket").map((x) => [x.size, x.weight]), [["Polyester 50x60 inch", "1,35lbs"]]);
  assert.deepEqual(rows.filter((x) => x.name === "Hat").map((x) => [x.price, x.moq]), [[null, null]]);
  assert.throws(() => readSupRows([["a", "b"]]), /tiêu đề/);
});

test("ghép phôi: gồm mọi hình dáng, bỏ dòng cũ không ngày của cùng sup, không lẫn món khác", () => {
  assert.deepEqual(show("glass ornament"), ["BFF Circle Glass Ornament 1.26", "Ella Glass Ornament 1.82"]);
  assert.deepEqual(show("blanket"), ["Ella Blanket 6.29"]);
  assert.deepEqual(show("20oz tumbler"), ["BFF Tumbler 20 Oz 3.66", "Ella 20 Oz Tumbler 4"]);
  assert.deepEqual(show("tumbler 20oz"), show("20oz tumbler"));
  assert.deepEqual(show("3d popup card"), ["Bác Kim Anh 3D Card 1.1"]);
  assert.deepEqual(show("pebble card"), ["Chị Nga Sỏi Pepple Card 1.35"]);
  assert.deepEqual(show("stained glass suncatcher"), ["BFF Stained Glass 4.83"]);
});

test("ghép phôi: không mượn giá món gần giống; món mới gọi tên chung thì lấy cả loại", () => {
  assert.deepEqual(show("34oz bullet tumbler"), []);
  assert.deepEqual(show("acrylic suncatcher"), []);
  assert.deepEqual(show("wine glass"), []);
  assert.deepEqual(supsFor(readSupRows([HEAD, r("Ella", "Stone", "4.82", "40")]), "desk plaque").map((s) => s.name), ["Stone"]);
  assert.deepEqual(show("jewelry tray"), ["BFF Square Ceramic Tray 1.57", "BFF Heart Ceramic Tray 1.59"]);
  assert.equal(supShort(rows, "wine glass"), "file sup chưa có");
  assert.equal(supShort(rows, "blanket"), "Ella $6.29, MOQ 30");
});

test("giá vốn: lô thử chọn sup tốn ít tiền nhất, lô gần nhất lấy theo từng sup", () => {
  const lot = (sup: string, date: string | null, price: number, landed: number | null = price): PhoiLot => ({ sup, date, price, landed, qty: 50 });
  const c = phoiCost(rows, "ceramic tray", [lot("BFF", "2026-07-01", 1.5), lot("BFF", "2026-11-07", 1.57), lot("Ella", null, 1.9, 2.4)]);
  assert.deepEqual(c.trial, { sup: "BFF", name: "Heart Ceramic Tray", qty: 50, money: 79.5 });
  assert.deepEqual(c.lots.map((l) => [l.sup, l.price]), [["BFF", 1.57], ["Ella", 1.9]]);
  assert.equal(lotText(c.lots[0]), "Lô gần nhất ở BFF (07/11/2026): 50 cái, giá $1.57/cái");
  assert.equal(lotText(c.lots[1]), "Lô gần nhất ở Ella: 50 cái, giá $1.90, về kho $2.40/cái");
  assert.equal(trialText(c.trial!), "Lô thử nhỏ nhất: 50 cái Heart Ceramic Tray ở BFF, tiền phôi $79.5");
  assert.deepEqual([phoiCost(rows, "hat", []).trial, hasSup(phoiCost(rows, "hat", [])), hasSup(phoiCost(rows, "wine glass", []))], [null, true, false]);
});
