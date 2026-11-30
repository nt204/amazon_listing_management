import { chromium } from "playwright-core";
import { captureStep } from "../listing-guide/capture-step.mjs";

const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const store = { id: "00000000-0000-4000-8000-000000000001", name: "PPC DEMO", marketplace: "US", targetAcos: 30, dailyBudget: 30, status: "ACTIVE" };
const totals = { spend: 24, sales: 96, orders: 4, clicks: 48, impressions: 2400, cpc: .5, ctr: 2, cvr: 8.33, acos: 25, roas: 4, cpa: 6, aov: 24 };
const campaign = { ...totals, campaignId: "1001", campaignName: "SP · DEMO-001 · Exact", storeName: store.name,
  portfolioName: "Portfolio DEMO", adType: "SP", targetingType: "Manual", state: "ENABLED", dailyBudget: 30, statusBadge: "GOOD" };
const portfolio = { ...totals, portfolioName: "Portfolio DEMO", storeName: store.name, campaignsCount: 1,
  activeCampaignsCount: 1, pausedCampaignsCount: 0, statusBadge: "GOOD" };
const summary = { totalSpend: 24, totalSales: 96, totalOrders: 4, totalUnits: 4, totalClicks: 48, totalImpressions: 2400,
  blendedAcos: 25, blendedRoas: 4, avgCpc: .5, overallCtr: 2, overallCvr: 8.33, cpa: 6, aov: 24,
  wastedSpend: 0, activeAlertsCount: 0, pendingRecsCount: 0 };
const target = { ...totals, storeId: store.id, storeName: store.name, campaignId: campaign.campaignId,
  campaignName: campaign.campaignName, adGroupId: "2001", adGroupName: "Exact DEMO", targetId: "3001",
  targetKeyword: "acrylic ornament", matchType: "Exact", adType: "SP", state: "ENABLED", currentBid: .55 };
const term = { ...target, id: "term-demo", sku: "DEMO-001", reportDate: "2026-11-26", customerSearchTerm: "clear acrylic ornament", units: 4 };
const sku = { ...totals, sku: "DEMO-001", storeName: store.name, campaignsCount: 1, statusBadge: "GOOD",
  skuCategory: "NEUTRAL", revenueShare: 100, spendShare: 100, productType: "Acrylic Ornament" };
const pending = { id: "action-demo", storeId: store.id, sku: "DEMO-001", campaignId: campaign.campaignId, campaignName: campaign.campaignName,
  campaignType: "SP", adGroupId: target.adGroupId, adGroupName: target.adGroupName, targetId: target.targetId,
  targetKeyword: target.targetKeyword, matchType: "Exact", entityType: "KEYWORD", actionType: "UPDATE_BID",
  oldValue: .55, systemSuggestedValue: .5, finalValue: .5, ruleVersion: "DEMO", status: "PENDING",
  createdAt: "2026-11-26T03:00:00Z", updatedAt: "2026-11-26T03:00:00Z" };
const rec = { ...target, id: "rec-demo", sku: sku.sku, keyword: target.targetKeyword, keywordId: target.targetId,
  targetType: "EXACT", recType: "BID_DECREASE", recommendedBid: .50, reason: "Đề xuất minh họa", priority: "P1",
  estimatedSavings: 2, status: "PENDING", createdAt: "2026-11-26T03:00:00Z", campaignState: "enabled" };
