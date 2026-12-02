// "Nghiên cứu ngách" đang Beta: chỉ những email trong danh sách này thấy menu, mở được trang và gọi được API.
// Muốn mở cho thêm người: thêm email vào đây (chữ thường) rồi deploy.
export const NICHE_RESEARCH_BETA_EMAILS = ["ndtrince@gmail.com"];

export function canUseNicheResearch(actor: { email?: string | null } | null | undefined): boolean {
  const email = actor?.email?.trim().toLowerCase();
  return Boolean(email) && NICHE_RESEARCH_BETA_EMAILS.includes(email!);
}
