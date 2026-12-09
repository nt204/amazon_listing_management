#!/usr/bin/env bash
# Cài / cập nhật máy quét ngách lên máy riêng (mặc định nceminipc) — chạy từ máy Mac có repo này.
#
#   bash scripts/install-niche-scanner.sh            # cài / cập nhật code, KHÔNG bật lịch chạy
#   bash scripts/install-niche-scanner.sh --cron     # cài + bật lịch chạy cả ngày (cron 2 phút/lần khởi động lại nếu đã dừng)
#   bash scripts/install-niche-scanner.sh --no-cron  # gỡ lịch chạy (giữ code)
#
# Script sẽ hỏi mật khẩu SSH của máy quét (do bạn tự gõ). Nó chỉ ghi vào ~/projects/niche-scanner trên máy đó,
# không đụng các dự án khác. Lần đầu tạo file .env trên máy quét (token máy quét mới + key AI + đường dẫn Chrome);
# các lần sau giữ nguyên .env, chỉ thay code.
#
# Nhiều luồng quét (mỗi luồng 1 IP): thêm vào .env trên máy quét dòng NICHE_PROXY_<TÊN>=http://user:pass@host:port
# (vd NICHE_PROXY_US1=...). --cron bật 1 luồng chính (mạng của máy) + 1 luồng cho mỗi proxy (--lane=us1), log riêng
# logs/scanner-us1-<ngày>.log.
#
# Trước khi bật --cron: server phải có cùng NICHE_SCANNER_TOKEN (in ra ở cuối lần cài đầu) và Cloudflare Access
# phải cho máy quét đi qua (điền CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET vào .env trên máy quét).
set -euo pipefail

REMOTE="${NICHE_SCANNER_HOST:-nceminipc@ssh.nceglobal.online}"
CF_HOST="${NICHE_SCANNER_CF_HOST:-ssh.nceglobal.online}"
REMOTE_DIR="projects/niche-scanner"
SERVER_URL="${NICHE_SCANNER_URL:-https://ncehub.net}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/.scanner-dist"
CLOUDFLARED="$(command -v cloudflared || echo "$HOME/.local/bin/cloudflared")"
SSH_OPTS=(-o "ProxyCommand=$CLOUDFLARED access ssh --hostname $CF_HOST" -o ControlMaster=auto -o "ControlPath=/tmp/niche-scanner-ssh-%r@%h" -o ControlPersist=120)

mode="install"
[[ "${1:-}" == "--cron" ]] && mode="cron"
[[ "${1:-}" == "--no-cron" ]] && mode="nocron"

remote() { ssh "${SSH_OPTS[@]}" "$REMOTE" "$@"; }

if [[ "$mode" == "nocron" ]]; then
  remote "crontab -l 2>/dev/null | grep -v 'niche-scanner/run.sh' | crontab -"
  echo "Đã gỡ lịch chạy máy quét."
  exit 0
fi

echo "== 1/5 Đóng gói máy quét"
mkdir -p "$DIST"
(cd "$ROOT" && npx esbuild scripts/niche-scanner.ts --bundle --platform=node --format=esm --target=node22 \
  --conditions=react-server --external:playwright-core --alias:sharp=./scripts/stubs/sharp-stub.ts \
  --log-level=warning --outfile="$DIST/niche-scanner.mjs" \
  --banner:js="import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);")
PW_VERSION="$(node -e "console.log(require('$ROOT/node_modules/playwright-core/package.json').version)")"
cat > "$DIST/package.json" <<JSON
{ "name": "niche-scanner", "private": true, "type": "module", "dependencies": { "playwright-core": "$PW_VERSION" } }
JSON

# run.sh: cron gọi file này. flock = không bao giờ chạy 2 bản; log theo ngày, giữ 14 ngày; giới hạn RAM tiến trình điều phối.
cat > "$DIST/run.sh" <<'SH'
#!/usr/bin/env bash
cd "$(dirname "$0")"
mkdir -p logs
find logs -name 'scanner-*.log' -mtime +14 -delete 2>/dev/null || true
# --lane=us1 → khoá + log riêng của luồng đó (chạy song song với luồng chính)
LANE=""
for a in "$@"; do case "$a" in --lane=*) LANE="-${a#--lane=}" ;; esac; done
exec /usr/bin/flock -n "/tmp/niche-scanner.cron${LANE}.lock" \
  nice -n 10 node --env-file=.env --max-old-space-size=512 niche-scanner.mjs "$@" \
  >> "logs/scanner${LANE}-$(date +%F).log" 2>&1
SH
chmod +x "$DIST/run.sh"

