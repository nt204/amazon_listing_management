import "server-only";

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { listStores } from "./accounting-db";
import { canonicalStoreName } from "./access";
import { importCheckShipmentsFromCsv } from "./inventory-db";
import { parseOrdersBuffer, batchUpsertOrders } from "./orders-db";
import { parseAdsBuffer, batchUpsertAds } from "./ads-db";
import { parseReturnBuffer, batchUpsertReturns } from "./returns-db";
import { parseServiceFeeBuffer, batchUpsertServiceFees } from "./service-fees-db";
import { assertRowsInsideCoverage, coverageFromAccountingFileName } from "./import-coverage";
import { triggerDailyReportCheckAfterImport } from "./daily-business-reporter";

export type AccountingReportCategory = "daily" | "monthly" | "inventory";

export interface ManagedAccountingFile {
  id: string;
  r2Key: string;
  reportDate: string;
  storeName: string;
  fileName: string;
  fileTypeCode: string;
  fileTypeLabel: string;
  category: AccountingReportCategory;
  sizeBytes: number;
  lastModified: string;
  isIngestable: boolean;
  downloadUrl?: string;
  localPath?: string;
}

export interface AccountingFileStats {
  totalFiles: number;
  totalBytes: number;
  storesCount: number;
  datesCount: number;
  latestDate: string;
  latestModified?: string;
  dailyFilesCount?: number;
  monthlyFilesCount?: number;
  inventoryFilesCount?: number;
}

function getR2Client() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME || "amazon-listing-production";
  const prefix = (process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "");

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const client = new S3Client({
    region: "auto",
    endpoint: process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  return { client, bucket, prefix };
}

export async function uploadAccountingFileToR2(
  buffer: Buffer,
  storeName: string,
  reportDate: string,
  fileName: string
): Promise<{ r2Key: string; fileName: string }> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Chưa cấu hình Cloudflare R2.");
  }

  const cleanStore = storeName.toUpperCase().trim();
  const r2Key = `${r2.prefix}/${reportDate}/${cleanStore}/${fileName}`;

  await r2.client.send(
    new PutObjectCommand({
      Bucket: r2.bucket,
      Key: r2Key,
      Body: buffer,
      ContentType: fileName.endsWith(".tsv") || fileName.endsWith(".txt") ? "text/tab-separated-values" : "text/csv",
    })
  );

  return { r2Key, fileName };
}

import { parseInventoryLedgerContent, ingestInventoryLedgerRows } from "./inventory-ledger-db";

