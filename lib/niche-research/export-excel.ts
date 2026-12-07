// Xuất kết quả nghiên cứu ngách ra Excel: sheet "ASIN" theo đúng cột sheet Lark của team (có ảnh nhúng),
// sheet "Ngách" tổng hợp theo ngách, sheet "Keyword" toàn bộ keyword rank.
import ExcelJS from "exceljs";
import { runWithConcurrency } from "../run-with-concurrency";
import { businessModelLabel, isPodRow, summarizeNiches } from "./aggregate";
import {
  normalizeFulfillment,
  parseBoughtPastMonth,
  pickAdKeywords,
  pickTopKeywords,
  searchVolumeTrend,
  sellerStoreUrl,
  type NicheResearchRow,
} from "./types";

export { businessModelLabel };

const IMAGE_ROW_HEIGHT = 60;
const IMAGE_PX = 75;

/** Ảnh nhỏ cho Excel: đổi hậu tố cỡ ảnh của Amazon (._AC_UL320_.jpg → ._AC_US160_.jpg). */
function thumbnailUrl(url: string) {
  return url.replace(/\._[A-Z0-9_,]+_\.(jpg|jpeg|png)$/i, "._AC_US160_.$1");
}

async function downloadImages(urls: string[]): Promise<Map<string, Buffer>> {
  const images = new Map<string, Buffer>();
  await runWithConcurrency(Array.from(new Set(urls.filter(Boolean))), 8, async (url) => {
    try {
      const response = await fetch(thumbnailUrl(url), { signal: AbortSignal.timeout(15_000) });
      if (response.ok) images.set(url, Buffer.from(await response.arrayBuffer()));
    } catch {
      // ảnh lỗi thì để trống ô, còn link ảnh ở cột bên cạnh
    }
  });
  return images;
}

export interface NicheExcelOptions {
  seedKeyword: string;
  crawledAt: Date;
  embedImages?: boolean;
  /** Note theo ASIN (cột "Note" trên web). */
  notes?: Record<string, string>;
}

export async function exportNicheResearchExcel(
  rows: NicheResearchRow[],
  options: NicheExcelOptions & { outputPath: string },
) {
  const workbook = await buildNicheResearchWorkbook(rows, options);
  await workbook.xlsx.writeFile(options.outputPath);
}

