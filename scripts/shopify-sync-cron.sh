#!/usr/bin/env bash
# Lấy đơn + giao dịch Shopify mỗi giờ (crontab server: 17 * * * *). Lượt 1h sáng VN lấy lại toàn bộ.
# Chạy tách khỏi web, ưu tiên CPU / đĩa thấp nhất; lượt trước chưa xong thì bỏ lượt này; quá 10 phút thì dừng.
set -euo pipefail
cd "$(dirname "$0")/.."
args=()
if [ "$(TZ=Asia/Ho_Chi_Minh date +%H)" = "01" ]; then args=(-- --full); fi
exec flock -n -E 0 /run/lock/shopify-sync.lock timeout 600 nice -n 19 ionice -c3 npm run --silent shopify:sync "${args[@]}"
