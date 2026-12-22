import "server-only";

// Báo riêng cho admin qua Lark khi CheapKey hết tiền. Mỗi lần hết chỉ báo 1 lần; nạp lại rồi hết nữa thì báo tiếp.
import { getDatabaseClient } from "@/lib/db";
import { larkSendingDisabledOnThisMachine, sendLarkTextNotification } from "@/lib/lark-notifications";
import { getAiUsageReport, type AiUsageReport } from "./cheapkeyai-usage";

/** Còn từ mức này trở xuống coi như hết: số dư thật thường dừng ở vài phần nghìn USD, dương hoặc âm. */
const EMPTY_USD = 0.05;
const ALERT_KEY = "cheapkey-empty-alert";

/** null = không đọc được số dư (mạng lỗi): không kết luận gì. */
export function cheapKeyEmpty(report: Pick<AiUsageReport, "account" | "keys">): boolean | null {
  if (!report.account) return null;
  return report.account.remaining <= EMPTY_USD || report.keys.some((key) => key.remaining != null && key.remaining <= EMPTY_USD);
}

export function cheapKeyEmptyText(report: Pick<AiUsageReport, "account">) {
  const accountEmpty = (report.account?.remaining ?? 0) <= EMPTY_USD;
  return [
    accountEmpty ? "🔴 **CheapKey đã hết tiền**" : "🔴 **Một khoá CheapKey đã dùng hết giới hạn riêng**",
    "• Ảnh hưởng: tạo Listing, Mockup, bot Lark và các phần AI khác",
    accountEmpty ? "• Cần làm: nạp tiền tại https://cheapkeyai.shop" : "• Cần làm: tăng giới hạn của khoá tại https://cheapkeyai.shop",
    "Xong là AI tự chạy lại.",
  ].join("\n");
}

export async function checkCheapKeyBalance(): Promise<"unknown" | "ok" | "already_sent" | "sent" | "not_sent"> {
  if (larkSendingDisabledOnThisMachine()) return "not_sent";
  const report = await getAiUsageReport();
  const empty = cheapKeyEmpty(report);
  if (empty === null) return "unknown";
  const sql = await getDatabaseClient();
  if (!empty) {
    await sql`DELETE FROM app_settings WHERE key = ${ALERT_KEY}`;
    return "ok";
  }
  const claimed = await sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${ALERT_KEY}, ${sql.json({ at: new Date().toISOString() })}, NOW())
    ON CONFLICT (key) DO NOTHING RETURNING key
  `;
  if (!claimed.length) return "already_sent";

  let sent = 0;
  try {
    const admins = await sql<Array<{ receive_id: string; receive_id_type: string }>>`
      SELECT DISTINCT c.receive_id, c.receive_id_type
      FROM app_users u
      JOIN lark_user_connections c ON c.team_id = u.team_id AND c.actor_id = u.user_id AND c.enabled = TRUE
      WHERE u.role = 'admin' AND u.status = 'approved' AND COALESCE(TRIM(c.receive_id), '') <> ''
    `;
    const results = await Promise.allSettled(
      admins.map((admin) => sendLarkTextNotification(cheapKeyEmptyText(report), { receiveId: admin.receive_id, receiveIdType: admin.receive_id_type })),
    );
    sent = results.filter((result) => result.status === "fulfilled" && result.value.sent).length;
  } finally {
    // Chưa ai nhận được: bỏ khoá để lần kiểm tra sau gửi lại
    if (!sent) await sql`DELETE FROM app_settings WHERE key = ${ALERT_KEY}`;
  }
  return sent ? "sent" : "not_sent";
}
