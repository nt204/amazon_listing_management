// Mục FBM của store: giá, mẫu và lời khách chỉ lấy từ hàng FBM có personalized hoặc custom. Tính thuần: không DB, không AI.
// Mục FBA và store không tách vẫn xem cả kho mẫu (người dùng chốt 31/12/2026: phần lớn hàng trên Amazon là FBA).
// Chỉ đổi mẫu để tham khảo. Phần chấm điểm (đông hay ít, có người mua không) vẫn đếm mọi mẫu, vì khách thấy tất cả trên cùng một trang.
import type { AppIdea } from "./app-report";
import { marketStat, samePriceClass, type MarketAsin, type MarketStat } from "./core";

export const isFbmStore = (name: string): boolean => /-FBM$/i.test(name.trim());
const CUSTOM = /\b(?:personali[sz]\w*|custom(?:i[sz]\w*)?)\b/i;
/** Tiêu đề hoặc nhãn phân loại nói là hàng cá nhân hoá. */
export const isCustom = (title: string | null, labelled: boolean): boolean => labelled || CUSTOM.test(title ?? "");

/** Mẫu để hiện trên thẻ: đúng ngách, đúng tầm giá store, trong kho mẫu được phép xem. */
export const sampleStat = (found: MarketAsin[], ownPrice: number | null): MarketStat => marketStat(samePriceClass(found, ownPrice), 300);

/** Lời khách của hàng khác kênh, hoặc của mẫu chưa rõ kênh. */
export const strayQuotes = (edge: AppIdea["edge"], keep: Set<string>): string[] => (edge?.quotes ?? []).filter((q) => !keep.has(q.asin)).map((q) => q.asin);

/** Câu số bán của thị trường đếm mọi kênh, còn danh sách mẫu bên dưới chỉ có FBM: nói rõ để hai số không chọi nhau. */
export const ALL_CHANNELS = " (tính cả FBA lẫn FBM)";