export function detectFileType(fileName: string, dateStr?: string): {
  code: string;
  label: string;
  category: AccountingReportCategory;
  isIngestable: boolean;
} {
  const lower = fileName.toLowerCase();
  const isMonthlyDate = dateStr ? /^\d{4}-\d{2}$/.test(dateStr) : false;
  const isMonthlyFile =
    isMonthlyDate ||
    lower.includes("monthly") ||
    lower.includes("date_range") ||
    lower.includes("daterange") ||
    lower.includes("bao_cao_thang") ||
    lower.includes("baocaothang") ||
    /_\d{4}-\d{2}\.(tsv|csv|txt|pdf)$/i.test(fileName);

  // 1. Nếu là tệp thuộc kỳ báo cáo tháng (Monthly)
  if (isMonthlyFile) {
    if (lower.includes("01_portfolios") || lower.includes("portfolio")) {
      return { code: "01_PORTFOLIOS_MONTHLY", label: "01. Ads Portfolios tháng", category: "monthly", isIngestable: true };
    }
    if (lower.includes("02_allorders") || lower.includes("allorders") || lower.includes("all orders")) {
      return { code: "02_ALL_ORDERS_MONTHLY", label: "02. Đơn hàng All Orders tháng", category: "monthly", isIngestable: true };
    }
    if (lower.includes("05_campaigns") || lower.includes("campaign")) {
      return { code: "05_CAMPAIGNS_MONTHLY", label: "05. Chi phí Ads tháng", category: "monthly", isIngestable: true };
    }
    if (lower.includes("11_removal") || lower.includes("removal_order") || lower.includes("removalorder")) {
      return { code: "11_REMOVAL_ORDER_DETAIL", label: "11. Chi tiết tiêu hủy/rút hàng (Removal Order)", category: "monthly", isIngestable: true };
    }
    if (lower.includes("12_inbound") || lower.includes("inbound_placement") || lower.includes("inboundplacement")) {
      return { code: "12_INBOUND_PLACEMENT_FEES", label: "12. Phí đặt hàng nhập kho (Inbound Placement)", category: "monthly", isIngestable: true };
    }
    if (lower.includes("13_longterm") || lower.includes("longterm_storage") || lower.includes("long_term_storage")) {
      return { code: "13_LONGTERM_STORAGE_FEES", label: "13. Phí lưu kho dài hạn (Long-Term Storage)", category: "monthly", isIngestable: true };
    }
    if (lower.includes("14_monthlystorage") || lower.includes("monthly_storage") || lower.includes("storage_fee")) {
      return { code: "14_MONTHLY_STORAGE_FEES", label: "14. Phí lưu kho tháng (Monthly Storage)", category: "monthly", isIngestable: true };
    }
    if (lower.includes("15_daterange") || lower.includes("daterangetransaction") || lower.includes("transaction_date_range") || lower.includes("monthlyunifiedtransaction")) {
      return { code: "15_PAYMENTS_TRANSACTIONS", label: "15. Báo cáo giao dịch Date Range (Transactions)", category: "monthly", isIngestable: true };
    }
    if (lower.includes("16_daterangesummary") || lower.includes("daterangesummary") || lower.includes("summary_date_range")) {
      return { code: "16_PAYMENTS_SUMMARY", label: "16. Tổng kết Date Range (Summary)", category: "monthly", isIngestable: false };
    }
    return {
      code: "10_MONTHLY_REPORT",
      label: "10. Báo cáo tổng kết tháng",
      category: "monthly",
      isIngestable: false,
    };
  }

  // 2. Báo cáo tồn kho: FBA Ledger + AWD Ledger tải theo tuần & theo tháng
  if (
    lower.includes("09_inventoryledger") ||
    lower.includes("inventoryledger") ||
    lower.includes("inventory_ledger") ||
    lower.includes("ledger_report") ||
    lower.includes("ledgerreport") ||
    lower.includes("inventory ledger")
  ) {
    return { code: "09_INVENTORY_LEDGER", label: "09. Tồn kho Inventory Ledger FBA", category: "inventory", isIngestable: true };
  }
  if (lower.includes("awd_ledger") || lower.includes("awd_inventory") || (lower.includes("awd") && lower.includes("ledger"))) {
    return { code: "AWD_INVENTORY_LEDGER", label: "Tồn kho AWD Ledger", category: "inventory", isIngestable: false };
  }
  if (lower.includes("ledger") || lower.includes("ton_kho") || lower.includes("tonkho")) {
    return { code: "INVENTORY_OTHER", label: "Báo cáo tồn kho", category: "inventory", isIngestable: false };
  }

  // 3. Báo cáo ngày: 8 file kế toán tải hằng ngày (File 01 -> File 08)
  if (lower.includes("01_portfolios") || lower.includes("portfolio")) {
    return { code: "01_PORTFOLIOS", label: "01. Danh mục Portfolios", category: "daily", isIngestable: true };
  }
  if (lower.includes("02_allorders") || lower.includes("allorders") || lower.includes("all orders")) {
    return { code: "02_ALL_ORDERS", label: "02. Đơn hàng All Orders", category: "daily", isIngestable: true };
  }
  if (lower.includes("03_returns") || lower.includes("returns")) {
    return { code: "03_RETURNS", label: "03. Trả hàng Returns", category: "daily", isIngestable: true };
  }
  if (lower.includes("04_servicefees") || lower.includes("servicefees") || lower.includes("service fees")) {
    return { code: "04_SERVICE_FEES", label: "04. Phí dịch vụ Service Fees", category: "daily", isIngestable: true };
  }
  if (lower.includes("05_campaigns") || lower.includes("campaign")) {
    return { code: "05_CAMPAIGNS", label: "05. Chi phí Ads (Portfolios)", category: "daily", isIngestable: true };
  }
  if (lower.includes("06_fbainventory") || lower.includes("fbainventory") || lower.includes("fba inventory")) {
    return { code: "06_FBA_INVENTORY", label: "06. Tồn kho FBA Inventory", category: "daily", isIngestable: true };
  }
  if (lower.includes("07_shipments") || lower.includes("shipment")) {
    return { code: "07_SHIPMENTS", label: "07. Lô hàng Inbound Shipments", category: "daily", isIngestable: true };
  }
  if (lower.includes("08_dcshipments") || lower.includes("dcshipments") || lower.includes("dc-shipment")) {
    return { code: "08_DC_SHIPMENTS", label: "08. Lô hàng Distribution Center (AWD)", category: "daily", isIngestable: false };
  }

  return { code: "OTHER", label: "Khác", category: "daily", isIngestable: false };
}

