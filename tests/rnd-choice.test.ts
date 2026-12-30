import assert from "node:assert/strict";
import test from "node:test";
import postgres from "postgres";
import type { AppIdea } from "../lib/rnd/store-agent/app-report";
import { canDecide, parseChoice, type ChoiceInput } from "../lib/rnd/store-agent/choice";
import { choicesOf, loadDecisions, loadHistory, markPairs, pairId, reopenPair, saveDecision, type DecisionRow } from "../lib/rnd/store-agent/history";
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
test("DB: người bấm đè lên máy, máy không đè lại; cặp team mở lại thì chỉ lần xét mới được ghi", { skip: !url && "cần TEST_DATABASE_URL" }, async () => {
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
      for (const mode of [true, "newer", false] as const) await markPairs(sql, store.id, [{ ...pair, status: "approved", at: "2999-01-01T00:00:00Z" }], mode);
      assert.equal((await at())?.status, "rejected", "máy không đè quyết định của team");
      assert.equal(await reopenPair(sql, store.id, pair, { userId: "u", displayName: "R" }), false, "team tự bỏ thì không phải AI bỏ oan");

      const other = { niche: "zz test other", phoi: "zz phoi" };
      const row = async () => (await loadHistory(sql, store.id)).get(pairId(other.phoi, nicheKey(other.niche)));
      await markPairs(sql, store.id, [{ ...other, status: "rejected", reason: "cũ", at: "2026-01-01T00:00:00Z" }], true);
      await markPairs(sql, store.id, [{ ...other, status: "rejected", reason: "mới", at: "2026-02-01T00:00:00Z" }], "newer");
      await markPairs(sql, store.id, [{ ...other, status: "rejected", reason: "cũ", at: "2026-01-01T00:00:00Z" }], "newer");
      assert.equal((await row())?.reason, "mới");
      assert.equal(await reopenPair(sql, store.id, other, { userId: "u", displayName: "R" }), true);
      assert.deepEqual([(await row())?.status, (await row())?.by_team], ["new", true]);
      for (const mode of ["newer", false] as const) await markPairs(sql, store.id, [{ ...other, status: "rejected", at: "2999-01-01T00:00:00Z" }], mode);
      assert.equal((await row())?.status, "new", "chép lịch sử hoặc báo cáo cũ không đóng lại cặp team vừa mở");
      await markPairs(sql, store.id, [{ ...other, status: "rejected", reason: "đã mở trang 1" }], true);
      assert.deepEqual([(await row())?.status, (await row())?.by_team], ["rejected", false], "AI xét lại rồi bỏ thì không tính là team bỏ");
      assert.equal((await loadDecisions(sql, store.id)).some((d) => d.niche === other.niche), false);
      throw new Error("rollback");
    }).catch((e) => { if ((e as Error).message !== "rollback") throw e; });
  } finally {
    await db.end({ timeout: 2 });
  }
});
