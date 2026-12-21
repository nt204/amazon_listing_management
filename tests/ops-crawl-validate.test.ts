import test from "node:test";
import assert from "node:assert/strict";

import { crawlWarnings, validateCrawlRequest } from "../lib/ops/crawl-validate";

const ctx = {
  crawlers: ["accounting_daily", "accounting_monthly", "inventory_ledger", "awd_ledger"],
  stores: ["BOZSPACER", "HSOSTORE"],
  today: "2026-12-21",
};

test("lệnh hợp lệ: khớp store không phân biệt hoa thường, giữ nguyên ngày", () => {
  const r = validateCrawlRequest({ crawler: "accounting_daily", store: "bozspacer", date: "2026-12-20" }, ctx);
  assert.deepEqual(r, { ok: true, value: { crawler: "accounting_daily", storeName: "BOZSPACER", targetDate: "2026-12-20", mode: "ask" as const } });
});

test("bỏ trống store / 'tất cả' = mọi store; bỏ trống ngày = để crawler chọn", () => {
  for (const store of [undefined, "", "tất cả", "ALL"]) {
    const r = validateCrawlRequest({ crawler: "inventory_ledger", store }, ctx);
    assert.equal(r.ok && r.value.storeName, null);
    assert.equal(r.ok && r.value.targetDate, null);
  }
});

test("từ chối loại crawl lạ, store lạ", () => {
  assert.equal(validateCrawlRequest({ crawler: "rm -rf" }, ctx).ok, false);
  assert.equal(validateCrawlRequest({ crawler: "accounting_daily", store: "LIMIMAX" }, ctx).ok, false);
});

test("ngày: sai định dạng, không có thật, ở tương lai đều bị từ chối", () => {
  for (const date of ["20/12/2026", "2026-02-30", "2026-12-22", "hôm qua"]) {
    assert.equal(validateCrawlRequest({ crawler: "awd_ledger", date }, ctx).ok, false, date);
  }
  assert.equal(validateCrawlRequest({ crawler: "awd_ledger", date: "2026-12-21" }, ctx).ok, true);
});

test("kế toán tháng: nhận YYYY-MM, từ chối tháng tương lai và ngày đầy đủ", () => {
  assert.equal(validateCrawlRequest({ crawler: "accounting_monthly", date: "2026-11" }, ctx).ok, true);
  assert.equal(validateCrawlRequest({ crawler: "accounting_monthly", date: "2027-01" }, ctx).ok, false);
  assert.equal(validateCrawlRequest({ crawler: "accounting_monthly", date: "2026-11-05" }, ctx).ok, false);
  assert.equal(validateCrawlRequest({ crawler: "accounting_monthly", date: "2026-13" }, ctx).ok, false);
});

test("cảnh báo: tháng báo ghi đè, tất cả store báo lâu", () => {
  const monthly = crawlWarnings({ crawler: "accounting_monthly", storeName: "BOZSPACER", targetDate: "2026-11", mode: "ask" as const });
  assert.equal(monthly.length, 1);
  assert.match(monthly[0], /GHI ĐÈ/);
  const all = crawlWarnings({ crawler: "awd_ledger", storeName: null, targetDate: null, mode: "ask" as const });
  assert.match(all.join(" "), /TẤT CẢ store/);
  assert.deepEqual(crawlWarnings({ crawler: "awd_ledger", storeName: "HSOSTORE", targetDate: "2026-12-20", mode: "ask" as const }), []);
});

test("mode: mặc định hỏi người bấm, chỉ nhận download_only/apply", () => {
  const ok = (mode?: string) => validateCrawlRequest({ crawler: "awd_ledger", mode }, ctx);
  const r = ok();
  assert.ok(r.ok && r.value.mode === "ask");
  const d = ok("download_only");
  assert.ok(d.ok && d.value.mode === "download_only");
  assert.equal(ok("whatever").ok, false);
  const w = crawlWarnings({ crawler: "accounting_monthly", storeName: "A", targetDate: "2026-11", mode: "download_only" });
  assert.ok(!w.some((x) => x.includes("GHI ĐÈ")));
});