export async function listManagedAccountingFiles(options?: {
  storeName?: string;
  reportDate?: string;
  category?: AccountingReportCategory | "ALL";
  /** Chỉ lấy file của các store này (phân quyền kế toán). */
  canUseStore?: (storeName: string) => boolean;
}): Promise<{
  files: ManagedAccountingFile[];
  stats: AccountingFileStats;
  availableStores: string[];
  availableDates: string[];
}> {
  const r2 = getR2Client();
  const fileMap = new Map<string, ManagedAccountingFile>();

  // 1. Quét từ Cloudflare R2
  if (r2) {
    try {
      let continuationToken: string | undefined = undefined;
      do {
        const command = new ListObjectsV2Command({
          Bucket: r2.bucket,
          Prefix: `${r2.prefix}/`,
          ContinuationToken: continuationToken,
          MaxKeys: 1000,
        });
        const res: any = await r2.client.send(command);

        if (res.Contents) {
          for (const item of res.Contents) {
            const key = item.Key || "";
            if (!key || key.endsWith("/") || key.endsWith(".DS_Store") || key.endsWith("manifest.json")) continue;

            // Pattern: prefix/YYYY-MM-DD/STORE_NAME/fileName
            const subPath = key.slice(r2.prefix.length).replace(/^\/+/, "");
            const parts = subPath.split("/");
            if (parts.length >= 3) {
              const dateStr = parts[0];
              const storeStr = parts[1].toUpperCase();
              const fname = parts.slice(2).join("/");

              const typeInfo = detectFileType(fname, dateStr);
              const fileId = `${dateStr}_${storeStr}_${fname}`;

              fileMap.set(fileId, {
                id: fileId,
                r2Key: key,
                reportDate: dateStr,
                storeName: storeStr,
                fileName: fname,
                fileTypeCode: typeInfo.code,
                fileTypeLabel: typeInfo.label,
                category: typeInfo.category,
                sizeBytes: item.Size || 0,
                lastModified: item.LastModified?.toISOString() || new Date().toISOString(),
                isIngestable: typeInfo.isIngestable,
              });
            }
          }
        }
        continuationToken = res.NextContinuationToken;
      } while (continuationToken);
    } catch (err) {
      console.error("[Accounting File Service] Lỗi khi quét Cloudflare R2:", err);
    }
  }

  // 2. Quét từ thư mục cục bộ (nếu chạy local hoặc trên Mac mini/server)
  const localBase = process.env.ACCOUNTING_DOWNLOAD_DIR || path.join(os.homedir(), "AmazonAccounting", "downloads");
  if (fs.existsSync(localBase)) {
    try {
      const dates = fs.readdirSync(localBase).filter((d) => !d.startsWith(".") && fs.statSync(path.join(localBase, d)).isDirectory());
      for (const d of dates) {
        const dPath = path.join(localBase, d);
        const stores = fs.readdirSync(dPath).filter((s) => !s.startsWith(".") && fs.statSync(path.join(dPath, s)).isDirectory());
        for (const s of stores) {
          const sUpper = s.toUpperCase();
          const sPath = path.join(dPath, s);
          const fnames = fs.readdirSync(sPath).filter((f) => !f.startsWith(".") && f !== "manifest.json" && fs.statSync(path.join(sPath, f)).isFile());
          for (const fname of fnames) {
            const fPath = path.join(sPath, fname);
            const stat = fs.statSync(fPath);
            const fileId = `${d}_${sUpper}_${fname}`;
            const typeInfo = detectFileType(fname, d);

            const existing = fileMap.get(fileId);
            if (existing) {
              existing.localPath = fPath;
            } else {
              fileMap.set(fileId, {
                id: fileId,
                r2Key: `${r2?.prefix || "accounting-reports"}/${d}/${sUpper}/${fname}`,
                reportDate: d,
                storeName: sUpper,
                fileName: fname,
                fileTypeCode: typeInfo.code,
                fileTypeLabel: typeInfo.label,
                category: typeInfo.category,
                sizeBytes: stat.size,
                lastModified: stat.mtime.toISOString(),
                isIngestable: typeInfo.isIngestable,
                localPath: fPath,
              });
            }
          }
        }
      }
    } catch (localErr) {
      console.warn("[Accounting File Service] Quét file cục bộ gặp lỗi:", localErr);
    }
  }

  if (options?.canUseStore) {
    for (const [id, file] of fileMap) if (!options.canUseStore(file.storeName)) fileMap.delete(id);
  }

  let allFiles = Array.from(fileMap.values());

  const dailyFilesCount = allFiles.filter((f) => f.category === "daily").length;
  const monthlyFilesCount = allFiles.filter((f) => f.category === "monthly").length;
  const inventoryFilesCount = allFiles.filter((f) => f.category === "inventory").length;

  // Lọc category
  if (options?.category && options.category !== "ALL") {
    allFiles = allFiles.filter((f) => f.category === options.category);
  }

  // Lọc Store & Date
  if (options?.storeName && options.storeName !== "ALL") {
    allFiles = allFiles.filter((f) => f.storeName.toUpperCase() === options.storeName?.toUpperCase());
  }
  if (options?.reportDate && options.reportDate !== "ALL") {
    allFiles = allFiles.filter((f) => f.reportDate === options.reportDate);
  }

  // Sắp xếp: ngày mới nhất trước, sau đó theo store, sau đó theo mã file
  allFiles.sort((a, b) => {
    if (a.reportDate !== b.reportDate) return b.reportDate.localeCompare(a.reportDate);
    if (a.storeName !== b.storeName) return a.storeName.localeCompare(b.storeName);
    return a.fileTypeCode.localeCompare(b.fileTypeCode);
  });

  const availableStores = Array.from(new Set(Array.from(fileMap.values()).map((f) => f.storeName))).sort();
  const availableDates = Array.from(new Set(Array.from(fileMap.values()).map((f) => f.reportDate))).sort().reverse();

  const totalBytes = allFiles.reduce((acc, f) => acc + f.sizeBytes, 0);

  let latestModified = "";
  for (const f of allFiles) {
    if (f.lastModified && (!latestModified || f.lastModified > latestModified)) {
      latestModified = f.lastModified;
    }
  }

  return {
    files: allFiles,
    stats: {
      totalFiles: allFiles.length,
      totalBytes,
      storesCount: availableStores.length,
      datesCount: availableDates.length,
      latestDate: availableDates[0] || "",
      latestModified,
      dailyFilesCount,
      monthlyFilesCount,
      inventoryFilesCount,
    },
    availableStores,
    availableDates,
  };
}

