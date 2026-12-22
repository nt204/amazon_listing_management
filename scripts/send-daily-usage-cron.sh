#!/bin/bash
set -euo pipefail

# Cron chạy lúc 22:00 hàng ngày (giờ VN) để gửi báo cáo lượt dùng các chức năng trong ngày qua PPC Telegram bot
# Crontab gợi ý (trên server đặt TZ=Asia/Ho_Chi_Minh):
#   0 22 * * * /var/www/amazon-listing/scripts/send-daily-usage-cron.sh >> /var/log/daily-usage-report.log 2>&1
echo "[$(date '+%Y-%m-%d %H:%M:%S')] [Cron 22:00] Bắt đầu gửi báo cáo lượt dùng chức năng..."
cd /var/www/amazon-listing

node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/send-daily-usage-report.ts --ping-telegram

echo "[$(date '+%Y-%m-%d %H:%M:%S')] [Cron 22:00] Hoàn thành gửi báo cáo."
