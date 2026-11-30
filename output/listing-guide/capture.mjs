import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const output = new URL("./", import.meta.url);
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 1 });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const demo = {
      configured: true, boardId: "DemoB001", listingSourceListId: "source-demo", listingTargetListId: "target-demo",
      items: [], cards: [], brands: [], templates: [], batches: [], lists: [],
      reviewCards: path === "/api/trello/cards" ? [{
        id: "demo-001", name: "DEMO-001 Glass Ornament", desc: "", attachments: [], labels: [],
        url: "https://example.com/demo-001", dateLastActivity: "2026-11-26T00:00:00Z",
      }] : [],
      listingCards: [],
    };
    return route.fulfill({ json: demo });
  });
  await page.goto("http://localhost:2411/?view=listing");
  const button = (name, exact = false) => page.getByRole("button", { name, exact });
  const headingGroup = (name) => page.getByRole("heading", { name, exact: true }).locator("..");
  await button(/AI MODEL/i).waitFor();
  await page.getByText(/DEMO-001/).first().waitFor();
  assert.equal(await page.getByText("Board ID / URL Trello Board", { exact: true }).isVisible(), false);
  const account = button(/^Mở menu tài khoản/);
  assert.equal(await account.count(), 1);
  await account.evaluate((el) => { el.textContent = "Tài khoản demo"; });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
  const groups = [
    [
      [1, button("Listing", true), /Listing/],
      [2, button(/AI MODEL/i), /AI MODEL/i],
      [3, button(/THƯƠNG HIỆU/i), /THƯƠNG HIỆU/i],
      [4, button(/^TEMPLATE/i), /^TEMPLATE/i],
      [7, button("Lịch Sử Batch", true), /Lịch Sử Batch/],
    ],
    [
      [5, headingGroup("Cột đầu Listing"), /Cột đầu Listing/i],
      [6, headingGroup("Cột đích Listing"), /Cột đích Listing/i],
    ],
  ];
  async function measure() {
    return Promise.all(groups.map((group) => Promise.all(group.map(async ([number, locator, expected]) => {
      assert.equal(await locator.count(), 1, `Callout ${number} must match exactly one element`);
      assert.ok(await locator.isVisible(), `Callout ${number} is hidden`);
      const element = (await locator.innerText()).trim();
      assert.match(element, expected);
      const rect = await locator.boundingBox();
      assert.ok(rect && rect.width > 0 && rect.height > 0);
      return { number, element, rect };
    }))));
  }
  const before = await measure();
  await page.screenshot({ path: new URL("overview-raw.png", output).pathname.replaceAll("%20", " "), animations: "disabled" });
  assert.deepEqual(await measure(), before, "Elements moved during capture");
  await writeFile(new URL("overview-dom.json", output), JSON.stringify({ scale: 1, groups: before }, null, 2));
} finally {
  await browser.close();
}
