#!/bin/bash
# Tính lại tồn kho cho màn AI R&D, không gọi AI. Chạy trên server sau lượt nạp kho 16h10 (giờ VN):
#   5 18 * * * /bin/bash /var/www/amazon-listing/scripts/rnd-stock-daily.sh >> /var/log/rnd-stock.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
exec 9> /tmp/rnd-stock.lock; flock -n 9 || { echo "Đang có lượt khác chạy."; exit 0; }
LINE="$(grep -m1 '^DATABASE_URL=' .env)"; URL="${LINE#DATABASE_URL=}"; URL="${URL//\"/}"; URL="${URL//\'/}"
echo "[$(date '+%d/%m %H:%M')] tính lại tồn kho R&D"
RND_DB_URL="$URL" nice -n 10 node --conditions=react-server --env-file=.env --import tsx scripts/rnd-store-agent.ts kho
