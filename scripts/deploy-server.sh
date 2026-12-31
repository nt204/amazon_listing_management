#!/usr/bin/env bash
# Deploy lên VPS production an toàn:
#  - Khoá trên server (flock): mỗi lúc chỉ MỘT người/agent deploy. Người thứ hai bị từ chối ngay, không chạy chồng.
#  - Build ra thư mục riêng (.next-build), xong mới tráo vào .next; bản trước nằm ở .next-prev. Build lỗi thì DỪNG, web giữ bản cũ.
#    Chỉ reload khi build thành công.
#  - npm ci chỉ chạy khi package-lock.json đổi (npm ci xoá node_modules — chạy song song với build sẽ làm build lỗi).
#  - Restart cả các worker chạy bằng tsx (chúng chỉ đọc code lúc khởi động).
#  - Thư viện Python của scripts/*.py (requirements.txt) cài vào .python-deps khi file đó đổi (worker tính lại SKU Monthly dùng).
#
# Dùng: bash scripts/deploy-server.sh            (deploy origin/main)
#       DEPLOY_SERVER=root@host bash scripts/deploy-server.sh
# Code phải được commit + push lên origin/main trước khi chạy.
set -euo pipefail

SERVER="${DEPLOY_SERVER:-root@167.233.26.87}"

ssh -o StrictHostKeyChecking=accept-new "$SERVER" bash -s <<'REMOTE'
set -euo pipefail
APP_DIR=/var/www/amazon-listing
LOCK=/run/lock/amazon-listing-deploy.lock
BUILD_LOG=/tmp/amazon-listing-build.log
# ppc-outcome-worker (chấm điểm lần chỉnh bid PPC) TẮT từ 2026-12-11: mỗi lượt đọc bảng facts 22 GB ~10 phút làm cả
# web lag. Không thêm lại vào đây — pm2 restart sẽ bật lại worker đã stop.
WORKERS="accounting-import-worker lark-agent-worker ppc-ingestion-worker"

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "❌ Đang có người khác deploy (khoá $LOCK). Đợi họ xong rồi chạy lại — KHÔNG chạy build/npm ci tay song song."
  exit 1
fi
echo "$(date '+%F %T') $(whoami)@$(hostname)" > "$LOCK.owner"

cd "$APP_DIR"
git checkout -- next-env.d.ts 2>/dev/null || true
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "❌ Thư mục app trên server có file sửa tay chưa commit:"; git status --short --untracked-files=no
  exit 1
fi

before=$(git rev-parse HEAD)
git pull --ff-only origin main
after=$(git rev-parse HEAD)
echo "📦 $(git log --oneline -1)"

if ! git diff --quiet "$before" "$after" -- package-lock.json; then
  echo "📥 package-lock.json đổi → npm ci"
  npm ci
fi

if [ ! -d .python-deps ] || ! git diff --quiet "$before" "$after" -- requirements.txt; then
  echo "🐍 Cài thư viện Python (requirements.txt) vào .python-deps"
  python3 -m pip install --quiet --upgrade --target .python-deps -r requirements.txt
fi

npm run db:migrate

