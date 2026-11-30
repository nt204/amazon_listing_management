import { chromium } from "playwright-core";
import { captureStep, captureTrelloConfig } from "./capture-step.mjs";

const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 1 });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const card = { id: "demo-source", name: "Glass Ornament", parsed: { sku: "DEMO-001", itemName: "Glass Ornament" }, desc: "Glass Ornament", attachments: [], labels: [], url: "https://example.com" };
    const template = { id: "template-demo", name: "Glass Ornament DEMO", shop_id: "shop-demo", shop_name: "Brand DEMO",
      brand_profile_id: "brand-demo", brand_name: "Brand DEMO", phoi_key: "glass-ornament", is_ready: true };
    return route.fulfill({ json: {
      configured: true, boardId: "DemoB001", listingSourceListId: "source-demo", listingTargetListId: "target-demo",
      items: [], cards: [], brands: path === "/api/brands" ? [{ id: "brand-demo", name: "Brand DEMO", guidelines: "" }] : [],
      templates: path === "/api/templates" ? [template] : [],
      lists: path === "/api/trello/config" ? [{ id: "source-demo", name: "Nguồn DEMO" }, { id: "target-demo", name: "Kết quả DEMO" }] : [],
      history: path === "/api/trello/batch-jobs" ? [{
        id: "batch-demo", createdAt: "2026-11-26T00:00:00Z", total: 1, successCount: 1, shopName: "Brand DEMO",
        templateName: template.name, skus: ["DEMO-002"], cardIds: ["demo-result"],
      }] : [],
      reviewCards: path === "/api/trello/cards" ? [card] : [],
      listingCards: path === "/api/trello/cards" ? [{
        ...card, id: "demo-result", name: "Glass Ornament", parsed: { sku: "DEMO-002", itemName: "Glass Ornament" },
        attachments: [{ id: "demo-xlsx", name: "DEMO-002.xlsx", url: "https://example.com/demo.xlsx" }],
      }] : [],
    } });
  });
  await page.goto("http://localhost:2411/?view=listing");
  const btn = (name) => page.getByRole("button", { name });
  const action = (name, entries, crop) => captureStep(page, new URL("./actions/" + name + "/", import.meta.url), entries, crop);
  await page.getByRole("link", { name: "Tải Excel", exact: true }).waitFor();
  await btn(/^Mở menu tài khoản/).evaluate((el) => { el.textContent = "Tài khoản demo"; });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; } *, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }" });
  await page.evaluate(() => document.fonts.ready);
  await btn(/^THƯƠNG HIỆU/i).click();
  const demoBrand = btn(/^Brand DEMO$/);
  await action("brand-select", [[1, demoBrand, /Brand DEMO/]], { left: 25, top: 60, right: 25, bottom: 28 });
  await demoBrand.click();
  await btn(/^TEMPLATE/i).click();
  const demoTemplate = btn(/^Glass Ornament DEMO/);
  await action("template-select", [[1, demoTemplate, /Glass Ornament DEMO/]], { left: 24, top: 70, right: 30, bottom: 25 });
  await demoTemplate.click();
  await action("refresh", [[1, btn(/^Làm Mới$/i), /Làm Mới/i]], { left: 170, top: 38, right: 27, bottom: 26 });
  await captureTrelloConfig(page, action, "Listing");
  await action("brand", [[1, page.getByTitle("Thêm thương hiệu mới", { exact: true }), /Thêm thương hiệu mới/]], { left: 160, right: 18, top: 38, bottom: 20 });
  await page.getByTitle("Thêm thương hiệu mới", { exact: true }).click();
  const brandName = page.getByPlaceholder("Ví dụ: Limima Premium");
  await brandName.fill("Brand DEMO");
  await action("brand-form", [
    [1, brandName, /Limima Premium/, "left"],
    [2, page.getByPlaceholder(/^Mô tả quy tắc viết title/), /Mô tả quy tắc viết title/],
    [3, btn(/^Tạo Thương Hiệu$/), /Tạo Thương Hiệu/],
  ], { left: 30, right: 30, top: 50, bottom: 25 });
  await btn(/^Hủy$/).click();
  await action("template", [[1, btn("Quản lý và thêm template"), /Quản lý và thêm template/]], { left: 190, right: 18, top: 38, bottom: 20 });
  await btn("Quản lý và thêm template").click();
  await action("template-form", [
    [1, page.getByLabel(/^Tên Phôi/), /Tên Phôi/, "left"],
    [2, page.getByLabel(/^Tải lên Blank Template/), /Blank Template/],
    [3, btn(/^Lưu Template Lẻ$/), /Lưu Template Lẻ/],
  ], { left: 30, right: 30, top: 45, bottom: 25 });
  await page.getByText("Đóng", { exact: true }).click();
  await action("single", [[1, btn(/^Tạo Listing$/), /Tạo Listing/]], { left: 300, right: 30, top: 52, bottom: 23 });
  await action("batch-select", [[1, page.getByTitle("Chọn/Bỏ chọn tất cả", { exact: true }), /Chọn\/Bỏ chọn tất cả/, "below-right"]],
    { left: 34, right: 215, top: 35, bottom: 42 });
  await page.getByTitle("Chọn/Bỏ chọn tất cả", { exact: true }).click();
  await action("batch", [[1, btn(/^Batch Tạo Listing Cho/), /Batch Tạo Listing Cho/]], { left: 260, right: 24, top: 38, bottom: 25 });
  await page.getByTitle("Chọn/Bỏ chọn tất cả", { exact: true }).click();
  await action("excel", [[1, page.getByPlaceholder("Tìm theo SKU hoặc tên..."), /Tìm theo SKU hoặc tên/],
    [2, page.getByRole("link", { name: "Tải Excel", exact: true }), /Tải Excel/]], { left: 220, right: 60, top: 40, bottom: 30 });
  const result = page.getByRole("link", { name: "Tải Excel", exact: true }).locator("../../..");
  const resultCheckbox = result.getByRole("checkbox");
  await action("zip-select", [[1, resultCheckbox, /checkbox/, "below-right"]], { left: 30, right: 230, top: 35, bottom: 35 });
  await resultCheckbox.check();
  await action("zip", [[1, btn(/^Tải ZIP \(/), /Tải ZIP/]], { left: 210, right: 36, top: 42, bottom: 30 });
  await action("history", [[1, btn(/^Lịch Sử Batch/), /Lịch Sử Batch/]], { left: 80, right: 125, top: 38, bottom: 25 });
  await btn(/^Lịch Sử Batch/).click();
  await action("history-downloads", [
    [1, btn(/^Tải Excel Tổng Hợp$/), /Tải Excel Tổng Hợp/, "left"],
    [2, btn(/^Tải 1 File ZIP$/), /Tải 1 File ZIP/, "left"],
  ], { left: 235, right: 30, top: 40, bottom: 30 });
} finally {
  await browser.close();
}
