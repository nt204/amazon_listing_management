#!/usr/bin/env bash
# Chạy trên server (/var/www/amazon-listing) một lần: dọn ASIN lạc đề cho mọi lượt ornament rồi chuyển về đúng ngách.
#   nohup bash scripts/niche-relevance-nightly.sh > /tmp/niche-relevance.log 2>&1 &
# Thứ tự: gỡ kết quả chuyển cũ → kiểm tra lạc đề các lượt còn lại → luật nhãn ngách → chuyển ngách (prompt mới) → luật nhãn.
# Chạy lại được: bước nào đã làm thì bỏ qua (trừ --reset-assign, chỉ chạy khi chưa có quyết định chuyển nào mới).
set -euo pipefail
cd "$(dirname "$0")/.."
run() { echo "=== $(date '+%F %T') $*"; nice -n 10 env NODE_OPTIONS=--max-old-space-size=400 npx tsx --env-file=.env scripts/niche-relevance-backfill.ts "$@"; }
[ "${SKIP_RESET:-0}" = 1 ] || run --reset-assign
run --apply
run --guard --apply
run --assign --apply
run --guard --apply
echo "=== $(date '+%F %T') XONG"
