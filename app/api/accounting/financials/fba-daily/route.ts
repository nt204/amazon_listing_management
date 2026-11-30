import { authorize, routeErrorResponse } from "@/lib/api-guard";
import { channelParam, requireStoreAccess } from "@/lib/accounting/access";
import { fillDailyGaps, listFbaDaily, listDailyLastYear } from "@/lib/accounting/fba-daily-db";
import { listFbmDaily } from "@/lib/accounting/fbm-financials-db";
import { getMonthlyServiceFees } from "@/lib/accounting/service-fees-db";
import { getStoreById } from "@/lib/accounting/accounting-db";

/** Kỳ phân bổ phí dịch vụ như file kế toán: 1/7 → 31/12 (184 ngày), cùng mẫu số với FBA (fba-daily-db) */
const FBM_SERVICE_DAYS = 184;

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const { searchParams } = new URL(request.url);
    const storeId = searchParams.get("store_id");
    if (!storeId) {
      return Response.json({ error: "store_id is required" }, { status: 400 });
    }
    await requireStoreAccess(actor, storeId, channelParam(searchParams.get("channel")));

    const startDate = searchParams.get("start_date") || undefined;
    const endDate = searchParams.get("end_date") || undefined;
    const search = searchParams.get("search") || undefined;
    const sortField = searchParams.get("sort_field") || "date";
    const sortDirection = (searchParams.get("sort_dir") as "asc" | "desc") || "asc";
    const page = parseInt(searchParams.get("page") || "1", 10);
    const limit = parseInt(searchParams.get("limit") || "100", 10);

    // channel=fbm: tab FBM theo ngày (sheet "FBM" của file kế toán FBM)
    const isFbm = searchParams.get("channel") === "fbm";
    const list = isFbm ? listFbmDaily : listFbaDaily;
    const result = await list(storeId, {
      startDate,
      endDate,
      search,
      sortField,
      sortDirection,
      page,
      limit,
    });

    // FBA: Service Fees từng tháng có trong bảng → dòng "Service Fees" + khối Chi phí khác Amazon (FBM không có)
    const months = [...new Set(result.items.map((i) => i.date.slice(0, 7)))];
    const serviceFees = isFbm ? [] : await getMonthlyServiceFees(storeId, months);

    // FBM: Net Profit = Profit − phí dịch vụ FBM của store ÷ 184 ngày (sheet: K − 35000/(31/12 − 1/7 + 1));
    // store chưa khai phí thì để trống như sheet
    let { items, stats } = result;
    if (isFbm) {
      const store = await getStoreById(storeId);
      const cost = store?.fbm_service_cost;
      if (cost != null) {
        const daily = cost / FBM_SERVICE_DAYS;
        items = items.map((i) => ({ ...i, net_profit: i.profit - daily }));
        stats = { ...stats, totalNetProfit: items.reduce((sum, i) => sum + i.net_profit, 0) };
      }
    }

    // Xếp theo ngày, không tìm kiếm: hiện đủ mọi ngày của khoảng đã chọn (cả ngày chưa có số / tương lai) để xem
    // được năm trước cho hết tháng / hết năm. Các ngày bù có no_data, không góp vào tổng năm nay.
    if (sortField === "date" && !search) items = fillDailyGaps(items, startDate, endDate, sortDirection);

    // So sánh cùng ngày, cùng kênh. FBA dùng thêm phí năm trước cho dòng tổng tháng.
    const dates = items.map((i) => i.date).sort();
    const lyStart = startDate || dates[0];
    const lyEnd = endDate || dates[dates.length - 1];
    if (!lyStart || !lyEnd) return Response.json({ ...result, items, stats, serviceFees, lastYearServiceFees: [] });
    // Phí năm trước của mọi tháng đang hiện (kể cả tháng năm nay chưa có số)
    const lyMonths = [...new Set(items.map((i) => i.date.slice(0, 7)))].map((m) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`);
    const [lastYear, lyFees] = await Promise.all([
      listDailyLastYear(storeId, lyStart, lyEnd, list),
      isFbm ? [] : getMonthlyServiceFees(storeId, lyMonths),
    ]);
    const itemsWithComparison = items.map((i) => ({ ...i, ly: lastYear.get(i.date) ?? null }));
    const lastYearServiceFees = lyFees.map((f) => ({ ...f, month: `${Number(f.month.slice(0, 4)) + 1}${f.month.slice(4)}` }));
    return Response.json({ ...result, items: itemsWithComparison, stats, serviceFees, lastYearServiceFees });
  } catch (error) {
    return routeErrorResponse(error, "Failed to load FBA Daily data.", 500);
  }
}
