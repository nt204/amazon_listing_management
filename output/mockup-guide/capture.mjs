import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { captureStep, captureTrelloConfig } from "../listing-guide/capture-step.mjs";

const viewport = { width: 1440, height: 1000 };
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const url = "http://localhost:2411/demo-mockup.svg";
  await page.route("**/demo-mockup.svg", (route) => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><rect width="360" height="240" fill="#e6eafb"/><circle cx="180" cy="100" r="58" fill="#7367bf"/><text x="180" y="195" text-anchor="middle" font-family="sans-serif" font-size="24">ẢNH DEMO</text></svg>',
  }));
  const card = (id, name, file) => ({
    id, name, desc: "", url: "https://example.com/mockup-demo", labels: [],
    attachments: [{ id: id + "-image", name: file, url, mimeType: "image/svg+xml" }],
  });
  await page.route("**/api/**", (route) => {
    const requestUrl = new URL(route.request().url());
    const list = requestUrl.searchParams.get("listId");
    if (requestUrl.pathname === "/api/presets") return route.fulfill({ json: { presets: [{
      id: "demo-acrylic", label: "Acrylic · DEMO", icon: "📦", revision: 1,
      contents: [
        { id: 1, label: "Ảnh 1: Nền trắng", checked: true },
        { id: 2, label: "Ảnh 2: Bối cảnh thực tế", checked: true },
        { id: 3, label: "Ảnh 3: Kích thước sản phẩm", checked: true },
        { id: 4, label: "Ảnh 4: Chi tiết sản phẩm", checked: false },
      ],
    }] } });
    return route.fulfill({ json: {
      configured: true, boardId: "DemoB001", mockupSourceListId: "design-demo", mockupTargetListId: "result-demo",
      items: [], jobs: [],
      lists: requestUrl.pathname === "/api/trello/config" && route.request().method() === "POST"
        ? [{ id: "source-demo", name: "Thiết kế DEMO" }, { id: "target-demo", name: "Mockup DEMO" }] : [],
      cards: list === "design-demo" ? [card("demo-source", "DEMO-101 · Thiết kế mẫu", "design.png")]
        : list === "result-demo" ? [card("demo-target", "DEMO-102 · Mockup mẫu", "Mockup 2.png")] : [],
    } });
  });
  await page.goto("http://localhost:2411/?view=mockups");
  const button = (name) => page.getByRole("button", { name });
  const source = page.getByText("DEMO-101 · Thiết kế mẫu", { exact: true });
  await source.waitFor();
  await page.getByText("DEMO-102 · Mockup mẫu", { exact: true }).waitFor();
  await page.getByRole("checkbox", { name: "Ảnh 2: Bối cảnh thực tế" }).waitFor();
  const account = button(/^Mở menu tài khoản/);
  assert.equal(await account.count(), 1);
  await account.evaluate((el) => { el.textContent = "Tài khoản demo"; });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; } *, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }" });
  await page.evaluate(() => document.fonts.ready);
  const make = async (name, entries) => {
    const folder = new URL("./" + name + "/", import.meta.url);
    await mkdir(folder, { recursive: true });
    async function measure() {
      return Promise.all(entries.map(async ([number, locator, expected, badgeSide]) => {
        assert.equal(await locator.count(), 1, name + " #" + number);
        assert.ok(await locator.isVisible());
        const element = (await locator.innerText()).trim();
        assert.match(element, expected);
        const rect = await locator.boundingBox();
        assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= viewport.width && rect.y + rect.height <= viewport.height, JSON.stringify({name, number, rect}));
        return { number, element, rect, badgeSide };
      }));
    }
    const before = await measure();
    await page.screenshot({ path: fileURLToPath(new URL("overview-raw.png", folder)), animations: "disabled" });
    assert.deepEqual(await measure(), before, "Controls moved during capture");
    await writeFile(new URL("overview-dom.json", folder), JSON.stringify({ scale: 1, groups: [before] }, null, 2));
  };
  await make("settings", [
    [1, button(/^Mockup design$/i), /Mockup design/i],
    [2, button(/^Model:/), /Model:/],
    [3, page.getByText(/^Mục Sản Phẩm \(Product Category\)/i).locator("../.."), /Mục Sản Phẩm/i],
    [4, page.locator("label").filter({ has: page.getByRole("checkbox", { name: "Ảnh 2: Bối cảnh thực tế" }) }), /Ảnh 2: Bối cảnh thực tế/, "below-right"],
  ]);
  const generate = button(/Tạo \d+ Mockup AI Đã Chọn/).filter({ hasText: "⚡" });
  await generate.scrollIntoViewIfNeeded();
  await make("run", [
    [1, source, /DEMO-101/, "left"],
    [2, generate, /Tạo \d+ Mockup AI Đã Chọn/, "above-right"],
    [3, page.getByText(/^Bộ Ảnh Mockup Đính Kèm Trello/).locator("../.."), /Bộ Ảnh Mockup Đính Kèm Trello/i, "above-right"],
  ]);
  const action = (name, entries, crop) => captureStep(page, new URL("./actions/" + name + "/", import.meta.url), entries, crop);
  const refresh = button(/^Làm Mới$/i);
  await refresh.scrollIntoViewIfNeeded();
  await action("refresh", [[1, refresh, /Làm Mới/i]], { left: 145, top: 40, right: 25, bottom: 32 });
  const manage = button(/^Quản Lý Mẫu SP & Content$/i);
  await manage.scrollIntoViewIfNeeded();
  await action("manage", [[1, manage, /Quản Lý Mẫu SP & Content/i]], { left: 160, top: 40, right: 25, bottom: 45 });
  await manage.click();
  const add = page.getByTitle("Thêm loại sản phẩm mới", { exact: true });
  await action("preset-add", [[1, add, /Tạo Mới/]], { left: 130, top: 42, right: 70, bottom: 44 });
  await add.click();
  await action("preset-form", [
    [1, page.getByPlaceholder(/^VD: Glass Mug/), /Glass Mug/],
    [2, button(/^Tạo Sản Phẩm$/), /Tạo Sản Phẩm/],
  ], { left: 36, top: 90, right: 30, bottom: 26 });
  await button(/^Hủy$/).click();
  await page.getByRole("heading", { name: /^Product Preset Studio/ }).locator("../../..").getByRole("button").click();
  const selectAll = page.getByTitle("Chọn / Bỏ chọn tất cả", { exact: true });
  await selectAll.scrollIntoViewIfNeeded();
  await action("batch-select", [[1, selectAll, /Chọn \/ Bỏ chọn tất cả/, "below-right"]], { left: 28, top: 36, right: 210, bottom: 35 });
  await selectAll.click();
  const batch = button(/Batch: \d+ mockup AI\/thẻ/);
  await batch.scrollIntoViewIfNeeded();
  await action("batch", [[1, batch, /Batch:/]], { left: 170, top: 38, right: 28, bottom: 35 });
  await button(/^Bỏ chọn tất cả$/i).click();
  const result = page.getByRole("img", { name: "Mockup 2.png", exact: true });
  await result.scrollIntoViewIfNeeded();
  await action("preview", [[1, result, /Mockup 2\.png/, "below-right"]], { left: 35, top: 75, right: 230, bottom: 30 });
  await result.click();
  await action("download", [
    [1, button(/^Tải ảnh gốc$/i), /Tải ảnh gốc/i, "below-left"],
    [2, button(/^Xóa ảnh$/i), /Xóa ảnh/i, "below-right"],
  ], { left: 95, top: 45, right: 58, bottom: 38 });
  await page.keyboard.press("Escape");
  await captureTrelloConfig(page, action, "Auto Mockup");
} finally {
  await browser.close();
}
