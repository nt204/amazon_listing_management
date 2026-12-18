#!/usr/bin/env node
/**
 * brand_asset_crawler.ts
 * Job riêng, mỗi ngày: tải file bulk chỉ có "Brand asset data" của từng store PPC rồi gửi lên web
 * (POST /api/ppc/brand-assets) để ô "Tìm video" của Lên camp SB05 luôn có video mới.
 *
 * - Không đụng tới 6 báo cáo PPC / hàng đợi job của remote_worker; chỉ dùng chung khoá profile AdsPower.
 * - Mỗi store độc lập: một store lỗi không chặn store khác (cuối cùng thoát mã 1 nếu có store lỗi).
 * - Chạy thử 1 store: npx tsx brand_asset_crawler.ts --store=HSOSTORE
 */
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { downloadBrandAssetFile, ensureAmazonSession, getStoreList, loadEnv, startAdsPowerProfile, stopAdsPowerProfile } from "./crawler";

loadEnv();

const WEB_APP_URL = (process.env.WEB_APP_URL || "https://ncehub.net").replace(/\/$/, "");
const AUTH_TOKEN = process.env.WEB_APP_AUTH_TOKEN || "";
const OUT_ROOT = path.join(os.homedir(), "AmazonPpcCrawler", "downloads", "brand-assets");
const STORE_TIMEOUT_MS = 20 * 60_000;

async function pushToWeb(filePath: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(filePath)]), path.basename(filePath));
  const res = await fetch(`${WEB_APP_URL}/api/ppc/brand-assets`, {
    method: "POST",
    headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: { brands: Array<{ brandName: string; videos: number; total: number }> } } | null;
  if (!res.ok || !json?.success) throw new Error(json?.error || `Web trả HTTP ${res.status}`);
  return json.data!.brands.map((b) => `${b.brandName || "brand"}: ${b.videos} video / ${b.total} asset`).join("; ");
}

async function runStore(store: { store_name: string; profile_id: string }, dateStr: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STORE_TIMEOUT_MS);
  const cdp = await startAdsPowerProfile(store.profile_id, "brand asset crawler");
  try {
    const browser = await chromium.connectOverCDP(cdp);
    try {
      const context = browser.contexts()[0];
      if (!context) throw new Error("Không thấy context trình duyệt.");
      let page = context.pages().find((p) => p.url().includes("advertising.amazon.com"));
      if (!page) {
        page = await context.newPage();
        await page.goto("https://advertising.amazon.com/reports", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(3000);
      }
      for (const p of context.pages()) {
        if (p !== page && (p.url().includes("adspower") || p.url() === "about:blank" || p.url().includes("chrome://"))) await p.close().catch(() => {});
      }
      await ensureAmazonSession(page, store.store_name);
      const entityId = page.url().match(/entityId=([A-Z0-9]+)/)?.[1] || "";
      const file = await downloadBrandAssetFile(page, entityId ? `?entityId=${entityId}` : "", store.store_name, path.join(OUT_ROOT, dateStr, store.store_name), controller.signal);
      return await pushToWeb(file);
    } finally {
      await browser.close().catch(() => {});
    }
  } finally {
    clearTimeout(timer);
    await stopAdsPowerProfile(store.profile_id).catch(() => {});
  }
}

async function main() {
  if (!AUTH_TOKEN) throw new Error("Thiếu WEB_APP_AUTH_TOKEN trong config.env.");
  const only = process.argv.find((a) => a.startsWith("--store="))?.slice(8).toUpperCase();
  const stores = getStoreList().filter((s) => !only || s.store_name.toUpperCase() === only);
  if (!stores.length) throw new Error(only ? `Không có store ${only} trong stores.json.` : "Không có store nào.");
  const dateStr = new Date().toISOString().slice(0, 10);
  let failed = 0;
  for (const store of stores) {
    console.log(`\n[BRAND ASSET] ===== ${store.store_name} =====`);
    try {
      console.log(`[BRAND ASSET] ${store.store_name}: ${await runStore(store, dateStr)}`);
    } catch (err) {
      failed++;
      console.error(`[BRAND ASSET] ${store.store_name} LỖI: ${(err as Error).message}`);
    }
  }
  console.log(`\n[BRAND ASSET] Xong: ${stores.length - failed}/${stores.length} store.`);
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error("[BRAND ASSET] FATAL:", err);
  process.exit(1);
});