/** Tên store trong r2Key (<prefix>/<ngày hoặc tháng>/<STORE>/<file>). Key sai cấu trúc → null. */
export function storeNameFromR2Key(r2Key: string): string | null {
  const prefix = `${(process.env.ACCOUNTING_R2_PREFIX || "accounting-reports").replace(/^\/+|\/+$/g, "")}/`;
  if (!r2Key.startsWith(prefix)) return null;
  const parts = r2Key.slice(prefix.length).split("/");
  if (parts.length < 3 || parts.some((p) => !p || p === "." || p === "..")) return null;
  return /^\d{4}-\d{2}(-\d{2})?$/.test(parts[0]) ? parts[1].toUpperCase() : null;
}

export async function getAccountingDownloadUrl(r2Key: string, fileName?: string): Promise<string | null> {
  const r2 = getR2Client();
  if (!r2) return null;

  const cleanName = (fileName || path.basename(r2Key)).replace(/[/\\?%*:|"<>]/g, "_");
  const command = new GetObjectCommand({
    Bucket: r2.bucket,
    Key: r2Key,
    ResponseContentDisposition: `attachment; filename="${cleanName}"`,
  });

  return await getSignedUrl(r2.client, command, { expiresIn: 3600 });
}

export async function getAccountingFileBuffer(r2Key: string): Promise<Buffer | null> {
  const r2 = getR2Client();
  if (r2) {
    try {
      const command = new GetObjectCommand({
        Bucket: r2.bucket,
        Key: r2Key,
      });
      const res = await r2.client.send(command);
      if (res.Body) {
        const byteArray = await res.Body.transformToByteArray();
        return Buffer.from(byteArray);
      }
    } catch (e) {
      console.error("[Accounting File Buffer] Lỗi lấy từ R2:", e);
    }
  }

  // Fallback đọc file local nếu có
  const localBase = process.env.ACCOUNTING_DOWNLOAD_DIR || path.join(os.homedir(), "AmazonAccounting", "downloads");
  const subPath = r2Key.replace(/^[^/]+\//, ""); // Bỏ prefix
  const localCandidate = path.join(localBase, subPath);
  if (fs.existsSync(localCandidate)) {
    return fs.readFileSync(localCandidate);
  }

  return null;
}

/**
 * Tải file thô kỳ tháng của 1 store từ R2 (<prefix>/<YYYY-MM>/<STORE>/...) về <destRoot>/<YYYY-MM>/<STORE>/,
 * đúng cấu trúc thư mục ~/AmazonAccounting/downloads mà scripts/ingest_monthly_from_raw.py đọc.
 * fileFilter cho phép chỉ lấy một số loại báo cáo của kỳ (VD chỉ 11_RemovalOrderDetail). Trả về tên các file đã tải.
 */
export async function downloadMonthlyRawFromR2(
  storeName: string,
  period: string,
  destRoot: string,
  fileFilter?: (fileName: string) => boolean,
): Promise<string[]> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Chưa cấu hình Cloudflare R2.");
  }
  const storeFolder = storeName.toUpperCase().trim();
  const folderPrefix = `${r2.prefix}/${period}/${storeFolder}/`;
  const destDir = path.join(destRoot, period, storeFolder);
  const downloaded: string[] = [];

  let continuationToken: string | undefined;
  do {
    const listed = await r2.client.send(
      new ListObjectsV2Command({ Bucket: r2.bucket, Prefix: folderPrefix, ContinuationToken: continuationToken }),
    );
    for (const object of listed.Contents || []) {
      const fileName = object.Key?.slice(folderPrefix.length) || "";
      if (!fileName || fileName.includes("/") || (fileFilter && !fileFilter(fileName))) continue;
      const res = await r2.client.send(new GetObjectCommand({ Bucket: r2.bucket, Key: object.Key }));
      if (!res.Body) continue;
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, fileName), Buffer.from(await res.Body.transformToByteArray()));
      downloaded.push(fileName);
    }
    continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
  } while (continuationToken);

  return downloaded;
}

