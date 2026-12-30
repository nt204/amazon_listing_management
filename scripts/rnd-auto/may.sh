#!/bin/bash
# Máy chạy Agent R&D: giữ đường hầm tới DB server và chạy may.ts, đứt thì tự nối lại. Bật tắt, số đợt, cấu hình: Cài đặt → AI Agent trên web.
#   perl -MPOSIX=setsid -e 'fork and exit; setsid; exec @ARGV' bash -c 'exec bash scripts/rnd-auto/may.sh >> output/rnd-store/_nhat-ky/may.log 2>&1 < /dev/null'
# Tắt máy chạy này không cắt đợt đang làm dở.
# Mac này tự mở lại khi đăng nhập: ~/Library/LaunchAgents/com.nce.rnd-may.plist → Terminal (launchd không được đọc thư mục Desktop) → nce-rnd/mo-may.command
cd "$(dirname "$0")/../.." || exit 1
for p in "$HOME/.local/bin" "$HOME/.local/nodejs24/bin" /opt/homebrew/bin; do [ -d "$p" ] && PATH="$PATH:$p"; done; export PATH
PIDF=output/rnd-store/_nhat-ky/may.pid
if [ -f "$PIDF" ] && ps -p "$(cat "$PIDF")" -o command= 2>/dev/null | grep -q "may\.sh"; then echo "Máy chạy đã mở (pid $(cat "$PIDF"))."; exit 0; fi
echo $$ > "$PIDF"; trap 'rm -f "$PIDF"' EXIT
# Máy ngủ thì không nhận được lệnh từ web
command -v caffeinate >/dev/null && caffeinate -i -s -w $$ >/dev/null 2>&1 &
HOST="${RND_SSH_HOST:-root@167.233.26.87}"
while :; do
  PORT=$((20000 + RANDOM % 20000))
  LINE="$(ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" "grep -m1 '^DATABASE_URL=' /var/www/amazon-listing/.env" 2>/dev/null)"
  URL="${LINE#DATABASE_URL=}"; URL="${URL//\"/}"; URL="${URL//\'/}"
  if [ -n "$URL" ]; then
    ssh -C -N -o BatchMode=yes -o ConnectTimeout=15 -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -L "$PORT:127.0.0.1:2412" "$HOST" & T=$!
    sleep 3
    MAY_DB_URL="${URL%@*}@127.0.0.1:$PORT/${URL##*/}" node --import tsx scripts/rnd-auto/may.ts
    kill "$T" 2>/dev/null; wait "$T" 2>/dev/null
  fi
  echo "$(date '+%d/%m %H:%M') mất kết nối server, 30 giây nữa nối lại"
  sleep 30
done
