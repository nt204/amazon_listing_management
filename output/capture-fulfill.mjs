import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, reducedMotion: "reduce" });
  const store = { id: "demo", name: "STORE DEMO", marketplace: "US" };
  const sku = { id: "sku-demo", store_id: store.id, store_name: store.name, sku: "DEMO-001", asin: "B0DEMO0001", fnsku: "X00DEMO001", product_type: "Ornament", status: "Phát triển" };
  const lot = {
    key: "demo-lot", store_id: store.id, store_name: store.name, lot_name: "FBA DEMO November",
    sup: "Xưởng Demo", stage: "receiving", first_request: "2026-11-26", quantity: 50,
    sku_count: 1, amount: 120, paid_amount: 60, auto_paid_amount: 0, shipment_ids: ["FBA-DEMO-001"],
    units_expected: 50, units_located: 48, skus: [sku.sku],
  };
  const fixtures = {
    "/api/accounting/stores": { stores: [store] },
    "/api/fulfill/lots": { lots: [lot], sups: [lot.sup] },
    "/api/fulfill/lots/options": { skus: [sku], sups: [lot.sup], existingLots: [lot.lot_name], types: ["Ornament"], lineShips: ["SEA"] },
    "/api/fulfill/lots/detail": { lot, lines: [{...sku, stage: lot.stage, quantity: 50, real_total: 120, so_luong_amazon_nhan: 48}], versions: {}, canEdit: true, canDelete: false },
    "/api/fulfill/skus": { items: [sku], total: 1 },
    "/api/fulfill/sup-accounts": { accounts: [], sups: [], canManage: true },
  };
  await page.route("**/api/**", (route) => {
    const pathname = new URL(route.request().url()).pathname;
    return route.fulfill({ json: fixtures[pathname] ?? {} });
  });
  await page.goto("http://localhost:2411/fulfill");
  const hideAccount = () => page.addStyleTag({content: 'nextjs-portal, .fulfill-portal > header span.hidden.truncate { visibility:hidden!important }'});
  await hideAccount();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const mark = (locator) => locator.evaluate((element) => {
    element.style.outline = "3px solid #c42b37";
    element.style.outlineOffset = "2px";
  });
  const shot = async (key, height) => page.screenshot({
    path: fileURLToPath(new URL(`./fulfill-${key}.png`, import.meta.url)),
    clip: { x: 0, y: 0, width: 1440, height },
    animations: "disabled",
  });
  await page.getByText(lot.lot_name, { exact: true }).waitFor();
  await mark(button("New Shipment Request"));
  await shot("lots", 520);
  await page.getByText(lot.lot_name, { exact: true }).click();
  await page.getByText("Download supplier Excel").waitFor();
  await mark(page.getByText("Download supplier Excel", { exact: true }));
  await shot("detail", 480);
  await page.goto("http://localhost:2411/fulfill");
  await hideAccount();
  await button("New Shipment Request").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").first().selectOption(store.id);
  await dialog.getByText(/Add SKU/).first().waitFor();
  const panel = dialog.getByRole("heading").locator("../..");
  await dialog.getByPlaceholder("BFF, Ella…").fill(lot.sup);
  await mark(dialog.getByRole("combobox").first());
  await panel.screenshot({path: fileURLToPath(new URL("./fulfill-create.png", import.meta.url)), animations: "disabled"});
  await page.keyboard.press("Escape");
  await page.goto("http://localhost:2411/fulfill");
  await hideAccount();
  await button("SKU Master").click();
  await page.getByText(sku.sku, { exact: true }).waitFor();
  await mark(page.getByRole("searchbox", {name: "Search SKU"}));
  await shot("sku", 460);
  await button("Suppliers").click();
  await button("Add account").waitFor();
  await mark(button("Add account"));
  await shot("suppliers", 520);
} finally {
  await browser.close();
}
