import assert from "node:assert/strict";
import test from "node:test";
import { movedItem, receiverOf, type NicheMove, type Receiver } from "../lib/rnd/store-agent/niche-moves";
import { takeBatch, tierOf } from "../lib/rnd/store-agent/batch";
import type { ScanItem } from "../lib/rnd/store-agent/scan";

const store = (name: string, more: Partial<Receiver> = {}): Receiver => ({ store: name, has: [], dropped: [], scan: [], makes: [], ...more });
const mug = { niche: "firefighter", phoi: "11oz ceramic mug" };

test("chọn store nhận: đã có thì thôi, đã bỏ thì sang store kia, ưu tiên store làm được món", () => {
  assert.deepEqual(receiverOf(mug, [store("A"), store("B", { has: [{ niche: "firefighters", phoi: "mug" }] })]), { skip: "B đã có" });
  assert.deepEqual(receiverOf(mug, [store("A", { dropped: [mug], makes: ["mug"] }), store("B")]), { to: "B" });
  assert.deepEqual(receiverOf(mug, [store("A"), store("B", { makes: ["11oz ceramic mug"] })]), { to: "B" });
  assert.deepEqual(receiverOf(mug, [store("A", { makes: ["mug"] }), store("B", { scan: [mug] })]), { to: "B" });
  assert.ok("skip" in receiverOf(mug, [store("A", { dropped: [mug] })]));
});

test("cặp chuyển tới: dùng số của store nhận nếu có, không thì là món mới, và đứng đầu đợt", () => {
  const move: NicheMove = { from: "X", to: "A", ...mug, at: "", seen: { crowd: 12, item: 900, gift: 100, keywords: [], strong: 4, strongHere: 3 } };
  const fill = () => ({ kind: "quân đội, lực lượng", paid: 0, source: undefined });
  const fresh = movedItem(move, [], fill);
  assert.deepEqual([fresh.direction, fresh.crowd, fresh.movedFrom, fresh.like.tested], ["phoi_moi", 12, "X", 0]);
  const own = { ...fresh, movedFrom: undefined, phoi: "mug", crowd: 40, direction: "ghep_win" } as ScanItem;
  assert.deepEqual([movedItem(move, [own], fill).crowd, own.movedFrom], [40, "X"]);
  const others = Array.from({ length: 20 }, (_, n) => ({ ...fresh, niche: `n${n}`, movedFrom: undefined, paid: 9 }) as ScanItem);
  assert.equal(tierOf(fresh), 0);
  assert.equal(takeBatch([...others, fresh], 3, true)[0].niche, "firefighter");
});
