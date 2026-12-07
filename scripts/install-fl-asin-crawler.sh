#!/usr/bin/env bash
# Cài / cập nhật tiến trình crawl ASIN cho FL Asin lên mini PC (cùng thư mục + .env với máy quét ngách).
#   bash scripts/install-fl-asin-crawler.sh
# Cần máy quét ngách đã cài trước (scripts/install-niche-scanner.sh): dùng chung .env, playwright-core, Chrome.
set -euo pipefail

REMOTE="${NICHE_SCANNER_HOST:-nceminipc@ssh.nceglobal.online}"
CF_HOST="${NICHE_SCANNER_CF_HOST:-ssh.nceglobal.online}"
REMOTE_DIR="projects/niche-scanner"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/.scanner-dist"
CLOUDFLARED="$(command -v cloudflared || echo "$HOME/.local/bin/cloudflared")"
SSH_OPTS=(-o "ProxyCommand=$CLOUDFLARED access ssh --hostname $CF_HOST" -o ControlMaster=auto -o "ControlPath=/tmp/niche-scanner-ssh-%r@%h" -o ControlPersist=120)
remote() { ssh "${SSH_OPTS[@]}" "$REMOTE" "$@"; }

mkdir -p "$DIST"
(cd "$ROOT" && npx esbuild scripts/fl-asin-crawler.ts --bundle --platform=node --format=esm --target=node22 \
  --conditions=react-server --external:playwright-core --log-level=warning --outfile="$DIST/fl-asin-crawler.mjs" \
  --banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);")
cat > "$DIST/fl-run.sh" <<'SH'
#!/usr/bin/env bash
cd "$(dirname "$0")"
mkdir -p logs
find logs -name 'fl-asin-*.log' -mtime +14 -delete 2>/dev/null || true
exec /usr/bin/flock -n /tmp/fl-asin-crawler.lock \
  node --env-file=.env --max-old-space-size=512 fl-asin-crawler.mjs >> "logs/fl-asin-$(date +%F).log" 2>&1
SH
chmod +x "$DIST/fl-run.sh"

remote "test -f ~/$REMOTE_DIR/.env" || { echo "Chưa có ~/$REMOTE_DIR/.env — cài máy quét ngách trước."; exit 1; }
scp "${SSH_OPTS[@]}" -q "$DIST/fl-asin-crawler.mjs" "$DIST/fl-run.sh" "$REMOTE:$REMOTE_DIR/"
# Thay bản đang chạy bằng code mới, rồi cron 2 phút/lần khởi động lại nếu đã dừng
# [f]… để pkill/pgrep không khớp chính dòng lệnh ssh này; setsid + </dev/null để ssh không bị giữ lại
remote "pkill -f '[f]l-asin-crawler.mjs' || true; (crontab -l 2>/dev/null | grep -v 'niche-scanner/fl-run.sh'; echo '*/2 * * * * \$HOME/$REMOTE_DIR/fl-run.sh') | crontab - && setsid nohup ~/$REMOTE_DIR/fl-run.sh >/dev/null 2>&1 </dev/null &"
sleep 3
remote "pgrep -f '[f]l-asin-crawler.mjs' >/dev/null && echo 'fl-asin-crawler đang chạy' ; tail -3 ~/$REMOTE_DIR/logs/fl-asin-\$(date +%F).log"
