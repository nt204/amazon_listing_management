import assert from "node:assert/strict";
import test from "node:test";
import { classifyFeatureFromRequest, userActionMethod } from "@/lib/feature-usage";

test("classifyFeatureFromRequest maps core business features cleanly", () => {
  assert.deepEqual(classifyFeatureFromRequest("/api/ppc/auto-decrease", "GET"), {
    key: "ppc_auto_bid",
    label: "Auto Bid",
    category: "PPC",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/ppc/manual-bid", "GET"), {
    key: "ppc_manual_bid",
    label: "Manual Bid",
    category: "PPC",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/trello/generate-mockups", "POST"), {
    key: "mockup",
    label: "Tạo Mockup",
    category: "Mockup & Trello",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/template-mockup/generate", "POST"), {
    key: "mockup",
    label: "Tạo Mockup",
    category: "Mockup & Trello",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/listings/generate", "POST"), {
    key: "listing",
    label: "Tạo & Quản lý Listing",
    category: "Listing & Template",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/accounting/financials/kpi/plan", "GET"), {
    key: "accounting_kpi",
    label: "KPI",
    category: "Kế toán",
  });
  assert.deepEqual(classifyFeatureFromRequest("/api/niche-research/scanner", "POST"), {
    key: "niche_research",
    label: "Niche & R&D Research",
    category: "Niche & R&D",
  });
});

test("classifyFeatureFromRequest ignores passive polling and static image routes", () => {
  assert.equal(classifyFeatureFromRequest("/api/health", "GET"), null);
  assert.equal(classifyFeatureFromRequest("/api/auth/session", "GET"), null);
  assert.equal(classifyFeatureFromRequest("/api/ppc/actions/count", "GET"), null);
  assert.equal(classifyFeatureFromRequest("/api/trello/mockup-jobs", "GET"), null);
  assert.equal(classifyFeatureFromRequest("/api/trello/cards/123/attachments/456/thumb", "GET"), null);
  assert.equal(classifyFeatureFromRequest("/api/listings/abc/images/0", "GET"), null);
});

test("chat AI SKU đếm riêng, chỉ khi gửi câu hỏi; đồng bộ tự động không phải thao tác người dùng", () => {
  assert.equal(classifyFeatureFromRequest("/api/ppc/sku-ai-chat", "POST")?.label, "Chat AI SKU");
  assert.equal(classifyFeatureFromRequest("/api/ppc/sku-ai-chat", "DELETE"), null);
  assert.equal(classifyFeatureFromRequest("/api/ppc/sku-economics/sync-accounting", "POST")?.label, "Số liệu SKU");
  const at = (path: string) => new URL(path, "https://example.test");
  assert.equal(userActionMethod(at("/api/ppc/sku-economics/sync-accounting?auto=1"), "POST"), null);
  assert.equal(userActionMethod(at("/api/ppc/sku-economics/sync-accounting"), "POST"), "POST");
});

test("userActionMethod counts clicks and downloads, not opening a screen", () => {
  const at = (path: string) => new URL(path, "https://example.test");
  assert.equal(userActionMethod(at("/api/kanban"), "GET"), null);
  assert.equal(userActionMethod(at("/api/ppc/cost-master?storeId=1"), "GET"), null);
  assert.equal(userActionMethod(at("/api/ppc/new-camp/generate"), "POST"), "POST");
  assert.equal(userActionMethod(at("/api/kanban/1"), "patch"), "PATCH");
  assert.equal(userActionMethod(at("/api/accounting/orders/export?store_id=1"), "GET"), "DOWNLOAD");
  assert.equal(userActionMethod(at("/api/ppc/rules?download=1"), "GET"), "DOWNLOAD");
  assert.equal(userActionMethod(at("/api/accounting/inventory/fbm-pw-costs?format=xlsx"), "GET"), "DOWNLOAD");
  assert.equal(classifyFeatureFromRequest("/api/accounting/financials/table-prefs", "PUT"), null);
});
