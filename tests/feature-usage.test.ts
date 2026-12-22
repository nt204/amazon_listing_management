import assert from "node:assert/strict";
import test from "node:test";
import { classifyFeatureFromRequest } from "@/lib/feature-usage";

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
