/** Các mục của trang Cài đặt (/admin?tab=…). Sidebar "Cài đặt" dẫn tới đây. */
export const ADMIN_TABS = [
  { id: "quyen", label: "Phân quyền", desc: "Tài khoản, quyền chức năng, quyền store PPC, tài liệu hướng dẫn" },
  { id: "h10", label: "Crawl H10", desc: "" },
  { id: "he-thong", label: "Hệ thống", desc: "Sức khỏe server, lưu trữ ảnh, CheapKey AI" },
  { id: "telegram", label: "Bot Telegram", desc: "Bật tắt bot, chọn ai nhận tin nào" },
  { id: "agent", label: "AI Agent", desc: "Bật tắt agent, đặt hạn mức, xem lại câu trả lời" },
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number]["id"];

export function parseAdminTab(value: string | string[] | undefined): AdminTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return ADMIN_TABS.find((item) => item.id === raw)?.id ?? "quyen";
}
