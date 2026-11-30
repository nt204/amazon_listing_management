import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";

const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
try {
  for (const [dir, name] of [
    ["listing-guide", "HUONG_DAN_LISTING_DE_HIEU.pdf"],
    ["mockup-guide", "HUONG_DAN_MOCKUP_DESIGN.pdf"],
    ["ppc-guide", "HUONG_DAN_PPC_ANALYTICS.pdf"],
    ["accounting-guide", "HUONG_DAN_KE_TOAN.pdf"],
    ["ppc-advanced-guide", "HUONG_DAN_PPC_NANG_CAO.pdf"],
  ]) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(dir)) continue;
    const page = await browser.newPage();
    await page.goto(pathToFileURL("output/" + dir + "/guide.html").href);
    const count = await page.evaluate(async () => {
      await Promise.all([...document.images].map((image) => image.decode()));
      return document.images.length;
    });
    await page.pdf({ path: "output/" + dir + "/" + name, preferCSSPageSize: true, printBackground: true });
    console.log(dir, count, "verified image references");
    await page.close();
  }
} finally {
  await browser.close();
}
