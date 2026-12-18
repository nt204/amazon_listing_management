import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { parseUploadedFileToText } from "@/lib/agent-core/file-parser";
import { searchHelpDocsTool, navigateToScreenTool } from "@/lib/agents/guide/shared-tools";
import { accountingReconciliationTools, type AccountingRunScope } from "@/lib/agents/accounting-reconciliation/tools";
import type { AgentContext } from "@/lib/agent-core/types";
import type { GuideScope } from "@/lib/agents/guide/types";

const noopEmit = () => {};

test("guide: search_help_docs tìm đúng màn theo từ khóa", async () => {
  const ctx: AgentContext<GuideScope> = {
    actor: { teamId: "default", userId: "u1", displayName: "Tester", role: "rnd" },
    scope: { screen: null },
    runId: "run-1",
    emit: noopEmit,
  };
  const res = (await searchHelpDocsTool.run({ query: "phủ định negative keyword" }, ctx)) as {
    matches: Array<{ screen: string; score: number }>;
  };
  assert.ok(res.matches.length > 0);
  assert.equal(res.matches[0].screen, "ppc-negative");
});

test("guide: navigate_to_screen trả về link Markdown hợp lệ", async () => {
  const ctx: AgentContext<GuideScope> = {
    actor: { teamId: "default", userId: "u1", displayName: "Tester", role: "rnd" },
    scope: { screen: "ppc-autobid" },
    runId: "run-2",
    emit: noopEmit,
  };
  const res = (await navigateToScreenTool.run({ target: "acc-kqkd" }, ctx)) as {
    url: string;
    markdownLink: string;
  };
  assert.equal(res.url, "/?view=accounting&section=kqkd");
  assert.ok(res.markdownLink.includes("(/?view=accounting&section=kqkd)"));
});

test("accounting-reconciliation: get_reconciliation_export_link tạo link đúng phạm vi và chặn store ngoài quyền", async () => {
  const exportTool = accountingReconciliationTools.find((t) => t.name === "get_reconciliation_export_link");
  assert.ok(exportTool, "get_reconciliation_export_link phải có trong danh sách tool");

  const scope: AccountingRunScope = {
    access: { full: false, canManage: false, stores: new Map([["s1", { channels: ["FBA"], editChannels: [] }]]) },
    canViewPayout: false,
    stores: [{ id: "s1", name: "LIMIMA", marketplace: "US", team: "FBA 1" }] as AccountingRunScope["stores"],
    snapshots: new Map(),
  };
  const ctx: AgentContext<AccountingRunScope> = {
    actor: { teamId: "default", userId: "u1", displayName: "Tester", role: "rnd" },
    scope,
    runId: "run-3",
    emit: noopEmit,
  };

  const ok = (await exportTool.run(
    { reportType: "fee_discrepancy", storeName: "LIMIMA", year: 2026, month: 11 },
    ctx,
  )) as { url: string; markdownLink: string };
  assert.ok(ok.url.startsWith("/api/accounting/reconciliation-export?"));
  assert.ok(ok.url.includes("type=fee_discrepancy"));
  assert.ok(ok.url.includes("store=LIMIMA"));

  await assert.rejects(
    () => exportTool.run({ reportType: "missing_cost", storeName: "OTHER_STORE" }, ctx),
    /Không có quyền hoặc không tìm thấy store/,
  );
});

test("accounting-reconciliation: get_reconciliation_image_link & get_reconciliation_link (kqkd_store dùng storeId)", async () => {
  const imageTool = accountingReconciliationTools.find((t) => t.name === "get_reconciliation_image_link");
  const linkTool = accountingReconciliationTools.find((t) => t.name === "get_reconciliation_link");
  assert.ok(imageTool && linkTool);

  const scope: AccountingRunScope = {
    access: { full: false, canManage: false, stores: new Map([["uuid-s1", { channels: ["FBA"], editChannels: [] }]]) },
    canViewPayout: false,
    stores: [{ id: "uuid-s1", name: "LIMIMA", marketplace: "US", team: "FBA 1" }] as AccountingRunScope["stores"],
    snapshots: new Map(),
  };
  const ctx: AgentContext<AccountingRunScope> = {
    actor: { teamId: "default", userId: "u1", displayName: "Tester", role: "rnd" },
    scope,
    runId: "run-4",
    emit: noopEmit,
  };

  const imgRes = (await imageTool.run({ reportType: "fee_discrepancy", storeName: "LIMIMA", year: 2026, month: 11 }, ctx)) as {
    url: string;
    markdownImage: string;
    markdownLink: string;
  };
  assert.ok(imgRes.url.startsWith("/api/accounting/reconciliation-image?"));
  assert.ok(imgRes.markdownImage.startsWith("!["));
  assert.ok(imgRes.markdownLink.includes("download=1"));

  const linkRes = (await linkTool.run({ page: "kqkd", storeName: "LIMIMA", year: 2026, skus: ["SKU-1", "SKU-2"] }, ctx)) as {
    url: string;
  };
  assert.ok(linkRes.url.includes("kqkd_store=uuid-s1"), `Expected kqkd_store=uuid-s1 in ${linkRes.url}`);
  assert.ok(linkRes.url.includes("kqkd_skus=SKU-1%2CSKU-2"));
});

test("file-parser: đọc được file CSV và Excel (.xlsx) đính kèm", async () => {
  const csvBase64 = Buffer.from("order_id,sku,amount\n111-222,SKU-A,29.99\n111-333,SKU-B,-4.50\n", "utf8").toString("base64");
  const csvText = await parseUploadedFileToText({ name: "report.csv", mimeType: "text/csv", dataBase64: csvBase64 });
  assert.ok(csvText.includes("SKU-A"));
  assert.ok(csvText.includes("29.99"));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Settlement");
  ws.addRow(["SKU", "FBA Fee", "Net"]);
  ws.addRow(["SKU-X", -5.25, 18.4]);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
  const xlsxText = await parseUploadedFileToText({
    name: "settlement.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    dataBase64: xlsxBuf.toString("base64"),
  });
  assert.ok(xlsxText.includes("[Sheet: Settlement"));
  assert.ok(xlsxText.includes("SKU-X"));
  assert.ok(xlsxText.includes("-5.25"));
});