export async function ingestAccountingFile(r2Key: string, storeName: string): Promise<{
  success: boolean;
  message: string;
  type: string;
  count?: number;
  createdCount?: number;
  updatedCount?: number;
}> {
  const buffer = await getAccountingFileBuffer(r2Key);
  if (!buffer) {
    throw new Error("Không thể tải nội dung file từ hệ thống lưu trữ.");
  }

  const stores = await listStores();
  const canonicalName = canonicalStoreName(storeName);
  const targetStore = stores.find((s) => s.name.toUpperCase() === canonicalName);
  if (!targetStore) {
    throw new Error(`Không tìm thấy Store '${storeName}' trong hệ thống kế toán.`);
  }

  const fileName = path.basename(r2Key);
  const typeInfo = detectFileType(fileName);

  if (typeInfo.code === "07_SHIPMENTS") {
    const text = buffer.toString("utf-8");
    const result = await importCheckShipmentsFromCsv(targetStore.id, text);
    return {
      success: true,
      type: "07_SHIPMENTS",
      message: `Đã nạp đối soát lô hàng (${result.count} dòng: ${result.createdCount} tạo mới, ${result.updatedCount} cập nhật).`,
      count: result.count,
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
    };
  }

  if (typeInfo.code === "02_ALL_ORDERS") {
    const orders = await parseOrdersBuffer(buffer, fileName, targetStore.id);
    const coverage = coverageFromAccountingFileName(fileName, "orders");
    assertRowsInsideCoverage(orders, coverage);
    const result = await batchUpsertOrders(targetStore.id, orders, { snapshot: "dates", coverage });
    void triggerDailyReportCheckAfterImport().catch(() => {});
    return {
      success: true,
      type: "02_ALL_ORDERS",
      message: `Đã nạp thành công ${result.count} đơn hàng vào hệ thống!`,
      count: result.count,
      createdCount: result.count,
      updatedCount: 0,
    };
  }

  if (typeInfo.code === "05_CAMPAIGNS" || typeInfo.code === "01_PORTFOLIOS") {
    const adsRows = await parseAdsBuffer(buffer, fileName, targetStore.id);
    const coverage = coverageFromAccountingFileName(fileName, "ads");
    assertRowsInsideCoverage(adsRows, coverage);
    const result = await batchUpsertAds(targetStore.id, adsRows, { snapshot: "dates", coverage });
    void triggerDailyReportCheckAfterImport().catch(() => {});
    return {
      success: true,
      type: typeInfo.code,
      message: `Đã nạp thành công ${result.count} dòng chi phí Ads vào hệ thống!`,
      count: result.count,
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
    };
  }

  if (typeInfo.code === "03_RETURNS") {
    const returnRows = await parseReturnBuffer(buffer, fileName, targetStore.id);
    const coverage = coverageFromAccountingFileName(fileName, "returns");
    assertRowsInsideCoverage(returnRows, coverage);
    const result = await batchUpsertReturns(targetStore.id, returnRows, { snapshot: "dates", coverage });
    return {
      success: true,
      type: "03_RETURNS",
      message: `Đã nạp thành công ${result.count} dòng dữ liệu trả hàng (Return) vào hệ thống!`,
      count: result.count,
      createdCount: result.createdCount,
      updatedCount: 0,
    };
  }

  if (typeInfo.code === "04_SERVICE_FEES") {
    const feeRows = await parseServiceFeeBuffer(buffer, fileName, targetStore.id);
    const result = await batchUpsertServiceFees(targetStore.id, feeRows);
    return {
      success: true,
      type: "04_SERVICE_FEES",
      message: `Đã nạp thành công ${result.count} dòng dữ liệu phí dịch vụ (Service Fee) vào hệ thống!`,
      count: result.count,
      createdCount: result.createdCount,
      updatedCount: 0,
    };
  }

  if (typeInfo.code === "09_INVENTORY_LEDGER") {
    const text = buffer.toString("utf-8");
    const rows = parseInventoryLedgerContent(text);
    const matchDate = fileName.match(/(\d{4}-\d{2}-\d{2})/);
    const snapshotDate = matchDate ? matchDate[1] : (rows[0]?.date || new Date().toISOString().slice(0, 10));
    const result = await ingestInventoryLedgerRows(targetStore.id, rows, snapshotDate, fileName);
    return {
      success: true,
      type: "09_INVENTORY_LEDGER",
      message: `Đã nạp tồn kho Inventory Ledger: ${result.insertedCount} dòng, cập nhật ${result.updatedSkuMasterCount} SKU trong Bảng Mã, tổng tồn kho ${result.totalTonKho.toLocaleString("en-US")} units!`,
      count: result.insertedCount,
      createdCount: result.insertedCount,
      updatedCount: result.updatedSkuMasterCount,
    };
  }

  throw new Error(`Loại file '${typeInfo.label}' chưa hỗ trợ tự động nạp dữ liệu.`);
}

