#!/usr/bin/env bash
# Chép script kế toán tháng sang Mac mini — máy chạy crawler + ingest hằng tháng (mac-crawler/monthly_crawler.ts gọi
# <MAC_MINI_DIR>/scripts/ingest_monthly_from_raw.py). Mac mini giữ bản chép riêng, không tự lấy code từ git:
# quên chép thì crawler tháng sau chạy code cũ (2026-11-02: mất phí lưu kho, thiếu hàng ra kho, sai removal).
#
# Dùng: bash scripts/sync-mac-mini.sh
set -euo pipefail

MAC_MINI="${MAC_MINI:-ad@100.111.217.54}"
DEST="${MAC_MINI_DIR:-/Users/ad/mac-crawler}"
# Pair mapping: local_file:remote_relative_path
ITEMS=(
  "scripts/ingest_monthly_from_raw.py:scripts/ingest_monthly_from_raw.py"
  # SKU FBM-monthly: ingest_monthly_from_raw.py import các module này
  "scripts/fbm_monthly_engine.py:scripts/fbm_monthly_engine.py"
  "scripts/fbm_monthly_raw.py:scripts/fbm_monthly_raw.py"
  "scripts/fbm_monthly_db.py:scripts/fbm_monthly_db.py"
  "mac-crawler/monthly_crawler.ts:monthly_crawler.ts"
  "mac-crawler/run_accounting_monthly.sh:run_accounting_monthly.sh"
  # Crawler kế toán ngày 16h10 (gồm tải kèm tồn FBA/AWD real time)
  "mac-crawler/accounting_crawler.ts:accounting_crawler.ts"
  # accounting_crawler.ts + monthly_crawler.ts import file này (trang Portfolios giao diện mới của Amazon Ads) — phải chép cùng lúc
  "mac-crawler/ads_portfolios_new_ui.ts:ads_portfolios_new_ui.ts"
  "mac-crawler/accounting_job_worker.ts:accounting_job_worker.ts"
  # Tồn FBA (Inventory Ledger): thứ 2 hằng tuần + ngày 4 chốt cuối tháng; file rỗng/sai ngày thì thử lại, không nạp
  "mac-crawler/inventory_crawler.ts:inventory_crawler.ts"
  # Tồn AWD (AWD Inventory Ledger): thứ 4 hằng tuần + ngày 4 chốt cuối tháng, ngày 5–6 tải bù store còn thiếu
  "mac-crawler/awd_inventory_crawler.ts:awd_inventory_crawler.ts"
  "mac-crawler/run_inventory_weekly.sh:run_inventory_weekly.sh"
  "mac-crawler/run_awd_weekly.sh:run_awd_weekly.sh"
  # Đổi lịch phải nạp lại trên Mac mini: bash install_inventory_service.sh && bash install_awd_service.sh
  "mac-crawler/install_inventory_service.sh:install_inventory_service.sh"
  "mac-crawler/install_awd_service.sh:install_awd_service.sh"
  # Khoá theo trình duyệt store: crawler tồn FBA/AWD/kế toán/tháng chờ nhau, không đá trình duyệt nhau (04/12/2026)
  "mac-crawler/adspower_profile_lock.ts:adspower_profile_lock.ts"
  # Bulk Upload + crawl PPC (remote_worker) cũng giữ khoá profile — 10/12/2026 Bulk Upload đóng mất trình duyệt crawler
  # kế toán LIMIMA. Đổi các file này phải khởi động lại worker trên Mac mini (launchctl kickstart) khi worker rảnh.
  "mac-crawler/crawler.ts:crawler.ts"
  "mac-crawler/bulk_uploader.ts:bulk_uploader.ts"
  "mac-crawler/remote_worker.ts:remote_worker.ts"
  # Cuối pipeline kế toán ngày: gọi /api/accounting/financials/report-daily/after-crawl gửi Báo cáo KPI ngày
  "mac-crawler/run_accounting_daily.sh:run_accounting_daily.sh"
  # Crawler lệch kho (thứ 2, 2h): phân loại lô + tính chi tiết theo SKU cho lô 1 SKU
  "mac-crawler/get_discrepancy_shipments.py:get_discrepancy_shipments.py"
  "mac-crawler/shipment_discrepancy_crawler.ts:shipment_discrepancy_crawler.ts"
  "mac-crawler/save_discrepancy_items.py:save_discrepancy_items.py"
  "mac-crawler/run_shipment_discrepancy_daily.sh:run_shipment_discrepancy_daily.sh"
  # Lịch chạy (đổi lịch phải nạp lại: bash install_shipment_discrepancy_service.sh trên Mac mini)
  "mac-crawler/com.amazon.shipment.discrepancy.plist:com.amazon.shipment.discrepancy.plist"
  "mac-crawler/install_shipment_discrepancy_service.sh:install_shipment_discrepancy_service.sh"
  # Module gửi Telegram dùng chung (mẫu tin ngắn + báo lỗi từng store): MỌI crawler import file này — phải chép cùng lúc
  "mac-crawler/telegram.ts:telegram.ts"
  # Báo cáo tiền về (thứ 2): báo Telegram từng store xong/lỗi
  "mac-crawler/disbursements_crawler.ts:disbursements_crawler.ts"
  # Brand asset (video SB05): chạy kèm crawl PPC 12:00 (trong crawler.ts, tắt bằng BRAND_ASSET_WITH_CRAWL=0); brand_asset_crawler.ts + run_brand_assets_daily.sh chỉ để chạy tay / tải bù (--store=TÊN)
  "mac-crawler/brand_asset_crawler.ts:brand_asset_crawler.ts"
  "mac-crawler/run_brand_assets_daily.sh:run_brand_assets_daily.sh"
  "mac-crawler/install_brand_asset_service.sh:install_brand_asset_service.sh"
  # Tự thay cookie Helium 10 khi hết hạn (link ở Google Sheet, tải bằng Chrome trên Mac mini; lỗi báo Telegram kèm nút Thử lại).
  # Đổi xong phải nạp lại trên Mac mini: bash install_h10_cookie_service.sh
  "mac-crawler/h10_cookie_core.ts:h10_cookie_core.ts"
  "mac-crawler/h10_cookie_sync.ts:h10_cookie_sync.ts"
  "mac-crawler/start_h10_cookie_service.sh:start_h10_cookie_service.sh"
  "mac-crawler/install_h10_cookie_service.sh:install_h10_cookie_service.sh"
  "mac-crawler/uninstall_h10_cookie_service.sh:uninstall_h10_cookie_service.sh"
)