echo "== 2/5 Chép code lên $REMOTE:~/$REMOTE_DIR (sẽ hỏi mật khẩu SSH nếu chưa có khoá)"
remote "mkdir -p ~/$REMOTE_DIR/logs"
# Chép vào file tạm rồi đổi tên (mv cùng ổ = thay tức thì): luồng đang chạy nạp lại niche-scanner.mjs cho mỗi ngách,
# chép đè trực tiếp thì tiến trình con có thể đọc file chép dở → SyntaxError, ngách bị tính lỗi (09/12/2026)
scp "${SSH_OPTS[@]}" -q "$DIST/niche-scanner.mjs" "$REMOTE:$REMOTE_DIR/niche-scanner.mjs.new"
scp "${SSH_OPTS[@]}" -q "$DIST/package.json" "$DIST/run.sh" "$REMOTE:$REMOTE_DIR/"
remote "cd ~/$REMOTE_DIR && mv -f niche-scanner.mjs.new niche-scanner.mjs"

echo "== 3/5 Cài playwright-core $PW_VERSION (không tải trình duyệt — dùng Chromium Playwright có sẵn trên máy)"
remote "cd ~/$REMOTE_DIR && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --omit=dev --no-audit --no-fund --loglevel=error"

echo "== 4/5 Tạo .env trên máy quét (chỉ lần đầu)"
if remote "test -f ~/$REMOTE_DIR/.env"; then
  echo "   .env đã có — giữ nguyên (chỉ bổ sung dòng bật Codex nếu thiếu)."
  # Codex trước, API sau là luồng mặc định (quyết định 02/12/2026) — .env cũ thiếu dòng này thì máy quét chỉ gọi API.
  remote "cd ~/$REMOTE_DIR && (grep -q '^NICHE_RESEARCH_USE_CODEX=' .env || printf '\n# Phân loại tiêu đề bằng Codex trước, hết hạn mức/lỗi thì API\nNICHE_RESEARCH_USE_CODEX=1\n' >> .env)"
else
  TOKEN="$(openssl rand -hex 32)"
  CHROME="$(remote 'ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | sort -V | tail -1')"
  ENV_TMP="$(mktemp)"
  {
    echo "# Máy quét ngách — tạo $(date +%F) bởi scripts/install-niche-scanner.sh"
    echo "NICHE_SCANNER_URL=$SERVER_URL"
    echo "NICHE_SCANNER_TOKEN=$TOKEN"
    echo "# Service Token của Cloudflare Access (Zero Trust → Access → Service Auth) — bắt buộc để qua cổng ncehub.net"
    echo "CF_ACCESS_CLIENT_ID="
    echo "CF_ACCESS_CLIENT_SECRET="
    echo "PLAYWRIGHT_CHROMIUM_PATH=$CHROME"
    echo "# Phân loại tiêu đề bằng Codex trước (đăng nhập ChatGPT trên máy quét), hết hạn mức/lỗi thì API"
    echo "NICHE_RESEARCH_USE_CODEX=1"
    # Chỉ chép key AI cần cho bước phân loại (không chép DB, SellerSprite, Helium 10…)
    grep -E '^(NICHE_RESEARCH_[A-Z_]+|AGENT_(API_KEY|BASE_URL|MODEL|FALLBACK_MODEL)|CHEAPKEYAI_(TEXT_API_KEY|API_KEY|BASE_URL))=' "$ROOT/.env" || true
  } > "$ENV_TMP"
  scp "${SSH_OPTS[@]}" -q "$ENV_TMP" "$REMOTE:$REMOTE_DIR/.env"
  rm -f "$ENV_TMP"
  remote "chmod 600 ~/$REMOTE_DIR/.env"
  echo "$TOKEN" > "$DIST/server-token.txt" && chmod 600 "$DIST/server-token.txt"
  echo "   Đã tạo .env. Token máy quét lưu ở .scanner-dist/server-token.txt → thêm vào .env của SERVER:"
  echo "   NICHE_SCANNER_TOKEN=<nội dung file đó>"
fi

echo "== 5/5 Kiểm tra trên máy quét"
remote "cd ~/$REMOTE_DIR && node --env-file=.env niche-scanner.mjs --check" || echo "   (Kiểm tra chưa qua — xem lỗi ở trên; thường do server chưa có token hoặc thiếu CF_ACCESS_*)"

if [[ "$mode" == "cron" ]]; then
  # 2 phút/lần: máy quét đang chạy thì lượt mới thoát ngay (flock); bấm "Chạy lại" trên web có hiệu lực trong ~2 phút.
  # 1 dòng cho luồng chính + 1 dòng cho mỗi NICHE_PROXY_<TÊN> trong .env (luồng --lane=<tên>)
  remote bash -s -- "$REMOTE_DIR" <<'SH'
set -euo pipefail
dir="$1"
lanes=$(grep -oE '^NICHE_PROXY_[A-Z0-9_]+=' "$HOME/$dir/.env" | sed -E 's/^NICHE_PROXY_//; s/=$//' | tr 'A-Z_' 'a-z-' || true)
{
  crontab -l 2>/dev/null | grep -v 'niche-scanner/run.sh' || true
  echo "*/2 * * * * \$HOME/$dir/run.sh"
  for l in $lanes; do echo "*/2 * * * * \$HOME/$dir/run.sh --lane=$l"; done
} | crontab -
crontab -l | grep 'niche-scanner/run.sh'
SH
  echo "Đã bật lịch: cron 2 phút/lần, máy quét chạy cả ngày."
fi
echo "Xong."