/**
 * Tự động tìm file mới nhất của từng Store (theo ngày báo cáo và thời gian tạo)
 * và nạp dữ liệu vào database cho mọi Store mà canUseStore cho phép (mặc định: tất cả).
 */
export async function syncLatestFilesForAllStores(
  fileTypeCode: "07_SHIPMENTS" | "02_ALL_ORDERS" | "05_CAMPAIGNS" | "01_PORTFOLIOS" | "03_RETURNS" | "04_SERVICE_FEES" | "09_INVENTORY_LEDGER",
  canUseStore: (storeName: string) => boolean = () => true,
): Promise<{
  success: boolean;
  fileTypeCode: string;
  totalStores: number;
  totalIngested: number;
  results: Array<{
    storeName: string;
    fileName: string;
    reportDate: string;
    count: number;
    createdCount?: number;
    updatedCount?: number;
    error?: string;
  }>;
}> {
  const { files } = await listManagedAccountingFiles();
  const matchingFiles = files.filter((f) => f.fileTypeCode === fileTypeCode && canUseStore(f.storeName));

  const getFileEffectiveDate = (f: { fileName: string; reportDate: string }) => {
    const m = f.fileName.match(/(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : f.reportDate;
  };

  const storeLatestMap = new Map<string, typeof matchingFiles[0]>();
  for (const f of matchingFiles) {
    const existing = storeLatestMap.get(f.storeName);
    if (!existing) {
      storeLatestMap.set(f.storeName, f);
      continue;
    }
    const dateNew = getFileEffectiveDate(f);
    const dateExisting = getFileEffectiveDate(existing);
    if (dateNew > dateExisting) {
      storeLatestMap.set(f.storeName, f);
    } else if (dateNew === dateExisting && f.lastModified > existing.lastModified) {
      storeLatestMap.set(f.storeName, f);
    }
  }

  const results: Array<{
    storeName: string;
    fileName: string;
    reportDate: string;
    count: number;
    createdCount?: number;
    updatedCount?: number;
    error?: string;
  }> = [];

  let totalIngested = 0;

  for (const [storeName, file] of storeLatestMap.entries()) {
    try {
      const res = await ingestAccountingFile(file.r2Key, storeName);
      const count = res.count || 0;
      totalIngested += count;
      results.push({
        storeName,
        fileName: file.fileName,
        reportDate: file.reportDate,
        count,
        createdCount: res.createdCount,
        updatedCount: res.updatedCount,
      });
    } catch (err: any) {
      console.warn(`[syncLatestFilesForAllStores] Lỗi nạp store ${storeName} (${file.fileName}):`, err?.message);
      results.push({
        storeName,
        fileName: file.fileName,
        reportDate: file.reportDate,
        count: 0,
        error: err?.message,
      });
    }
  }

  return {
    success: true,
    fileTypeCode,
    totalStores: results.length,
    totalIngested,
    results,
  };
}
