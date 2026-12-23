import {
  currentVietnamDateYmd,
  getDailyFeatureUsageReport,
  type DailyFeatureUsageReport,
  type FeatureUsageStat,
} from "@/lib/feature-usage";
import { sendLarkWebhookNotification } from "@/lib/lark-notifications";
import { sendTelegramHtml } from "@/lib/telegram-action-bot";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

interface CategoryGroup {
  category: string;
  totalCount: number;
  items: FeatureUsageStat[];
}

function groupFeaturesByCategory(features: FeatureUsageStat[]): CategoryGroup[] {
  const map = new Map<string, CategoryGroup>();
  for (const f of features) {
    const cat = f.category || "Khác";
    let group = map.get(cat);
    if (!group) {
      group = { category: cat, totalCount: 0, items: [] };
      map.set(cat, group);
    }
    group.totalCount += f.count;
    group.items.push(f);
  }
  return Array.from(map.values())
    .map((g) => ({
      ...g,
      items: g.items.sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.totalCount - a.totalCount);
}

export function buildSampleUsageReport(dateYmd = currentVietnamDateYmd()): DailyFeatureUsageReport {
  return {
    date: dateYmd,
    totalEvents: 380,
    uniqueUsers: 8,
    features: [
      { featureKey: "ppc_auto_bid", featureLabel: "Auto Bid", category: "PPC", count: 100, uniqueUsers: 4 },
      { featureKey: "ppc_manual_bid", featureLabel: "Manual Bid", category: "PPC", count: 20, uniqueUsers: 3 },
      { featureKey: "ppc_search_terms", featureLabel: "Search Terms & Negative", category: "PPC", count: 15, uniqueUsers: 2 },
      { featureKey: "mockup", featureLabel: "Tạo Mockup", category: "Mockup & Trello", count: 120, uniqueUsers: 5 },
      { featureKey: "trello", featureLabel: "Trello & Xử lý Card", category: "Mockup & Trello", count: 18, uniqueUsers: 3 },
      { featureKey: "accounting_kpi", featureLabel: "KPI", category: "Kế toán", count: 25, uniqueUsers: 3 },
      { featureKey: "accounting_kqkd", featureLabel: "KQKD", category: "Kế toán", count: 22, uniqueUsers: 2 },
      { featureKey: "listing", featureLabel: "Tạo & Quản lý Listing", category: "Listing & Template", count: 42, uniqueUsers: 4 },
      { featureKey: "niche_research", featureLabel: "Niche & R&D Research", category: "Niche & R&D", count: 18, uniqueUsers: 2 },
    ],
    users: [
      {
        userId: "user-1",
        displayName: "Nguyễn Văn A",
        totalCount: 95,
        features: [
          { featureLabel: "Tạo Mockup", count: 65 },
          { featureLabel: "Tạo & Quản lý Listing", count: 30 },
        ],
      },
      {
        userId: "user-2",
        displayName: "Trần Thị B",
        totalCount: 97,
        features: [
          { featureLabel: "Auto Bid", count: 62 },
          { featureLabel: "Manual Bid", count: 20 },
          { featureLabel: "Search Terms & Negative", count: 15 },
        ],
      },
      {
        userId: "user-3",
        displayName: "Lê Văn C",
        totalCount: 77,
        features: [
          { featureLabel: "Tạo Mockup", count: 55 },
          { featureLabel: "KQKD", count: 22 },
        ],
      },
    ],
  };
}

export function buildUsageReportTelegramHtml(report: DailyFeatureUsageReport, isSample = false): string {
  const header = isSample
    ? `<b>[MẪU] Báo cáo thao tác người dùng — ${escapeHtml(report.date)}</b>`
    : `<b>Báo cáo thao tác người dùng — ${escapeHtml(report.date)}</b>`;

  const groups = groupFeaturesByCategory(report.features);
  const featureLines: string[] = [];
  if (!groups.length) {
    featureLines.push("<i>Chưa ghi nhận thao tác nào trong ngày.</i>");
  } else {
    for (const g of groups) {
      featureLines.push(`\n📂 <b>${escapeHtml(g.category)}</b> (${g.totalCount} thao tác)`);
      for (const f of g.items) {
        featureLines.push(`   • ${escapeHtml(f.featureLabel)}: <b>${f.count}</b> thao tác (${f.uniqueUsers} người)`);
      }
    }
  }

  const userLines = report.users.length
    ? report.users.slice(0, 20).map((u) => {
        const top = u.features
          .slice(0, 4)
          .map((f) => `${escapeHtml(f.featureLabel)} (${f.count})`)
          .join(", ");
        const extra = u.features.length > 4 ? `, +${u.features.length - 4} khác` : "";
        return `• <b>${escapeHtml(u.displayName)}</b> — <b>${u.totalCount} thao tác</b>: ${top}${extra}`;
      })
    : ["<i>Không có người dùng hoạt động.</i>"];

  return [
    header,
    `Tổng <b>${report.totalEvents}</b> thao tác · <b>${report.uniqueUsers}</b> người dùng hoạt động`,
    "",
    "<b>1. Thống kê theo nhóm chức năng</b>",
    ...featureLines,
    "",
    "<b>2. Chi tiết theo người dùng</b>",
    ...userLines,
  ].join("\n");
}

export function buildUsageReportCard(report: DailyFeatureUsageReport): Record<string, unknown> {
  const groups = groupFeaturesByCategory(report.features);
  const featureLines: string[] = [];
  if (!groups.length) {
    featureLines.push("_Chưa ghi nhận thao tác nào trong ngày._");
  } else {
    for (const g of groups) {
      featureLines.push(`**${g.category}** (${g.totalCount} thao tác)`);
      for (const f of g.items) {
        featureLines.push(`• ${f.featureLabel}: **${f.count}** thao tác (${f.uniqueUsers} người)`);
      }
      featureLines.push("");
    }
  }

  const userLines = report.users.length
    ? report.users.slice(0, 25).map((u) => {
        const top = u.features
          .slice(0, 5)
          .map((f) => `${f.featureLabel} (${f.count})`)
          .join(", ");
        const extra = u.features.length > 5 ? `, +${u.features.length - 5} khác` : "";
        return `- **${u.displayName}** — **${u.totalCount} thao tác**: ${top}${extra}`;
      })
    : ["_Không có người dùng hoạt động._"];

  if (report.users.length > 25) {
    userLines.push(`_... và ${report.users.length - 25} người dùng khác._`);
  }

  return {
    schema: "2.0",
    header: {
      template: "blue",
      title: {
        tag: "plain_text",
        content: `Báo cáo thao tác người dùng — ${report.date}`,
      },
      subtitle: {
        tag: "plain_text",
        content: `Tổng ${report.totalEvents} thao tác · ${report.uniqueUsers} người dùng hoạt động`,
      },
    },
    body: {
      elements: [
        {
          tag: "markdown",
          content: `**1. Thống kê theo nhóm chức năng**\n${featureLines.join("\n")}`,
        },
        { tag: "hr" },
        {
          tag: "markdown",
          content: `**2. Chi tiết theo người dùng**\n${userLines.join("\n")}`,
        },
      ],
    },
  };
}

function printTextReport(report: DailyFeatureUsageReport) {
  console.log(`\n=== BÁO CÁO SỬ DỤNG HỆ THỐNG (${report.date}) ===`);
  console.log(`Tổng thao tác: ${report.totalEvents} | Người dùng hoạt động: ${report.uniqueUsers}\n`);
  console.log("Theo nhóm chức năng:");
  const groups = groupFeaturesByCategory(report.features);
  if (!groups.length) {
    console.log("  (Chưa có dữ liệu)");
  } else {
    for (const g of groups) {
      console.log(`  [${g.category}] (${g.totalCount} thao tác)`);
      for (const f of g.items) {
        console.log(`    - ${f.featureLabel}: ${f.count} thao tác (${f.uniqueUsers} người)`);
      }
    }
  }
  console.log("\nTheo người dùng:");
  if (!report.users.length) {
    console.log("  (Chưa có dữ liệu)");
  } else {
    for (const u of report.users) {
      const detail = u.features.map((f) => `${f.featureLabel} (${f.count})`).join(", ");
      console.log(`  - ${u.displayName}: ${u.totalCount} thao tác [${detail}]`);
    }
  }
  console.log("");
}

async function main() {
  const args = process.argv.slice(2);
  const dateIdx = args.indexOf("--date");
  const targetDate = dateIdx >= 0 && args[dateIdx + 1] ? args[dateIdx + 1] : currentVietnamDateYmd();
  const isSample = args.includes("--sample");
  const shouldPingLark = args.includes("--ping-lark");
  const shouldPingTele = args.includes("--ping-telegram");
  const webhookIdx = args.indexOf("--webhook");
  const webhookUrl =
    (webhookIdx >= 0 ? args[webhookIdx + 1] : "") ||
    process.env.LARK_USAGE_WEBHOOK_URL?.trim() ||
    process.env.LARK_ADMIN_WEBHOOK_URL?.trim() ||
    process.env.LARK_ACCOUNTING_WEBHOOK_URL?.trim() ||
    process.env.LARK_WEBHOOK_URL?.trim() ||
    "";
  const teleChatIdx = args.indexOf("--telegram-chat");
  const telegramChatId =
    (teleChatIdx >= 0 ? args[teleChatIdx + 1] : "") ||
    process.env.USAGE_TELEGRAM_CHAT_ID?.trim() ||
    "";

  const report = isSample
    ? buildSampleUsageReport(targetDate)
    : await getDailyFeatureUsageReport(targetDate);

  if (args.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printTextReport(report);
  }

  if (shouldPingLark) {
    if (!webhookUrl) {
      console.error("Lỗi: Chưa cấu hình LARK_USAGE_WEBHOOK_URL / LARK_ACCOUNTING_WEBHOOK_URL / LARK_WEBHOOK_URL.");
      process.exit(1);
    }
    const card = buildUsageReportCard(report);
    const res = await sendLarkWebhookNotification(webhookUrl, { card });
    if (!res.sent) {
      console.error(`Gửi Lark không thành công: ${res.reason}`);
      process.exit(res.reason === "disabled_on_mac" ? 0 : 1);
    }
    console.log("Đã gửi báo cáo sử dụng hệ thống qua Lark thành công.");
  }

  if (shouldPingTele) {
    const html = buildUsageReportTelegramHtml(report, isSample);
    const ppcBotToken = process.env.USAGE_TELEGRAM_BOT_TOKEN?.trim() || process.env.PPC_TELEGRAM_BOT_TOKEN?.trim() || "";
    const ppcChatId = telegramChatId || process.env.PPC_TELEGRAM_CHAT_ID?.trim() || "";
    const topicId = process.env.USAGE_TELEGRAM_TOPIC_ID?.trim() || process.env.PPC_TELEGRAM_TOPIC_ID?.trim() || "";

    if (ppcBotToken && ppcChatId) {
      const base = (process.env.PPC_TELEGRAM_PROXY_URL?.trim() || "https://api.telegram.org").replace(/\/+$/, "");
      const res = await fetch(`${base}/bot${ppcBotToken}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: ppcChatId,
          text: html.slice(0, 3900),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...(topicId && !telegramChatId ? { message_thread_id: Number(topicId) } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        console.error(`Gửi Telegram (PPC bot) lỗi HTTP ${res.status}: ${body.slice(0, 200)}`);
        process.exit(1);
      }
      console.log("Đã gửi báo cáo qua PPC Telegram bot thành công.");
    } else if (telegramChatId) {
      const msgId = await sendTelegramHtml(telegramChatId, html);
      console.log(`Đã gửi báo cáo qua Telegram thành công (message_id=${msgId}).`);
    } else {
      console.error("Lỗi: Cần cấu hình PPC_TELEGRAM_BOT_TOKEN + PPC_TELEGRAM_CHAT_ID (hoặc --telegram-chat <chat_id>).");
      process.exit(1);
    }
  }

  process.exit(0);
}

if (process.argv[1]?.endsWith("send-daily-usage-report.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
