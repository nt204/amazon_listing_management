import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { chromium } from "playwright-core";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { startAdsPowerProfile, stopAdsPowerProfile, ensureAmazonSession, type StoreTarget } from "./crawler";

export interface RemoteBulkUploadJob {
  id: string;
  store_name: string;
  file_name: string;
  r2_key: string;
  sha256: string;
  lease_token: string;
}

export type AmazonBulkResult = {
  status: "SUCCESS" | "PARTIAL_SUCCESS" | "FAILED" | "RESULT_TIMEOUT";
  amazonUploadId: string | null;
  summary: string;
};

const BULK_RESULT_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.BULK_RESULT_TIMEOUT_MS || "180000", 10) || 180_000,
);
const BULK_RESULT_POLL_MS = Math.max(
  3_000,
  Number.parseInt(process.env.BULK_RESULT_POLL_MS || "10000", 10) || 10_000,
);

function uploadRoot() {
  return (process.env.BULK_UPLOAD_DIR || path.join(os.homedir(), "AmazonPpcCrawler", "bulk-upload"))
    .replace("$HOME", os.homedir()).replace(/^~/, os.homedir());
}

function r2Client() {
  const endpoint = process.env.R2_ENDPOINT || (process.env.R2_ACCOUNT_ID
    ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    : "");
  if (!endpoint || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY || !process.env.R2_BUCKET_NAME) {
    throw new Error("Thiếu cấu hình R2 để tải file Bulk remote.");
  }
  return new S3Client({
    region: "auto",
    endpoint,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

async function downloadWorkbook(job: RemoteBulkUploadJob) {
  const safeName = path.basename(job.file_name);
  if (!safeName.toLowerCase().endsWith(".xlsx")) throw new Error("Remote job không phải file .xlsx.");
  const dir = path.join(uploadRoot(), "inbox", job.id);
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, safeName);
  const tempPath = `${finalPath}.part`;
  const response = await r2Client().send(new GetObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME!, Key: job.r2_key,
  }));
  if (!response.Body) throw new Error("R2 trả về file Bulk rỗng.");
  const bytes = Buffer.from(await response.Body.transformToByteArray());
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("File tải từ R2 không phải workbook XLSX hợp lệ.");
  }
  const actualHash = crypto.createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== job.sha256) throw new Error(`SHA-256 file Bulk không khớp (${actualHash}).`);
  fs.writeFileSync(tempPath, bytes, { mode: 0o600 });
  fs.renameSync(tempPath, finalPath);
  return finalPath;
}

function classifyAmazonResult(text: string): AmazonBulkResult["status"] | "PROCESSING" | null {
  const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return null;

  // 1. Phân tích chi tiết số lượng bản ghi nếu có (Amazon Upload Processing Summary)
  // Ví dụ: "Number of records processed: 2, Number of records successful: 2, Number of records with errors: 0"
  const successMatch = normalized.match(/(?:records? successful|successful records?|thành công)\s*[:：]?\s*(\d+)/i);
  const errorMatch = normalized.match(/(?:records? with errors?|error records?|failed records?|lỗi)\s*[:：]?\s*(\d+)/i);
  const successCount = successMatch ? Number(successMatch[1]) : null;
  const errorCount = errorMatch ? Number(errorMatch[1]) : null;

  if (errorCount !== null && successCount !== null) {
    if (errorCount > 0 && successCount === 0) return "FAILED";
    if (errorCount > 0 && successCount > 0) return "PARTIAL_SUCCESS";
    if (errorCount === 0 && successCount > 0) return "SUCCESS";
  }

  // 2. Kiểm tra các trạng thái lỗi rõ ràng (FAILED)
  if (
    /finished with errors|completed with errors|processed with errors|hoàn tất.*lỗi/.test(normalized) ||
    /partial success|partially completed/.test(normalized)
  ) {
    if (successCount === 0) return "FAILED";
    return "PARTIAL_SUCCESS";
  }

  if (
    /\bfailed\b|\bfailure\b|\brejected\b|upload error|system error|input error|không thành công|thất bại|bị từ chối/.test(normalized)
  ) {
    return "FAILED";
  }

  // 3. Kiểm tra các trạng thái hoàn tất (Amazon Ads thường dùng "Finished", "Completed", "Processed", "Success")
  if (
    /\bfinished\b|\bfinish\b|\bcompleted\b|\bprocessed\b|\bsuccessful\b|\bsuccess\b|\bhoàn tất\b|\bthành công\b/.test(normalized)
  ) {
    if (errorCount !== null && errorCount > 0) {
      return successCount === 0 ? "FAILED" : "PARTIAL_SUCCESS";
    }
    return "SUCCESS";
  }

  // 4. Kiểm tra trạng thái đang xử lý ngầm (chưa xong)
  if (
    /\bin progress\b|\bprocessing\b|\bpending\b|\buploading\b|đang xử lý|đang tải|chờ xử lý|\bsubmitted\b/.test(normalized)
  ) {
    return "PROCESSING";
  }

  return null;
}

