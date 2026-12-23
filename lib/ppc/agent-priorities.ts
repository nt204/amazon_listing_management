import "server-only";

import { listNegativeCandidates, listSaleKwCandidates } from "@/lib/accounting/lark-agent-tools";
import { loadGroupedRecommendations } from "@/lib/accounting/lark-ppc-bid-tools";
import type { PpcRecommendation } from "@/lib/ppc/types";
import type { PpcStoreAccessStore } from "@/lib/ppc/store-user-access";

const money = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;
const sum = (rows: PpcRecommendation[], field: "spend" | "sales") => money(rows.reduce((total, row) => total + Number(row[field] || 0), 0));

/**
 * Việc PPC nên làm của một store, xếp theo số tiền liên quan. Gộp đúng các nguồn đang có trên web (đề xuất bid 30 ngày,
 * Sale KW 30 ngày, search term nên phủ định), không đặt thêm luật mới. Không lưu số thứ tự: muốn duyệt phải mở từng danh sách.
 */
export async function getPpcPriorities(store: PpcStoreAccessStore, top = 3) {
  const [grouped, saleKw, negative] = await Promise.all([
    loadGroupedRecommendations(store),
    listSaleKwCandidates({ storeQuery: store.name, limit: 30 }),
    listNegativeCandidates({ storeQuery: store.name, limit: 30 }),
  ]);
  const byType = (type: PpcRecommendation["recType"], field: "spend" | "sales") =>
    grouped.allRecommendations.filter((rec) => rec.recType === type).sort((a, b) => Number(b[field] || 0) - Number(a[field] || 0));
  const example = (rec: PpcRecommendation) => ({
    sku: rec.sku || "N/A",
    keyword: rec.keyword,
    spend: money(rec.spend),
    sales: money(rec.sales),
    orders: Number(rec.orders || 0),
    bid: money(rec.currentBid),
    ...(rec.recType === "PAUSE_TARGET" ? {} : { bid_de_xuat: money(rec.recommendedBid) }),
  });
  const pause = byType("PAUSE_TARGET", "spend");
  const decrease = byType("BID_DECREASE", "spend");
  const increase = byType("BID_INCREASE", "sales");
  const saleItems = "items" in saleKw && saleKw.items ? saleKw.items : [];
  const negativeItems = "candidates" in negative && negative.candidates ? [...negative.candidates].sort((a, b) => b.spend - a.spend) : [];

  const jobs = [
    { viec: "Tạm dừng target", so_luong: pause.length, tien: sum(pause, "spend"), loai_tien: "ads đã chi 30 ngày", vi_du: pause.slice(0, top).map(example), xem_danh_sach: `đề xuất tạm dừng target ${store.name}` },
    { viec: "Giảm bid", so_luong: decrease.length, tien: sum(decrease, "spend"), loai_tien: "ads đã chi 30 ngày", vi_du: decrease.slice(0, top).map(example), xem_danh_sach: `đề xuất giảm bid ${store.name}` },
    { viec: "Tăng bid", so_luong: increase.length, tien: sum(increase, "sales"), loai_tien: "doanh số ads 30 ngày", vi_du: increase.slice(0, top).map(example), xem_danh_sach: `đề xuất tăng bid ${store.name}` },
  ].filter((job) => job.so_luong > 0).sort((a, b) => b.tien - a.tien);

  return {
    store: store.name,
    viec_xep_theo_tien: jobs,
    len_camp_sale_kw: saleItems.length
      ? { so_luong: "totalAvailableInStore" in saleKw ? saleKw.totalAvailableInStore : saleItems.length, ky: "30 ngày", vi_du: saleItems.slice(0, top), xem_danh_sach: `keyword nào lên được camp Sale KW cho ${store.name}` }
      : null,
    nen_phu_dinh: negativeItems.length
      ? { ky: "toàn bộ dữ liệu search term đang lưu, dài hơn 30 ngày nên không so tiền với các việc trên", vi_du: negativeItems.slice(0, top), xem_danh_sach: `${store.name} có keyword nào nên phủ định` }
      : null,
    instructions:
      "Nêu việc theo đúng thứ tự viec_xep_theo_tien, mỗi việc: số lượng, số tiền kèm loai_tien, 1-3 ví dụ. Rồi tới Sale KW và phủ định. " +
      "KHÔNG đánh số các ví dụ (không duyệt được từ đây). Kết thúc bằng câu nhắn xem_danh_sach của việc đầu tiên. Không gọi số tiền này là tiền tiết kiệm được hay lãi thêm.",
  };
}
