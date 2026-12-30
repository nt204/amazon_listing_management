#!/bin/bash
# Chạy tool R&D theo store trên dữ liệu DB server (mở đường hầm SSH, tự đóng). Chỉ đọc; riêng "publish", "nhap" ghi lên app, "quet", "danh-dau", "mo-lai", "dua-lich-su" ghi lịch sử các cặp đã xét (rnd_pair_history), "sv --magnet" ghi search volume
# mới tra vào kho keyword chung như mọi lượt Magnet khác.
#   bash scripts/rnd-store.sh <lệnh> --store=LIMIMA …      (xem scripts/rnd-store-agent.ts)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${RND_DB_URL:-}" ]; then
  HOST="${RND_SSH_HOST:-root@167.233.26.87}"
  PORT=$((20000 + RANDOM % 20000))
  DIR="$(mktemp -d)"
  SOCK="$DIR/s"
  ssh -C -f -N -M -S "$SOCK" -o ConnectTimeout=15 -o ExitOnForwardFailure=yes -L "$PORT:127.0.0.1:2412" "$HOST"
  trap 'ssh -S "$SOCK" -O exit "$HOST" 2>/dev/null || true; rmdir "$DIR" 2>/dev/null || true' EXIT
  LINE="$(ssh -S "$SOCK" "$HOST" "grep -m1 '^DATABASE_URL=' /var/www/amazon-listing/.env")"
  URL="${LINE#DATABASE_URL=}"
  URL="${URL//\"/}"
  URL="${URL//\'/}"
  # Giữ user:pass và tên DB của server, đổi host:port sang đường hầm
  export RND_DB_URL="${URL%@*}@127.0.0.1:$PORT/${URL##*/}"
fi
node --conditions=react-server --env-file=.env --import tsx scripts/rnd-store-agent.ts "$@"