echo "🔨 Đang build (log: $BUILD_LOG)..."
# Build vào .next-build, xong mới tráo vào .next: next build xoá thư mục đích trước khi dựng, build thẳng vào .next làm web đang
# chạy mất JS/CSS suốt 2–3 phút ("This page couldn't load", 31/12/2026), hoặc hỏng hẳn khi build bị tắt giữa chừng (28/12/2026).
BUILD_DIR=.next-build
CACHE=cache/webpack
# Bộ nhớ đệm webpack chuyển sang thư mục build cho nhanh (app đang chạy không dùng tới); build lỗi thì để đó cho lần sau.
mkdir -p "$BUILD_DIR/cache"
if [ ! -d "$BUILD_DIR/$CACHE" ] && [ -d ".next/$CACHE" ]; then mv ".next/$CACHE" "$BUILD_DIR/$CACHE"; fi
# next build tự thêm thư mục build vào tsconfig.json → trả lại, kẻo lần sau bị coi là file sửa tay.
clean_tree() { git checkout -- tsconfig.json next-env.d.ts 2>/dev/null || true; }
trap 'clean_tree; exit 1' HUP INT TERM
# Bộ nhớ đệm webpack lớn dần qua từng lần build và được nạp vào RAM (ngoài heap, giới hạn heap không chặn được): ngày 28/12/2026
# nó tới 5 GB, build bị hệ điều hành tắt bốn lần. Đệm tự sinh lại, bỏ đi chỉ làm lần build đó lâu hơn.
cache_mb=$(du -sm "$BUILD_DIR/$CACHE" 2>/dev/null | cut -f1 || true)
if [ "${cache_mb:-0}" -gt 1500 ]; then
  echo "🧹 Bộ nhớ đệm webpack ${cache_mb} MB → bỏ, build lại từ đầu"
  rm -rf "$BUILD_DIR/$CACHE"
fi
# Bước type check của next build vượt heap mặc định (~2 GB) từ 15/12/2026 → 3 GB (VPS 8 GB, ~5 GB trống).
if ! NEXT_BUILD_DIR="$BUILD_DIR" NODE_OPTIONS="--max-old-space-size=3072" nice -n 10 npm run build > "$BUILD_LOG" 2>&1; then
  tail -40 "$BUILD_LOG"
  clean_tree
  echo "❌ Build LỖI — KHÔNG reload, web vẫn chạy bản cũ. Sửa lỗi rồi deploy lại."
  exit 1
fi
clean_tree
if [ ! -f "$BUILD_DIR/BUILD_ID" ]; then echo "❌ Build không ra BUILD_ID — KHÔNG tráo, web vẫn chạy bản cũ."; exit 1; fi
# Giữ JS/CSS của các bản trong 7 ngày qua: tab mở từ trước deploy vẫn tải được phần của nó thay vì ra trang lỗi.
if [ -d .next/static ]; then
  rsync -a --ignore-existing .next/static/ "$BUILD_DIR/static/"
  find "$BUILD_DIR/static" -type f -mtime +7 -delete
fi
rm -rf .next-prev
mv .next .next-prev && mv "$BUILD_DIR" .next
trap - HUP INT TERM

pm2 reload amazon-listing --update-env
# Restart giữa chừng giết job ingest PPC đang chạy (pm2 chỉ chờ 1,6s; parser Python nhận SIGINT ngay) —
# ngày 2026-11-06 LIMIMA phải chạy 3 lần, FASTPEACE hết lượt thử. Worker tự recycle sau mỗi job
# (PPC_INGESTION_RECYCLE_AFTER_JOB) nên khi đang bận chỉ cần để nó tự nạp code mới lúc xong job.
busy_ingest=$(node --env-file-if-exists=.env -e '
  const sql = require("postgres")(process.env.DATABASE_URL, { max: 1 });
  sql`SELECT count(*)::int AS n FROM ppc_ingestion_jobs WHERE status = '"'"'RUNNING'"'"' AND lease_expires_at > NOW()`
    .then((r) => { console.log(r[0].n); return sql.end(); })
    .catch(() => { console.log(0); return sql.end(); });
' 2>/dev/null || echo 0)
if [ "${busy_ingest:-0}" != "0" ]; then
  WORKERS="${WORKERS/ppc-ingestion-worker/}"
  echo "⏳ ppc-ingestion-worker đang ingest → không restart; worker tự nạp code mới khi xong job."
fi
pm2 restart $WORKERS --update-env > /dev/null
sleep 8
code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:2411/ || true)
pm2 ls | grep -E "amazon-listing|worker" || true
if [ "$code" != "200" ]; then
  echo "⚠️ App trả HTTP $code sau khi reload — kiểm tra: pm2 logs amazon-listing --lines 50"
  exit 1
fi
echo "✅ Deploy xong $(git log --oneline -1) — app HTTP 200"
REMOTE
