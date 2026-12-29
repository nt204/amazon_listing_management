// Các loại tin Telegram server gửi, và ai nhận (thuần, dùng cả ở trình duyệt). Chỉnh ở Cài đặt → Bot Telegram.

export type TelegramNoticeId = "auto_decrease" | "h10_cookie" | "ppc_ingest" | "usage_report";

export interface TelegramNotice {
  id: TelegramNoticeId;
  label: string;
  desc: string;
  /** Có nút bấm → chỉ bot action (có webhook) gửi được, không gửi vào nhóm. */
  hasButtons: boolean;
}

export const TELEGRAM_NOTICES: TelegramNotice[] = [
  { id: "auto_decrease", label: "Auto giảm Bid", desc: "Store mình phụ trách, 9h sáng", hasButtons: true },
  { id: "h10_cookie", label: "Lỗi cookie H10", desc: "Kèm nút Thử lại", hasButtons: true },
  { id: "ppc_ingest", label: "Server nạp PPC", desc: "Xong hoặc lỗi", hasButtons: false },
  { id: "usage_report", label: "Báo cáo lượt dùng", desc: "22h hằng ngày", hasButtons: false },
];

export const GROUP_NOTICES = TELEGRAM_NOTICES.filter((notice) => !notice.hasButtons);

export type NoticeChoices = Partial<Record<TelegramNoticeId, boolean>>;

/** Chưa chỉnh gì: Auto giảm Bid gửi mọi người đã kết nối, lỗi cookie H10 chỉ gửi admin này. */
const H10_COOKIE_DEFAULT_EMAIL = "ndtrince@gmail.com";

export function personReceives(choices: NoticeChoices | undefined, notice: TelegramNoticeId, email: string): boolean {
  const chosen = choices?.[notice];
  if (chosen !== undefined) return chosen;
  if (notice === "auto_decrease") return true;
  return notice === "h10_cookie" && email.trim().toLowerCase() === H10_COOKIE_DEFAULT_EMAIL;
}

/** Nhóm của PPC telegram bot: mặc định nhận đủ. */
export function groupReceives(choices: NoticeChoices | undefined, notice: TelegramNoticeId): boolean {
  return GROUP_NOTICES.some((item) => item.id === notice) && choices?.[notice] !== false;
}