const recGroup = { ...sku, asin: "B0DEMO0001", skuStatus: "Phát triển", channel: "FBA", breakEvenAcos: 30,
  activeTargetCount: 1, totalRecommendations: 1, increaseCount: 0, decreaseCount: 1, pauseCount: 0, budgetCount: 0,
  campaignTypes: ["SP03"], campaignStates: ["enabled"], economics: {
    id: "eco-demo", storeId: store.id, sku: sku.sku, asin: "B0DEMO0001", productType: sku.productType,
    sellingPrice: 24, baseCost: 6, amazonFee: 5, taxRate: .03, profitBeforeAds: 12.28, breakEvenAcos: 30,
    cr: .0833, crSource: "PPC", maxBid: 1.02, costSource: "ACCOUNTING", mappingStatus: "RESOLVED",
  } };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => console.error(error.stack));
  await page.route("**/api/**", (route) => {
    const request = new URL(route.request().url());
    const path = request.pathname;
    const days = Number(request.searchParams.get("days")) || 30;
    const rangeStart = new Date(Date.UTC(2026, 10, 27 - days)).toISOString().slice(0, 10);
    const data = {
      "/api/ppc/stores": { data: [store] },
      "/api/ppc/metrics": { stores: [store], storeSummaries: [{ ...store, ...totals, activeCampaigns: 1, totalCampaigns: 1 }],
        summary, targetAcos: 30, dateRangeStart: rangeStart, dateRangeEnd: "2026-11-26",
        campaignPerformance: [campaign], skuPerformance: [sku], lastSyncedAt: "2026-11-26T03:00:00Z" },
      "/api/ppc/portfolios": { portfolios: [portfolio], total: 1, totals: { ...totals, campaigns: 1 } },
      "/api/ppc/campaigns": { campaigns: [campaign], total: 1, activeCount: 1, pausedCount: 0, totals },
      "/api/ppc/targets": { success: true, data: { items: [target], total: 1, totalPages: 1 } },
      "/api/ppc/actions/count": { success: true, count: 1 },
      "/api/ppc/actions": { success: true, data: process.argv.includes("--advanced") ? [] : [pending] },
      "/api/ppc/new-camp/skus": { success: true, data: request.searchParams.get("type") === "FBM" ? [] : [{
        ...sku, asin: "B0DEMO0001", name: "Acrylic Ornament DEMO", brand: "Brand DEMO", status: "Phát triển",
        niche: "Ornament", picMkt: "DEMO", brandEntityId: "", creativeAsinsVideo: "", creativeAsinsCollection: "",
        videoMediaIds: "", creativeHeadline: "", brandLogoAssetId: "", landingPageUrl: "",
      }] },
      "/api/ppc/search-terms/optimization": { success: true, data: { items: [{ ...term, customerSearchTerm: "unrelated stand", orders: 0, sales: 0 }], total: 1, totalPages: 1 } },
      "/api/ppc/negative-keywords": request.searchParams.get("view") === "batches"
        ? { success: true, data: { batches: [], summary: { totalNegatives: 0, totalCampaigns: 0, totalSpendPrevented: 0, totalBatches: 0 } } }
        : { success: true, data: [] },
      "/api/ppc/search-terms/sale-keywords": { success: true, data: { items: [{ ...term, sourceCampaignNames: [campaign.campaignName],
        sourceCampaignId: campaign.campaignId, sourceAdGroupId: target.adGroupId, sourceAdGroupName: target.adGroupName }], total: 1 } },
      "/api/ppc/recommendations/grouped": { success: true, recommendationWindowDays: days, data: { groups: [recGroup], allRecommendations: [rec] } },
      "/api/ppc/manual-bid": request.searchParams.has("summary")
        ? { success: true, items: [{ sku: sku.sku, channel: "FBA", skuStatus: "Phát triển", all: { ...totals, targets: 1 }, active: { ...totals, targets: 1 } }] }
        : { success: true, sku: sku.sku, items: [{ ...target, key: "target-demo", keyword: target.targetKeyword, runType: "SP03",
          campaignState: "ENABLED", adGroupState: "ENABLED", bid: .55, searchVolume: null, organicRank: null, sponsoredRank: null }] },
      "/api/ppc/search-terms": { success: true, data: { items: [term], total: 1, totalPages: 1, summary: {
        totalTerms: 1, termsWithOrders: 1, termsWithoutOrders: 0, candidateBleederTerms: 0, observedSpend: 24,
        observedSales: 96, observedOrders: 4, observedClicks: 48, observedAcos: 25, observedRoas: 4, wastedSpend: 0,
      } } },
    }[path] ?? { success: true, data: [], items: [], total: 0, stores: [store] };
    return route.fulfill({ json: data });
  });
  await page.goto("http://localhost:2411/?view=ppc");
  const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const action = (name, entries, crop) => captureStep(page, new URL("./actions/" + name + "/", import.meta.url), entries, crop);
  const account = btn(/^Mở menu tài khoản/);
  await account.waitFor();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; } button[aria-label^="Mở menu tài khoản"] { visibility: hidden; } *, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }' });
  await page.evaluate(() => document.fonts.ready);
  const stores = btn(/^All Stores \(1\)$/);
  await stores.waitFor();
  if (process.argv.includes("--advanced")) {
    const shot = async (name, entries) => {
      for (const [, locator] of entries) await locator.waitFor();
      const first = entries[0][1];
      const rect = await first.boundingBox();
      if (rect && (rect.y < 0 || rect.y + rect.height > page.viewportSize().height)) {
        await first.scrollIntoViewIfNeeded();
      }
      await captureStep(page, new URL("../ppc-advanced-guide/actions/" + name + "/", import.meta.url), entries);
    };
    const field = (name) => page.getByPlaceholder(name, { exact: true });
    const openStore = async () => {
      if (await stores.isVisible()) { await stores.click(); await btn("PPC DEMO").click(); }
    };
    await shot("advanced-menu", [
      [1, btn("Negative Keyword"), /Negative Keyword/, "left"],
      [2, btn("Lên Camp Sale KW"), /Lên Camp Sale KW/, "left"],
      [3, btn("Lên Camp SKU Mới"), /Lên Camp SKU Mới/, "left"],
      [4, btn("Đề Xuất & Auto Bid"), /Auto Bid/, "left"],
      [5, btn("Manual Bid"), /Manual Bid/, "left"],
    ]);
    await openStore();
    await btn("Negative Keyword").click();
    await shot("negative", [
      [1, page.getByTitle("Nhập số ngưỡng clicks (mặc định: 20)", { exact: true }), /ngưỡng clicks/i, "below-left"],
      [2, field("Lọc từ khóa, campaign..."), /Lọc từ khóa/],
      [3, btn(/^Xuất Bulksheet/), /Xuất Bulksheet/, "below-right"],
    ]);
    const negRow = page.getByRole("row").filter({ hasText: "unrelated stand" });
    await shot("negative-pick", [[1, negRow.getByRole("checkbox"), /checkbox/, "left"]]);
    await shot("negative-tabs", [
      [1, btn(/^Negative List/), /Negative List/, "below-left"],
      [2, btn(/^Danh Sách Đã Phủ Định/), /Negative Hub/, "below-right"],
    ]);
    await btn(/^Danh Sách Đã Phủ Định/).click();
    await shot("negative-hub", [[1, field("Tìm lô chứa từ khoá / chiến dịch..."), /Tìm lô/, "below-right"]]);
    await btn("Lên Camp Sale KW").click();
    await shot("sale", [
      [1, page.getByTitle("Ngưỡng đơn hàng tối thiểu", { exact: true }), /Ngưỡng đơn hàng/, "below-left"],
      [2, field("Lọc từ khóa, SKU..."), /Lọc từ khóa/],
      [3, btn(/^Xuất Bulksheet/), /Xuất Bulksheet/, "below-right"],
    ]);
    const termRow = page.getByRole("row").filter({ hasText: term.customerSearchTerm });
    await shot("sale-pick", [[1, termRow.getByRole("checkbox"), /checkbox/, "left"]]);
    await shot("sale-config", [
      [1, btn("SP03 KW"), /SP03 KW/],
      [2, field("Loan"), /Loan/, "left"],
      [3, field("20260430"), /20260430/, "below-right"],
    ]);
    await btn("Lên Camp SKU Mới").click();
    const skuButton = btn(/^DEMO-001\s+FBA/);
    await shot("new-sku", [
      [1, field("Tìm SKU hoặc ASIN…"), /Tìm SKU hoặc ASIN/],
      [2, skuButton, /DEMO-001/, "below-right"],
    ]);
    await skuButton.click();
    const runOption = btn("SP04 Auto");
    const keywordUpload = btn("Upload");
    await shot("new-run", [[1, runOption, /SP04 Auto/, "left"]]);
    await shot("new-keyword", [
      [1, keywordUpload, /Upload/],
      [2, btn("Từ kho"), /Từ kho/, "below-left"],
      [3, btn("Tạo mới"), /Tạo mới/, "below-right"],
    ]);
    const makeFile = btn("TẠO FILE");
    await makeFile.scrollIntoViewIfNeeded();
    await shot("new-export", [[1, makeFile, /TẠO FILE/, "below-right"]]);
    await btn("Đề Xuất & Auto Bid").click();
    await openStore();
    const autoSku = page.getByRole("row").filter({ hasText: sku.sku }).getByText(sku.sku, { exact: true });
    await shot("auto-list", [
      [1, field("Tìm SKU, ASIN, Niche..."), /Tìm SKU, ASIN/],
      [2, autoSku, /DEMO-001/, "left"],
      [3, btn("Kết quả Auto Bid"), /Kết quả Auto Bid/, "below-right"],
    ]);
    await autoSku.click();
    const groupHeader = page.getByRole("heading", { name: campaign.campaignName, exact: true });
    await groupHeader.waitFor();
    await shot("auto-campaign", [[1, groupHeader, /DEMO-001/, "above-right"]]);
    const autoRow = page.getByTitle("Bấm để xem lý do đề xuất", { exact: true }).filter({ hasText: target.targetKeyword });
    if (!(await autoRow.isVisible())) await groupHeader.click();
    const recCheckbox = autoRow.locator("td:first-child button");
    await recCheckbox.click();
    await shot("auto-approve", [[1, recCheckbox, /button/, "left"], [2, btn(/^Duyệt 1 mục đã chọn/), /Duyệt 1 mục/, "below-right"]]);
    await page.keyboard.press("Escape");
    await btn("Manual Bid").click();
    await openStore();
    const manualSku = page.getByRole("row").filter({ hasText: sku.sku }).getByText(sku.sku, { exact: true });
    await shot("manual-list", [[1, field("Tìm SKU…"), /Tìm SKU/], [2, manualSku, /DEMO-001/, "left"]]);
    await manualSku.click();
    const bid = page.locator('input[data-mb-bid="0"]');
    await bid.fill("0.52");
    await bid.press("Tab");
    await shot("manual-approve", [[1, bid, /0\.55/, "below-left"], [2, btn(/^Duyệt \(1\)$/), /Duyệt/, "below-right"]]);
  } else if (process.argv.includes("--discover-advanced")) {
    await stores.click();
    await btn("PPC DEMO").click();
    for (const label of ["Negative Keyword", "Lên Camp Sale KW", "Lên Camp SKU Mới", "Đề Xuất & Auto Bid", "Manual Bid"]) {
      await btn(label).click();
      await page.waitForTimeout(650);
      const controls = await page.locator("button:visible,input:visible,select:visible,textarea:visible").evaluateAll((elements) => elements.map((e) =>
        [e.innerText?.trim().replace(/\s+/g," "), e.getAttribute("title"), e.getAttribute("aria-label"), e.getAttribute("placeholder")].filter(Boolean).join(" | ")).filter(Boolean));
      console.log(label, controls.slice(20, 115));
    }
  } else if (process.argv.includes("--discover")) {
    await stores.click();
    await btn("PPC DEMO").click();
    for (const tab of ["PPC Dashboard","Portfolio","Campaign","Target","Search Term","SKU","Đối Soát ST","Manual Bid","Negative Keyword"]) {
      await btn(tab).click();
      await page.waitForTimeout(360);
      const controls = await page.locator("button:visible,input:visible,select:visible").evaluateAll((elements) => elements.map((e) =>
        [e.innerText?.trim().replace(/\s+/g," "), e.title, e.getAttribute("aria-label"), e.getAttribute("placeholder")].filter(Boolean).join(" | ")).filter(Boolean));
      console.log(tab, controls.slice(19, 58));
    }
  } else {
    const capture = async (name, entries, crop) => {
      for (const [, locator] of entries) await locator.waitFor();
      await action(name, entries, crop);
    };
    const input = (text) => page.getByPlaceholder(text, { exact: true });
    const link = (name) => page.getByRole("link", { name, exact: true });
    const tab = (id) => page.locator("#ppc-" + id + "-section");
    const byRole = (scope, name) => scope.getByRole("button", { name });
    await capture("open", [[1, btn(/^PPC Analytics/), /PPC Analytics/], [2, btn("PPC Dashboard"), /PPC Dashboard/, "below-right"]]);
    await capture("store-open", [[1, stores, /All Stores/, "below-left"]]);
    await stores.click();
    await capture("store-select", [[1, btn("PPC DEMO"), /PPC DEMO/, "below-right"]]);
    await btn("PPC DEMO").click();
    await capture("period", [[1, btn("30D"), /30D/, "below-right"]]);
    await btn("30D").click();
    await btn("Portfolio").click();
    await capture("portfolio", [
      [1, btn("Portfolio"), /Portfolio/, "below-right"],
      [2, input("Tìm tên portfolio..."), /Tìm tên portfolio/],
      [3, link("Portfolio DEMO"), /Portfolio DEMO/, "left"],
      [4, byRole(tab("portfolios"), /Xuất CSV/), /Xuất CSV/, "below-right"],
    ]);
    await link("Portfolio DEMO").click();
    await capture("campaign", [
      [1, btn("Campaign"), /Campaign/, "below-right"],
      [2, input("Tìm tên campaign hoặc SKU..."), /Tìm tên campaign/],
      [3, link(campaign.campaignName), /DEMO-001/, "left"],
    ]);
    await link(campaign.campaignName).click();
    await capture("target", [
      [1, btn("Target"), /Target/, "below-right"],
      [2, input("Tìm target trong chiến dịch này..."), /Tìm target trong chiến dịch/],
    ]);
    await btn("Search Term").click();
    const termInput = input("Lọc từ khóa khách gõ, campaign...");
    const filters = termInput.locator("../../../..").getByRole("button", { name: /^Lọc\s*▼?$/ });
    const columns = termInput.locator("../../../..").getByTitle("Chọn cột hiển thị", { exact: true });
    await capture("search-term", [
      [1, btn("Search Term"), /Search Term/, "below-right"],
      [2, termInput, /Lọc từ khóa khách gõ/],
      [3, filters, /Lọc/, "below-right"],
      [4, columns, /Chọn cột hiển thị/, "below-right"],
    ]);
    await filters.click();
    const spendRange = page.getByText("Spend", { exact: true }).locator("..").filter({ has: page.locator("input") }).filter({ visible: true });
    await capture("search-filter", [[1, spendRange, /Spend/, "left"]]);
    await filters.click();
    await btn("SKU").click();
    await capture("sku", [[1, btn("SKU"), /SKU/, "below-right"], [2, input("Tìm SKU..."), /Tìm SKU/]]);
    await btn("Đối Soát ST").click();
    await capture("reconcile", [
      [1, btn("Đối Soát ST"), /Đối Soát ST/, "below-right"],
      [2, page.getByTitle("Chọn khoảng thời gian báo cáo", { exact: true }), /Chọn khoảng thời gian báo cáo/],
      [3, page.getByTitle("Chọn chu kỳ so sánh đối soát", { exact: true }), /Chọn chu kỳ so sánh đối soát/, "below-right"],
    ]);
    await btn("PPC Dashboard").click();
    const actions = btn("Thao tác");
    await capture("actions", [[1, actions, /Thao tác/, "below-right"]]);
    await actions.click();
    await capture("upload-entry", [[1, btn("Nạp báo cáo PPC"), /Nạp báo cáo PPC/, "left"]]);
    await btn("Nạp báo cáo PPC").click();
    const form = page.getByRole("heading", { name: "Nạp Báo Cáo Amazon Ads" }).locator("../../../..").locator("form");
    await form.locator("input[list]").fill("PPC DEMO");
    await form.locator('input[type="date"]').fill("2026-11-26");
    await capture("upload-form", [
      [1, form.locator("input[list]"), /text/, "left"],
      [2, form.locator('input[type="file"]'), /file/, "left"],
      [3, form.locator("select"), /ngày/, "left"],
      [4, form.locator('input[type="date"]'), /date/, "above-right"],
      [5, form.getByRole("button", { name: "Bắt đầu nạp" }), /Bắt đầu nạp/, "below-right"],
    ]);
    await btn("Hủy").click();
    await actions.click();
    await capture("files-entry", [[1, btn("Quản lý File"), /Quản lý File/, "left"]]);
    await btn("Quản lý File").click();
    await capture("files-search", [[1, input("Tìm tên file, ngày, store..."), /Tìm tên file/, "below-right"]]);
    await btn("Đóng").click();
    const queue = btn(/^Mở Action Queue cho shop PPC DEMO/);
    await capture("queue-entry", [[1, queue, /Action Queue/, "above-left"]]);
    await queue.click();
    const exportFile = btn(/^Xuất Bulk File/);
    await capture("queue-export", [[1, exportFile, /Xuất Bulk File/, "below-right"]]);
    await exportFile.click();
    await capture("queue-download", [[1, btn("Tải Amazon Bulk File (.xlsx)"), /Tải Amazon Bulk File/, "below-right"]]);
  }
} finally {
  await browser.close();
}