export async function buildNicheResearchWorkbook(rows: NicheResearchRow[], options: NicheExcelOptions) {
  const workbook = new ExcelJS.Workbook();
  const dateText = options.crawledAt.toISOString().slice(0, 10);

  // ---- Sheet ASIN ----
  const sheet = workbook.addWorksheet("ASIN", { views: [{ state: "frozen", ySplit: 1, xSplit: 3 }] });
  sheet.columns = [
    { header: "Ngày làm dữ liệu", key: "date", width: 12 },
    { header: "STT", key: "stt", width: 6 },
    { header: "ASIN", key: "asin", width: 13 },
    { header: "Link ASIN", key: "link", width: 14 },
    { header: "Mô hình", key: "model", width: 13 },
    { header: "Phôi", key: "material", width: 10 },
    { header: "Dạng", key: "form", width: 10 },
    { header: "Design", key: "design", width: 9 },
    { header: "Ảnh", key: "image", width: 12 },
    { header: "Sales hiện tại (tháng)", key: "sales", width: 11 },
    { header: "Sales H10 (tháng)", key: "salesH10", width: 11 },
    { header: "Amazon: bought past month", key: "bought", width: 11 },
    { header: "Doanh thu tháng ($)", key: "revenue", width: 11 },
    { header: "Ngách", key: "niche", width: 18 },
    { header: "Nhóm ngách", key: "nicheGroup", width: 14 },
    { header: "Top Ranking Kw", key: "topKw", width: 40 },
    { header: "Keyword chạy QC (SP rank)", key: "adKw", width: 40 },
    { header: "Link store", key: "store", width: 14 },
    { header: "Đối thủ cùng ngách khác", key: "competitors", width: 34 },
    { header: "Note", key: "note", width: 30 },
    { header: "Seller", key: "seller", width: 18 },
    { header: "Nước seller", key: "sellerCountry", width: 10 },
    { header: "FBA/FBM", key: "fulfillment", width: 8 },
    { header: "Giá ($)", key: "price", width: 8 },
    { header: "BSR", key: "bsr", width: 9 },
    { header: "Rating", key: "rating", width: 7 },
    { header: "Reviews", key: "reviews", width: 8 },
    { header: "Số ngày lên kệ", key: "age", width: 8 },
    { header: "Biến thể", key: "variations", width: 8 },
    { header: "Brand", key: "brand", width: 16 },
    { header: "Personalized", key: "personalized", width: 8 },
    { header: "Sponsored", key: "sponsored", width: 8 },
    { header: "Thấy ở (sort trang#vị trí)", key: "seenAt", width: 26 },
    { header: "Title", key: "title", width: 60 },
    { header: "Link ảnh", key: "imageUrl", width: 14 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).alignment = { wrapText: true, vertical: "middle" };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } };

  const sorted = [...rows].sort((a, b) => (b.metrics?.monthlySales ?? -1) - (a.metrics?.monthlySales ?? -1));
  // Đối thủ cùng ngách khác: 3 ASIN khác cùng ngách, sales cao nhất (sorted đã xếp theo sales)
  const competitorsOf = (row: NicheResearchRow) =>
    sorted
      .filter((other) => other.hit.asin !== row.hit.asin && other.classification?.niche && other.classification.niche === row.classification?.niche)
      .slice(0, 3)
      .map((other) => `${other.hit.asin} (${other.metrics?.monthlySales ?? "?"}/th)`)
      .join(", ");
  const imageColumn = sheet.getColumn("image").number - 1;
  const images = options.embedImages === false ? new Map<string, Buffer>() : await downloadImages(
    sorted.map((r) => r.hit.image || r.metrics?.image || ""),
  );

  sorted.forEach((row, index) => {
    const m = row.metrics;
    const c = row.classification;
    const productUrl = `https://www.amazon.com/dp/${row.hit.asin}`;
    const store = sellerStoreUrl(m?.sellerId ?? "");
    const imageUrl = row.hit.image || m?.image || "";
    const topKw = pickTopKeywords(row.keywords)
      .map((k) => `${k.keyword} (#${k.organicRank}${k.searchVolume ? `, ${k.searchVolume} sv` : ""})`)
      .join("; ");
    const adKw = pickAdKeywords(row.keywords)
      .map((k) => `${k.keyword} (QC #${k.adRank}${k.adRankPage ? ` trang ${k.adRankPage}` : ""}${k.searchVolume ? `, ${k.searchVolume} sv` : ""})`)
      .join("; ");

    const excelRow = sheet.addRow({
      date: dateText,
      stt: index + 1,
      asin: row.hit.asin,
      link: { text: "Mở", hyperlink: productUrl },
      model: businessModelLabel(row),
      material: c?.material ?? "",
      form: c?.form ?? "",
      design: c?.designType ?? "",
      sales: m?.monthlySales ?? null,
      salesH10: row.h10?.monthlySales ?? null,
      bought: parseBoughtPastMonth(row.hit.boughtText),
      revenue: m?.monthlyRevenue != null ? Math.round(m.monthlyRevenue) : null,
      niche: c?.niche ?? "",
      nicheGroup: c?.nicheGroup ?? "",
      topKw,
      adKw,
      store: store ? { text: "Store", hyperlink: store } : "",
      seller: m?.sellerName ?? "",
      sellerCountry: m?.sellerCountry ?? "",
      fulfillment: normalizeFulfillment(m?.fulfillment ?? "") || (m?.fulfillment ?? ""),
      price: m?.price ?? null,
      bsr: m?.bsr ?? null,
      rating: m?.rating ?? null,
      reviews: m?.reviews ?? null,
      age: m?.availableDays ?? null,
      variations: m?.variations ?? null,
      brand: m?.brand ?? "",
      personalized: c ? (c.personalized ? "x" : "") : "",
      sponsored: row.hit.sponsored ? "x" : "",
      seenAt: row.seenAt.join(", "),
      title: m?.title || row.hit.title,
      competitors: competitorsOf(row),
      note: options.notes?.[row.hit.asin] ?? "",
      imageUrl: imageUrl ? { text: "Ảnh", hyperlink: imageUrl } : "",
    });
    excelRow.alignment = { vertical: "middle" };

    const buffer = images.get(imageUrl);
    if (buffer) {
      excelRow.height = IMAGE_ROW_HEIGHT;
      const imageId = workbook.addImage({
        // exceljs khai báo kiểu Buffer cũ, ép kiểu để khớp Buffer<ArrayBuffer> của Node mới
        buffer: buffer as unknown as ExcelJS.Buffer,
        extension: /\.png/i.test(imageUrl) ? "png" : "jpeg",
      });
      sheet.addImage(imageId, {
        tl: { col: imageColumn + 0.05, row: excelRow.number - 1 + 0.05 },
        ext: { width: IMAGE_PX, height: IMAGE_PX },
      });
    }
  });

  // ---- Sheet Ngách (tất cả) + Ngách POD (chỉ sản phẩm POD) ----
  addNicheSheet(workbook, "Ngách", rows);
  addNicheSheet(workbook, "Ngách POD", rows.filter(isPodRow));

  // ---- Sheet Keyword ----
  const kwSheet = workbook.addWorksheet("Keyword", { views: [{ state: "frozen", ySplit: 1 }] });
  kwSheet.columns = [
    { header: "ASIN", key: "asin", width: 13 },
    { header: "Ngách", key: "niche", width: 18 },
    { header: "Keyword", key: "keyword", width: 40 },
    { header: "Rank tự nhiên", key: "rank", width: 10 },
    { header: "Ngày ghi nhận rank", key: "rankAt", width: 12 },
    { header: "Rank QC (SP)", key: "adRank", width: 10 },
    { header: "Trang QC", key: "adPage", width: 8 },
    { header: "Ngày ghi nhận QC", key: "adAt", width: 12 },
    { header: "Search volume", key: "sv", width: 10 },
    { header: "CPC ($)", key: "cpc", width: 8 },
    { header: "Bid thấp ($)", key: "bidMin", width: 8 },
    { header: "Bid cao ($)", key: "bidMax", width: 8 },
    { header: "Keyword Sales", key: "purchases", width: 10 },
    { header: "Cerebro IQ", key: "iq", width: 8 },
    { header: "Nguồn", key: "source", width: 12 },
    { header: "Xu hướng SV (%)", key: "trend", width: 9 },
    { header: "Sponsored ASINs", key: "sponsoredAsins", width: 10 },
    { header: "CPR (SPR)", key: "spr", width: 8 },
    { header: "Title Density", key: "titleDensity", width: 8 },
    { header: "Sản phẩm cạnh tranh", key: "products", width: 11 },
  ];
  kwSheet.getRow(1).font = { bold: true };
  for (const row of sorted) {
    for (const k of row.keywords) {
      kwSheet.addRow({
        asin: row.hit.asin,
        niche: row.classification?.niche ?? "",
        keyword: k.keyword,
        rank: k.organicRank,
        rankAt: k.organicRankAt ? k.organicRankAt.slice(0, 10) : "",
        adRank: k.adRank ?? null,
        adPage: k.adRankPage ?? null,
        adAt: k.adRankAt ? k.adRankAt.slice(0, 10) : "",
        sv: k.searchVolume,
        cpc: k.cpc,
        bidMin: k.bidMin ?? null,
        bidMax: k.bidMax ?? null,
        purchases: k.purchases ?? null,
        iq: k.iqScore != null ? Math.round(k.iqScore) : null,
        source: k.source === "helium10" ? "Helium 10" : "SellerSprite",
        trend: searchVolumeTrend(k),
        sponsoredAsins: k.sponsoredAsins ?? null,
        spr: k.spr ?? null,
        titleDensity: k.titleDensity ?? null,
        products: k.competingProducts ?? null,
      });
    }
  }
  kwSheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: kwSheet.columns.length } };

  // Ghi chú cách đọc số liệu
  const info = workbook.addWorksheet("Đọc tôi");
  info.getColumn(1).width = 110;
  [
    `Từ khoá gốc: ${options.seedKeyword} — crawl ngày ${dateText} (giao tới New York 10001).`,
    "Sales hiện tại = ước tính SellerSprite cho 30 ngày gần nhất. ASIN có nhiều biến thể: số có thể là của cả nhóm (parent).",
    "Amazon: bought past month = con số Amazon tự hiển thị trên trang search (làm tròn: 50+, 100+, 1K+…).",
    "Ngách, Phôi, Dạng do AI đọc tiêu đề — cần người duyệt lại trước khi ra quyết định.",
    "Top Ranking Kw = keyword ASIN đang rank tự nhiên ≤ 20, ưu tiên search volume lớn (chỉ có với ASIN được tra keyword).",
    "Keyword chạy QC = keyword SellerSprite thấy ASIN xuất hiện ở vị trí quảng cáo Sponsored (SP rank). Rank QC đổi theo giờ — xem ngày ghi nhận ở sheet Keyword.",
    "Số ngày lên kệ ≤ 120 + sales cao = listing mới nổi trong mùa này.",
  ].forEach((line) => info.addRow([line]));

  return workbook;
}

