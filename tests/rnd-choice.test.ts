import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import type { AppIdea } from "../lib/rnd/store-agent/app-report";
import { canDecide, parseChoice, type ChoiceInput } from "../lib/rnd/store-agent/choice";
import { choicesOf, loadDecisions, loadHistory, markPairs, pairId, saveDecision, type DecisionRow } from "../lib/rnd/store-agent/history";
import { nicheKey } from "../lib/rnd/store-agent/scan";

const body = { storeId: "s1", niche: "new knee", phoi: "glass ornament", status: "approved", reason: null };

test("quyết định: Bỏ phải có lý do, Làm thì không; rút lại không giữ lý do cũ", () => {
  assert.deepEqual(parseChoice(body), body);
  assert.equal(typeof parseChoice({ ...body, status: "rejected", reason: "  " }), "string");
  assert.equal(typeof parseChoice({ ...body, status: "done" }), "string");
  assert.equal(typeof parseChoice({ ...body, niche: " " }), "string");
  assert.equal(typeof parseChoice(null), "string");
  assert.equal((parseChoice({ ...body, status: "rejected", reason: " khách chê nhỏ " }) as ChoiceInput).reason, "khách chê nhỏ");
  assert.equal((parseChoice({ ...body, status: null, reason: "cũ" }) as ChoiceInput).reason, null);
});

test("ý không có việc phải làm thì không có gì để chọn", () => {
  assert.equal(canDecide({ plan: [] }), false);
  assert.equal(canDecide({ plan: ["vẽ"] }), true);
});

test("gắn quyết định vào đúng ý: khác phôi không dính, đã rút lại thì coi như chưa chọn", () => {
  const ideas = [{ niche: "Step Mom", phoi: "Ceramic Tray" }, { niche: "step mom", phoi: "glass ornament" }, { niche: "niece", phoi: "ceramic tray" }] as AppIdea[];
  const row = (niche: string, status: DecisionRow["status"]): DecisionRow => ({ phoi: "ceramic tray", niche_key: nicheKey(niche), niche, status, reason: null, reviewed_by_name: "R", reviewed_at: new Date(0) });
  const got = choicesOf(ideas, [row("stepmom", "approved"), row("niece", "proposed")]);
  assert.deepEqual(got.map((c) => [c.niche, c.phoi, c.status]), [["Step Mom", "Ceramic Tray", "approved"]]);
});

const url = process.env.TEST_DATABASE_URL;
test("DB: người bấm đè lên máy; máy chép lại chỉ đè khi quyết định mới hơn", { skip: !url && "cần TEST_DATABASE_URL" }, async () => {
  const db = postgres(url!, { max: 1, onnotice: () => undefined });
  try {
    await db.begin(async (tx) => {
      const sql = tx as unknown as postgres.Sql;
      const [store] = await sql<{ id: string }[]>`SELECT id FROM stores LIMIT 1`;
      const pair = { niche: "zz test niche", phoi: "zz phoi" };
      const at = async () => (await loadHistory(sql, store.id)).get(pairId(pair.phoi, nicheKey(pair.niche)));
      await markPairs(sql, store.id, [{ ...pair, status: "proposed", at: "2026-01-01T00:00:00Z" }], false);
      assert.equal((await loadDecisions(sql, store.id)).some((d) => d.phoi === pair.phoi), false, "máy ghi thì không phải ý kiến của team");
      await saveDecision(sql, { storeId: store.id, ...pair, status: "rejected", reason: "khách chê" }, { userId: "u", displayName: "R" });
      const mine = (await loadDecisions(sql, store.id)).find((d) => d.phoi === pair.phoi)!;
      assert.deepEqual([mine.status, mine.reason, mine.reviewed_by_name], ["rejected", "khách chê", "R"]);
      await markPairs(sql, store.id, [{ ...pair, status: "approved", at: "2026-02-01T00:00:00Z" }], "newer");
      assert.equal((await at())?.status, "rejected", "quyết định cũ hơn không đè");
      await markPairs(sql, store.id, [{ ...pair, status: "approved", at: "2999-01-01T00:00:00Z" }], "newer");
      assert.equal((await at())?.status, "approved");
      throw new Error("rollback");
    }).catch((e) => { if ((e as Error).message !== "rollback") throw e; });
  } finally {
    await db.end({ timeout: 2 });
  }
});
