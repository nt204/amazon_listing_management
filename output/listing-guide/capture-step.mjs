import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export async function captureStep(page, folder, entries, crop = {}) {
  assert.ok(entries.length >= 1 && entries.length <= 5);
  await mkdir(folder, { recursive: true });
  const measure = () => Promise.all(entries.map(async ([number, locator, expected, badgeSide]) => {
    assert.equal(await locator.count(), 1, fileURLToPath(folder) + " #" + number);
    assert.ok(await locator.isVisible(), "Hidden control " + number);
    const element = await locator.evaluate((node) => [
      node.innerText, node.getAttribute("aria-label"), node.getAttribute("title"),
      node.getAttribute("placeholder"), node.getAttribute("alt"), node.type,
      ...Array.from(node.labels ?? [], (label) => label.innerText),
    ].filter(Boolean).join(" ").trim());
    assert.match(element, expected);
    const rect = await locator.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(rect && rect.x >= 0 && rect.y >= 0 &&
      rect.x + rect.width <= viewport.width && rect.y + rect.height <= viewport.height,
      JSON.stringify({ number, rect, folder }));
    return { number, element, rect, badgeSide };
  }));
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await measure();
  await page.screenshot({ path: fileURLToPath(new URL("overview-raw.png", folder)), animations: "disabled" });
  assert.deepEqual(await measure(), before, "Controls moved during capture");
  await writeFile(new URL("overview-dom.json", folder), JSON.stringify({ scale: 1, groups: [before], crop }, null, 2));
}

export async function captureTrelloConfig(page, action, flow) {
  const config = page.getByRole("button", { name: "Cấu hình Trello", exact: true });
  await action("config", [[1, config, /Cấu hình Trello/, "below-right"]], { left: 38, top: 32, right: 115, bottom: 36 });
  await config.click();
  const heading = page.getByRole("heading", { name: "Cấu hình Trello — " + flow, exact: true });
  await heading.waitFor();
  const input = page.getByPlaceholder(/^https:\/\/trello\.com\/b\//);
  const inspect = page.getByRole("button", { name: "Kiểm Tra & Tải Danh Sách Cột", exact: true });
  await action("config-board", [[1, input, /trello\.com/, "left"], [2, inspect, /Kiểm Tra & Tải Danh Sách Cột/]],
    { left: 25, right: 25, top: 65, bottom: 25 });
  await inspect.click();
  const source = page.getByText("Cột đầu", { exact: true }).locator("..").filter({ has: page.getByRole("combobox") });
  const target = page.getByText("Cột đích", { exact: true }).locator("..").filter({ has: page.getByRole("combobox") });
  await source.getByRole("combobox").selectOption("source-demo");
  await target.getByRole("combobox").selectOption("target-demo");
  const save = page.getByRole("button", { name: /^Lưu Cấu Hình/ });
  await action("config-lists", [
    [1, source, /Cột đầu/], [2, target, /Cột đích/], [3, save, /Lưu Cấu Hình/, "below-right"],
  ], { left: 40, right: 40, top: 25, bottom: 35 });
  await heading.locator("..").getByRole("button").click();
}
