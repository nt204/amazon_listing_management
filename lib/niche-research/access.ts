// Quyền vào "Nghiên cứu ngách" (vẫn gắn nhãn Beta trên menu).
// Từ 02/12/2026 mở cho mọi người có quyền Đào Keyword (feature "sellersprite") — quyền đó kiểm ở menu, trang và
// API như các tính năng khác. Muốn khoá lại chỉ cho vài người: điền email vào NICHE_RESEARCH_BETA_EMAILS.
export const NICHE_RESEARCH_BETA_EMAILS: string[] = [];

export function canUseNicheResearch(actor: { email?: string | null } | null | undefined): boolean {
  if (NICHE_RESEARCH_BETA_EMAILS.length === 0) return true;
  const email = actor?.email?.trim().toLowerCase();
  return Boolean(email) && NICHE_RESEARCH_BETA_EMAILS.includes(email!);
}