cd "$(dirname "$0")/.."
for ITEM in "${ITEMS[@]}"; do
  LOCAL="${ITEM%%:*}"
  REMOTE="${ITEM##*:}"
  ssh -o StrictHostKeyChecking=accept-new "$MAC_MINI" \
    "mkdir -p '$DEST/$(dirname "$REMOTE")' && cp '$DEST/$REMOTE' '$DEST/$REMOTE.bak-$(date +%Y%m%d-%H%M%S)' 2>/dev/null || true"
  scp "$LOCAL" "$MAC_MINI:$DEST/$REMOTE"
  ssh "$MAC_MINI" "cmp -s /dev/stdin '$DEST/$REMOTE'" < "$LOCAL"
  echo "✅ Mac mini đã có $REMOTE (từ $LOCAL) bản $(git log -1 --format=%h -- "$LOCAL" 2>/dev/null || echo 'mới nhất')"
done

# Worker PPC (com.amazon.ppc.worker) chạy từ thư mục RIÊNG /Users/ad/AmazonPpcCrawler (start_worker.sh), không phải mac-crawler.
# remote_worker.ts + telegram.ts phải chép cả vào đó, nếu không đợt crawl PPC vẫn chạy bản cũ (và bản cũ thiếu hàm telegram mới).
# Đổi xong phải khởi động lại worker khi nó rảnh: launchctl kickstart -k gui/$(id -u)/com.amazon.ppc.worker
PPC_DIR="${MAC_MINI_PPC_DIR:-/Users/ad/AmazonPpcCrawler}"
for FILE in remote_worker.ts telegram.ts; do
  ssh -o StrictHostKeyChecking=accept-new "$MAC_MINI" "cp '$PPC_DIR/$FILE' '$PPC_DIR/$FILE.bak-$(date +%Y%m%d-%H%M%S)' 2>/dev/null || true"
  scp "mac-crawler/$FILE" "$MAC_MINI:$PPC_DIR/$FILE"
  ssh "$MAC_MINI" "cmp -s /dev/stdin '$PPC_DIR/$FILE'" < "mac-crawler/$FILE"
  echo "✅ Worker PPC ($PPC_DIR) đã có $FILE"
done
