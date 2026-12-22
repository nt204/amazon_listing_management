import "server-only";

// Báo riêng cho admin qua Lark khi CheapKey sắp hết và khi hết tiền. Mỗi mức chỉ báo 1 lần; nạp lại rồi xuống nữa thì báo tiếp.
import { getDatabaseClient } from "@/lib/db";
import { larkSendingDisabledOnThisMachine, sendLarkTextNotification } from "@/lib/lark-notifications";
import { getAiUsageReport, type AiUsageReport } from "./cheapkeyai-usage";

/** Còn từ mức này trở xuống coi như hết: số dư thật thường dừng ở vài phần nghìn USD, dương hoặc âm. */
const EMPTY_USD = 0.05;
/** Báo sớm để kịp nạp: đủ khoảng 200 listing với Luna. */
const LOW_USD = 0.5;
const ALERT_KEYS = { low: "cheapkey-low-alert", empty: "cheapkey-empty-alert" } as const;

type Balance = Pick<AiUsageReport, "account" | "keys">;

/** Số tiền còn dùng được: số dư tài khoản hoặc giới hạn riêng của khoá, lấy số nhỏ nhất. */
const lowestRemaining = (report: Balance) =>
  Math.min(report.account?.remaining ?? Infinity, ...report.keys.map((key) => key.remaining ?? Infinity));

/** null = không đọc được số dư (mạng lỗi): không kết luận gì. */
export function cheapKeyLevel(report: Balance): "ok" | "low" | "empty" | null {
  if (!report.account) return null;
  const remaining = lowestRemaining(report);
  return remaining <= EMPTY_USD ? "empty" : remaining <= LOW_USD ? "low" : "ok";
}

export function cheapKeyAlertText(report: Balance, level: "low" | "empty") {
  const remaining = lowestRemaining(report);
  const wholeAccount = (report.account?.remaining ?? 0) <= (level === "empty" ? EMPTY_USD : LOW_USD);
  const action = wholeAccount ? "nạp tiền" : "tăng giới hạn của khoá";
  if (level === "low") {
    return [
      `🟡 **${wholeAccount ? "CheapKey" : "Một khoá CheapKey"} sắp hết tiền: còn ${remaining.toFixed(2).replace(".", ",")} USD**`,
      "• Hết tiền thì tạo Listing, Mockup, bot Lark và các phần AI khác sẽ dừng",
      `• Cần làm: ${action} tại https://cheapkeyai.shop`,
    ].join("\n");
  }
  return [
    wholeAccount ? "🔴 **CheapKey đã hết tiền**" : "🔴 **Một khoá CheapKey đã dùng hết giới hạn riêng**",
    "• Ảnh hưởng: tạo Listing, Mockup, bot Lark và các phần AI khác",
    `• Cần làm: ${action} tại https://cheapkeyai.shop`,
    "Xong là AI tự chạy lại.",
  ].join("\n");
}

export async function checkCheapKeyBalance(): Promise<"unknown" | "ok" | "already_sent" | "sent" | "not_sent"> {
  if (larkSendingDisabledOnThisMachine()) return "not_sent";
  const report = await getAiUsageReport();
  const level = cheapKeyLevel(report);
  if (level === null) return "unknown";
  const sql = await getDatabaseClient();
  // Đã nạp lại: bỏ dấu "đã báo" để lần xuống sau báo tiếp
  if (level !== "empty") await sql`DELETE FROM app_settings WHERE key = ${ALERT_KEYS.empty}`;
  if (level === "ok") {
    await sql`DELETE FROM app_settings WHERE key = ${ALERT_KEYS.low}`;
    return "ok";
  }
  const alertKey = ALERT_KEYS[level];
  const claimed = await sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${alertKey}, ${sql.json({ at: new Date().toISOString() })}, NOW())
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
      admins.map((admin) => sendLarkTextNotification(cheapKeyAlertText(report, level), { receiveId: admin.receive_id, receiveIdType: admin.receive_id_type })),
    );
    sent = results.filter((result) => result.status === "fulfilled" && result.value.sent).length;
  } finally {
    // Chưa ai nhận được: bỏ khoá để lần kiểm tra sau gửi lại
    if (!sent) await sql`DELETE FROM app_settings WHERE key = ${alertKey}`;
  }
  return sent ? "sent" : "not_sent";
}