function addNicheSheet(workbook: ExcelJS.Workbook, name: string, rows: NicheResearchRow[]) {
  const nicheSheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  nicheSheet.columns = [
    { header: "Ngách", key: "niche", width: 22 },
    { header: "Nhóm", key: "group", width: 16 },
    { header: "Số ASIN", key: "count", width: 8 },
    { header: "Tổng sales/tháng", key: "sales", width: 12 },
    { header: "Sales TB/ASIN", key: "avgSales", width: 10 },
    { header: "ASIN có sales ≥ 100", key: "winners", width: 10 },
    { header: "ASIN mới (≤ 120 ngày) có sales ≥ 50", key: "newWinners", width: 12 },
    { header: "Giá TB ($)", key: "avgPrice", width: 9 },
    { header: "% FBA", key: "fbaPct", width: 7 },
    { header: "Số POD-FBA", key: "podFba", width: 8 },
    { header: "Số POD-FBM", key: "podFbm", width: 8 },
    { header: "Sales POD/tháng", key: "podSales", width: 10 },
    { header: "Phôi", key: "materials", width: 30 },
    { header: "Dạng", key: "forms", width: 26 },
    { header: "ASIN bán tốt nhất", key: "top", width: 14 },
    { header: "Sales ASIN tốt nhất", key: "topSales", width: 10 },
  ];
  nicheSheet.getRow(1).font = { bold: true };
  nicheSheet.getRow(1).alignment = { wrapText: true, vertical: "middle" };

  for (const summary of summarizeNiches(rows)) {
    nicheSheet.addRow({
      ...summary,
      top: { text: summary.topAsin, hyperlink: `https://www.amazon.com/dp/${summary.topAsin}` },
    });
  }
  nicheSheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: nicheSheet.columns.length } };
}