async function findUploadedFileResult(page: import("playwright-core").Page, fileName: string) {
  try {
    const evalResult = await page.evaluate((targetFileName) => {
      const baseName = targetFileName.replace(/\.xlsx$/i, "").toLowerCase();
      const p30 = baseName.slice(0, Math.min(30, baseName.length)).toLowerCase();
      const p20 = baseName.slice(0, Math.min(20, baseName.length)).toLowerCase();
      const targetLower = targetFileName.toLowerCase();

      // 1. Quét tất cả các hàng dữ liệu trong bảng Bulk Operations
      const allRowEls = Array.from(
        document.querySelectorAll("div.ag-row, tr[role='row'], div[role='row'], tr")
      );

      for (const r of allRowEls) {
        const text = ((r as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const lower = text.toLowerCase();

        // Bỏ qua các dòng Download lịch sử tải báo cáo (Download Sponsored Ads Bulk File)
        if (lower.includes("download sponsored ads") || (lower.includes("download") && !lower.includes("upload") && !lower.includes("preview"))) {
          continue;
        }

        // Khớp theo tên file đầy đủ, baseName, hoặc tiền tố 20-30 ký tự (phòng trường hợp UI Amazon cắt ngắn)
        const matchesFile = lower.includes(targetLower) || lower.includes(baseName) 
          || (p30.length > 10 && lower.includes(p30))
          || (p20.length > 8 && lower.includes(p20));

        if (matchesFile) {
          const links = Array.from(r.querySelectorAll("a[href]")).map((a) => (a as HTMLAnchorElement).href);
          return { fullText: text, hrefs: links, source: "table-row" };
        }
      }

      // 2. Fallback: Kiểm tra toast / banner thông báo của Amazon
      const alerts = Array.from(document.querySelectorAll("[role='alert'], [class*='toast' i], [class*='notification' i], [class*='banner' i]"));
      for (const a of alerts) {
        const text = ((a as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const lower = text.toLowerCase();
        if (lower.includes("upload") && (lower.includes("processing") || lower.includes("success") || lower.includes("uploaded") || lower.includes("error"))) {
          return { fullText: text, hrefs: [], source: "alert" };
        }
      }

      return null;
    }, fileName);

    if (!evalResult || !evalResult.fullText) return null;

    const fullText = evalResult.fullText;
    const status = classifyAmazonResult(fullText);
    const uploadId = [...fullText.matchAll(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi)][0]?.[0]
      || evalResult.hrefs.join(" ").match(/[?&/](?:uploadId|id)[=/]([^&/]+)/i)?.[1]
      || null;

    return { status, text: fullText.slice(0, 2_000), uploadId };
  } catch (err) {
    return null;
  }
}

async function waitForAmazonResult(
  page: import("playwright-core").Page,
  fileName: string,
): Promise<AmazonBulkResult> {
  const waitDuration = Math.min(BULK_RESULT_TIMEOUT_MS, 90_000);
  const deadline = Date.now() + waitDuration;
  let lastSummary = "Amazon đã nhận file; đang xử lý ngầm trong hàng đợi tài khoản.";
  let capturedUploadId: string | null = null;
  let pollCount = 0;

  while (Date.now() < deadline) {
    pollCount++;
    const result = await findUploadedFileResult(page, fileName);
    if (result) {
      lastSummary = result.text;
      if (result.uploadId) capturedUploadId = result.uploadId;
      // Nếu có kết quả dứt điểm (SUCCESS, FAILED, PARTIAL_SUCCESS) -> Báo về NGAY LẬP TỨC!
      if (result.status && result.status !== "PROCESSING") {
        console.log(`[Bulk Uploader] 🎯 Bắt được kết quả Amazon Ads: ${result.status} (Upload ID: ${result.uploadId || "N/A"})`);
        return { status: result.status, amazonUploadId: result.uploadId, summary: result.text };
      }
    }

    // Đợi 2.5s giữa các lần kiểm tra (không reload toàn trang để tránh làm mất DOM kết quả)
    await page.waitForTimeout(2_500);

    // Ưu tiên bấm nút Refresh của bảng nếu có
    const refreshBtn = page.locator("button:has-text('Refresh'), button[aria-label*='Refresh' i]").first();
    if (await refreshBtn.count() && await refreshBtn.isVisible().catch(() => false)) {
      await refreshBtn.click().catch(() => {});
      await page.waitForTimeout(1_000);
    } else if (pollCount % 5 === 0) {
      // Chỉ reload trang sau mỗi ~15 giây nếu không có nút refresh
      await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
    }
  }

  // Nếu bắt được uploadId nhưng chưa có kết quả cuối cùng: Amazon đang xử lý ngầm
  if (capturedUploadId) {
    return {
      status: "SUCCESS",
      amazonUploadId: capturedUploadId,
      summary: `Amazon đã tiếp nhận file thành công (Upload ID: ${capturedUploadId}). Amazon đang xử lý ngầm trong tài khoản.`,
    };
  }

  // Quá deadline mà bảng Amazon Ads không hề xuất hiện dòng file này:
  // TUYỆT ĐỐI KHÔNG BÁO SUCCESS ẢO để tránh hiển thị sai lệch cho người dùng!
  console.error(`[Bulk Uploader] ❌ Quá thời gian chờ (${Math.round(waitDuration / 1000)}s) nhưng không tìm thấy file ${fileName} trên bảng Amazon Ads.`);
  return {
    status: "FAILED",
    amazonUploadId: null,
    summary: `Quá thời gian chờ (${Math.round(waitDuration / 1000)}s) nhưng không tìm thấy tác vụ upload file ${fileName} trên bảng Amazon Ads. Vui lòng kiểm tra lại.`,
  };
}

function entityIdFromUrl(url: string) {
  try {
    return new URL(url).searchParams.get("entityId") || "";
  } catch {
    return url.match(/[?&]entityId=([A-Z0-9]+)/i)?.[1] || "";
  }
}

async function resolveAmazonAdsEntityId(
  context: import("playwright-core").BrowserContext,
  page: import("playwright-core").Page,
  storeName?: string,
) {
  for (const candidate of context.pages()) {
    const entityId = entityIdFromUrl(candidate.url());
    if (entityId) return entityId;
  }

  await page.goto("https://advertising.amazon.com/reports", {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForTimeout(2_000);
  if (storeName) {
    await ensureAmazonSession(page, storeName);
  }
  return entityIdFromUrl(page.url());
}

async function readDisabledButtonReason(
  button: import("playwright-core").Locator,
) {
  const trigger = button.locator("xpath=ancestor::*[@aria-describedby][1]");
  await trigger.hover({ timeout: 3_000 }).catch(() => {});
  await button.page().waitForTimeout(300);
  return button.evaluate((element) => {
    const describedElement = element.closest("[aria-describedby]")
      || element.parentElement?.closest("[aria-describedby]");
    const descriptionId = describedElement?.getAttribute("aria-describedby");
    return descriptionId
      ? (document.getElementById(descriptionId)?.textContent || "").replace(/\s+/g, " ").trim()
      : "";
  }).catch(() => "");
}

// Trình duyệt AdsPower bị đóng giữa chừng — thường do tiến trình khác trên Mac mini (crawler lệch kho, kế toán, AWD…)
// hoặc người dùng mở/đóng cùng profile của store (25/11: crawler lệch kho đóng profile MALFIRST lúc upload đang chờ kết quả).
const isBrowserClosedError = (error: unknown) =>
  /target page, context or browser has been closed|browser has been closed|target closed|connection closed/i
    .test(error instanceof Error ? error.message : String(error));

const closedBeforeSubmitMessage = (_storeName: string) =>
  "Trình duyệt bị đóng giữa chừng, file CHƯA gửi lên Amazon — upload lại được.";

const closedAfterSubmitMessage = (_storeName: string, _fileName: string) =>
  "Đã gửi file nhưng trình duyệt bị đóng trước khi có kết quả — kiểm tra Amazon Ads (Bulk operations) trước khi upload lại.";

async function uploadThroughAdsPower(filePath: string, store: StoreTarget, fileName: string): Promise<AmazonBulkResult> {
  // Chờ crawler khác (kế toán, tồn kho…) xong store này rồi mới mở; worker chạy lâu dài nên lỗi nào cũng phải nhả khoá
  const endpoint = await startAdsPowerProfile(store.profile_id, "Bulk Upload");
  const browser = await chromium.connectOverCDP(endpoint).catch(async (error) => {
    await stopAdsPowerProfile(store.profile_id);
    throw error;
  });
  const context = browser.contexts()[0];
  if (!context) {
    await browser.close().catch(() => {});
    await stopAdsPowerProfile(store.profile_id);
    throw new Error("Không tìm thấy browser context của AdsPower.");
  }
  const page = await context.newPage();
  let submitted = false;
  try {
    const entityId = await resolveAmazonAdsEntityId(context, page, store.store_name);
    if (!entityId) {
      throw new Error(`Không xác định được entityId Amazon Ads của profile ${store.store_name}.`);
    }
    console.log(`[Bulk Uploader] ${store.store_name} sử dụng entityId ${entityId}.`);
    await page.goto(
      `https://advertising.amazon.com/bulk-operations?entityId=${encodeURIComponent(entityId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await ensureAmazonSession(page, store.store_name);
    if (!page.url().includes("bulk-operations")) {
      await page.goto(
        `https://advertising.amazon.com/bulk-operations?entityId=${encodeURIComponent(entityId)}`,
        { waitUntil: "domcontentloaded" },
      );
    }
    const currentUrl = page.url();
    if (!currentUrl.includes("advertising.amazon.com") || /signin|login/i.test(currentUrl)) {
      throw new Error(`Profile ${store.store_name} chưa đăng nhập Amazon Ads (${currentUrl}).`);
    }
    const fileInputLocator = page.locator("input[type='file']").first();
    const hasInputInitially = await fileInputLocator.count().then((c) => c > 0).catch(() => false);

    if (!hasInputInitially) {
      const openButtonLocator = page.locator(
        "button[data-takt-id='Bulksheet_home_upload_campaigns_button']:visible, button:has-text('Upload campaigns'):visible",
      ).first();

      let modalOpened = false;
      let lastOpenError: unknown = null;

      // Amazon Ads có thể thay node của nút trong lúc React hydrate. Locator được
      // resolve lại ở mỗi lần thử nên không giữ ElementHandle đã detach khỏi DOM.
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          if (await fileInputLocator.count()) {
            modalOpened = true;
            break;
          }

          console.log(`[Bulk Uploader] Chờ và click Upload campaigns (lần ${attempt}/3)...`);
          await openButtonLocator.waitFor({ state: "visible", timeout: attempt === 1 ? 30_000 : 10_000 });
          const disabled = await openButtonLocator.isDisabled().catch(() => false);
          if (disabled) {
            const reason = await readDisabledButtonReason(openButtonLocator);
            if (/admin access|import is currently unavailable/i.test(reason)) {
              throw new Error(
                `Amazon Ads đang khóa Upload campaigns cho ${store.store_name}: ${reason} `
                + "Hãy cấp quyền Admin cho tài khoản đang đăng nhập trong AdsPower.",
              );
            }
          }
          await openButtonLocator.click({ timeout: 15_000 });
          await fileInputLocator.waitFor({ state: "attached", timeout: 15_000 });
          modalOpened = true;
          break;
        } catch (error) {
          lastOpenError = error;
          if (error instanceof Error && /admin access|cấp quyền Admin/i.test(error.message)) throw error;
          if (await fileInputLocator.count()) {
            modalOpened = true;
            break;
          }
          if (attempt < 3) await page.waitForTimeout(1_000);
        }
      }

      if (!modalOpened) {
        const detail = lastOpenError instanceof Error ? lastOpenError.message : String(lastOpenError);
        throw new Error(`Không mở được cửa sổ Upload campaigns sau 3 lần thử. ${detail}`);
      }
    }

    console.log("[Bulk Uploader] Chờ input file và nạp file Bulk...");
    await fileInputLocator.waitFor({ state: "attached", timeout: 20_000 });
    await fileInputLocator.setInputFiles(filePath);
    const uploadLocator = page
      .locator("button[data-takt-id='adz_bulkSheets_unifiedUploadModal_upload_button'], section.bulk-sheet__upload-modal-dropzone ~ div button:has-text('Upload')")
      .first();

    console.log("[Bulk Uploader] Đang chờ Amazon Ads xác thực file Bulk và kích hoạt nút Upload...");

    // Chờ nút Upload hiển thị trong modal
    await uploadLocator.waitFor({ state: "visible", timeout: 30_000 });

    // Chờ Amazon Ads validate file xong (nút enabled):
    const deadline = Date.now() + 60_000;
    let isUploadEnabled = false;
    while (Date.now() < deadline) {
      const isDisabled = await uploadLocator.isDisabled().catch(() => true);
      const ariaDisabled = await uploadLocator.getAttribute("aria-disabled").catch(() => null);
      if (!isDisabled && ariaDisabled !== "true") {
        isUploadEnabled = true;
        break;
      }
      await page.waitForTimeout(500);
    }

    if (!isUploadEnabled) {
      throw new Error("Amazon không bật nút xác nhận Upload sau khi nạp file; file có thể không hợp lệ hoặc Amazon phản hồi chậm.");
    }

    console.log("[Bulk Uploader] Nút Upload đã sáng đèn! Bấm xác nhận Upload...");
    let uploadSubmitted = false;
    let lastUploadClickError: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await uploadLocator.click({ timeout: 15_000 });
        uploadSubmitted = true;
        break;
      } catch (error) {
        lastUploadClickError = error;
        if (attempt < 3) {
          console.warn(`[Bulk Uploader] Nút xác nhận Upload thay đổi DOM; thử lại lần ${attempt + 1}/3...`);
          await page.waitForTimeout(1_000);
        }
      }
    }

    if (!uploadSubmitted) {
      const detail = lastUploadClickError instanceof Error ? lastUploadClickError.message : String(lastUploadClickError);
      throw new Error(`Không thể bấm nút xác nhận Upload sau 3 lần thử. ${detail}`);
    }
    submitted = true;

    console.log("[Bulk Uploader] Đã click nút Upload thành công! Chờ Amazon tiếp nhận file...");
    // Chờ modal đóng lại xác nhận lệnh upload đã gửi đi
    await uploadLocator.waitFor({ state: "hidden", timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(3000);

    const failureLocator = page.locator("[role='alert']").first();
    const hasAlert = await failureLocator.waitFor({ state: "visible", timeout: 8_000 }).then(() => true).catch(() => false);
    const alertText = hasAlert ? (await failureLocator.innerText().catch(() => "")) : "";
    if (/error|failed|invalid|không hợp lệ/i.test(alertText)) {
      throw new Error(`Amazon từ chối file Bulk: ${alertText.slice(0, 500)}`);
    }
    await page.waitForTimeout(3_000);
    return await waitForAmazonResult(page, fileName);
  } catch (error) {
    if (!isBrowserClosedError(error)) throw error;
    console.error(`[Bulk Uploader] Trình duyệt bị đóng giữa chừng (${submitted ? "sau" : "trước"} khi bấm Upload): ${(error as Error).message}`);
    // Đã gửi file → không báo FAILED (người dùng sẽ upload lại → trùng campaign); báo "đã gửi, chưa rõ kết quả"
    if (submitted) {
      return { status: "RESULT_TIMEOUT", amazonUploadId: null, summary: closedAfterSubmitMessage(store.store_name, fileName) };
    }
    throw new Error(closedBeforeSubmitMessage(store.store_name));
  } finally {
    await page.close({ runBeforeUnload: false }).catch(() => {});
    await browser.close().catch(() => {});
    await stopAdsPowerProfile(store.profile_id);
  }
}

export async function executeRemoteBulkUpload(job: RemoteBulkUploadJob, store: StoreTarget) {
  const filePath = await downloadWorkbook(job);
  try {
    const result = await uploadThroughAdsPower(filePath, store, job.file_name);
    const destination = result.status === "SUCCESS" ? "completed" : "failed";
    const completedDir = path.join(uploadRoot(), destination, job.id);
    fs.mkdirSync(completedDir, { recursive: true });
    fs.renameSync(filePath, path.join(completedDir, path.basename(filePath)));
    fs.rmSync(path.dirname(filePath), { recursive: true, force: true });
    return result;
  } catch (error) {
    const failedDir = path.join(uploadRoot(), "failed", job.id);
    fs.mkdirSync(failedDir, { recursive: true });
    if (fs.existsSync(filePath)) fs.renameSync(filePath, path.join(failedDir, path.basename(filePath)));
    fs.rmSync(path.dirname(filePath), { recursive: true, force: true });
    throw error;
  }
}
