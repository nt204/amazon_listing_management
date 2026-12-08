#!/bin/bash
set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$HOME/Library/Logs"
LOG_FILE="$LOG_DIR/mac-awd-inventory.log"

mkdir -p "$LOG_DIR"

# Ghi nhận output đồng thời ra console và file log
exec > >(tee -a "$LOG_FILE") 2>&1

echo ""
echo "######################################################################"
echo "### TIẾN TRÌNH TỰ ĐỘNG TẢI BÁO CÁO TỒN KHO AWD (AWD INVENTORY LEDGER) BẮT ĐẦU"
echo "### Thời gian: $(date)"
echo "### Thư mục: $SCRIPT_DIR"
echo "######################################################################"

# 1. Chống Sleep: Dùng caffeinate để giữ Mac luôn thức trong suốt quá trình chạy
CAFFEINATE_PID=""
if command -v caffeinate >/dev/null 2>&1; then
  caffeinate -i -w $$ &
  CAFFEINATE_PID=$!
  echo "[Power] Đã kích hoạt caffeinate (PID $CAFFEINATE_PID) ngăn Mac ngủ trong lúc tải báo cáo AWD."
fi

cleanup() {
  if [ -n "$CAFFEINATE_PID" ]; then
    kill "$CAFFEINATE_PID" 2>/dev/null || true
  fi
  if command -v sudo >/dev/null 2>&1; then
    sudo -n purge 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# 2. PATH & Node environment
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:$PATH"
export NODE_OPTIONS="--max-old-space-size=2048 --dns-result-order=ipv4first $NODE_OPTIONS"

if [ -f "$SCRIPT_DIR/config.env" ]; then
  set -a
  source "$SCRIPT_DIR/config.env"
  set +a
fi

ACCOUNTING_DOWNLOAD_DIR="${ACCOUNTING_DOWNLOAD_DIR:-$HOME/AmazonAccounting/downloads}"
mkdir -p "$ACCOUNTING_DOWNLOAD_DIR"

if [ -f "$SCRIPT_DIR/node_modules/.bin/tsx" ]; then
  TSX_BIN="$SCRIPT_DIR/node_modules/.bin/tsx"
elif command -v tsx >/dev/null 2>&1; then
  TSX_BIN="$(which tsx)"
else
  echo "[LỖI] Không tìm thấy tsx. Hãy chạy npm install trong $SCRIPT_DIR." >&2
  exit 1
fi

echo "[Environment] Node: $(which node)"
echo "[Environment] TSX: $TSX_BIN"

# 3. Chạy crawler
#    - Có tham số (--date / --store, do worker hoặc người chạy tay): chạy đúng như yêu cầu.
#    - Lịch launchd: ngày {MONTH_END_RUN_DAY:-4} hằng tháng → chốt tồn NGÀY CUỐI THÁNG TRƯỚC (30/31/28/29; tới ngày 4 Amazon
#      chắc chắn đã có báo cáo — chạy ngày 1 thì bên Mỹ vẫn đang là ngày cuối tháng, file tải về rỗng).
#      Ngày chạy tuần (thứ 3 theo `date +%u`) → tồn thứ 7 tuần trước. Trùng cả hai thì chạy cả hai.
#    - Hai crawler tồn (FBA/AWD) và crawler kế toán chờ nhau theo từng trình duyệt store (adspower_profile_lock.ts):
#      04/12/2026 FBA + AWD cùng chạy 4h00 mùng 4, đá trình duyệt nhau → mất file tồn 30/11.
#    - Ngày 4: chốt tồn cuối tháng cho mọi store; ngày 5–6: chạy lại riêng store còn thiếu file (--only-missing).
#    - Còn store lỗi thì script thoát mã lỗi (không báo "hoàn tất thành công").
RC=0
if [ "$#" -gt 0 ]; then
  "$TSX_BIN" "$SCRIPT_DIR/awd_inventory_crawler.ts" "$@" || RC=$?
else
  MONTH_END_RUN_DAY="${MONTH_END_RUN_DAY:-4}"
  MONTH_END_RETRY_DAYS="${MONTH_END_RETRY_DAYS:-2}"
  WEEKLY_RUN_WEEKDAY="${WEEKLY_RUN_WEEKDAY:-3}"
  TODAY="$((10#$(date +%d)))"
  RAN=0
  if [ "$TODAY" -ge "$MONTH_END_RUN_DAY" ] && [ "$TODAY" -le "$((MONTH_END_RUN_DAY + MONTH_END_RETRY_DAYS))" ]; then
    MONTH_END="$(date -v1d -v-1d +%Y-%m-%d)"
    if [ "$TODAY" -eq "$MONTH_END_RUN_DAY" ]; then
      echo "[Lịch] Ngày $TODAY → chốt tồn cuối tháng $MONTH_END"
      "$TSX_BIN" "$SCRIPT_DIR/awd_inventory_crawler.ts" "--date=$MONTH_END" || RC=$?
    else
      echo "[Lịch] Ngày $TODAY → tải bù tồn cuối tháng $MONTH_END cho store còn thiếu"
      "$TSX_BIN" "$SCRIPT_DIR/awd_inventory_crawler.ts" "--date=$MONTH_END" --only-missing || RC=$?
    fi
    RAN=1
  fi
  if [ "$(date +%u)" = "$WEEKLY_RUN_WEEKDAY" ] || [ "$RAN" -eq 0 ]; then
    echo "[Lịch] Chạy tồn tuần (thứ 7 tuần trước)"
    "$TSX_BIN" "$SCRIPT_DIR/awd_inventory_crawler.ts" || RC=$?
  fi
fi

if [ "$RC" -ne 0 ]; then
  echo ""
  echo "######################################################################"
  echo "### ❌ CÒN STORE LỖI (mã $RC) — xem log ở trên / Telegram. Kết thúc lúc: $(date)"
  echo "######################################################################"
  exit "$RC"
fi

echo ""
echo "######################################################################"
echo "### TIẾN TRÌNH TẢI BÁO CÁO TỒN KHO AWD ĐÃ HOÀN TẤT THÀNH CÔNG!"
echo "### Kết thúc lúc: $(date)"
echo "######################################################################"
echo ""

osascript -e 'display notification "Báo cáo Tồn kho AWD Inventory Ledger đã được chốt và nạp database thành công!" with title "AWD Inventory Crawler" sound name "Glass"' 2>/dev/null || true
