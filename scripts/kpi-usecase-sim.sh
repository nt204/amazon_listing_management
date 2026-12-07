#!/usr/bin/env bash
# Giả lập quy trình KPI hằng tháng (đánh giá SKU → lập kế hoạch → sửa Bảng mã) trên dữ liệu thật, trong DB riêng
# kpi_sim của Postgres Docker trên máy Mac. KHÔNG ghi gì vào production hay DB local listing_desk; xong thì xoá kpi_sim.
#
# Dùng:
#   bash scripts/kpi-usecase-sim.sh            # dữ liệu từ DB local (listing_desk)
#   bash scripts/kpi-usecase-sim.sh --prod     # Bảng mã + mục tiêu + kết quả tháng mới nhất lấy từ production (chỉ đọc ~40 MB
#                                              # bảng nhỏ, không đọc bảng đơn hàng / facts)
#   KPI_SIM_PLAN=2026-12 bash scripts/kpi-usecase-sim.sh --prod   # chọn tháng lập kế hoạch (mặc định tháng hiện tại)
#   ... --keep                                 # giữ lại kpi_sim để soi thêm
set -euo pipefail
cd "$(dirname "$0")/.."

CONTAINER=amazon-listing-db-1
SERVER="${DEPLOY_SERVER:-root@167.233.26.87}"
FROM_PROD=0; KEEP=0
for a in "$@"; do
  case "$a" in
    --prod) FROM_PROD=1 ;;
    --keep) KEEP=1 ;;
    *) echo "Tham số lạ: $a"; exit 2 ;;
  esac
done
SMALL_TABLES="accounting_kpi_targets accounting_kpi_team_targets accounting_sku_master accounting_kpi_sku_history \
accounting_kpi_fbm_month_targets accounting_monthly_store_summary accounting_sku_monthly accounting_monthly_base_cost"

in_db() { docker exec -i "$CONTAINER" sh -c "psql -U \"\$POSTGRES_USER\" -d $1 -q $2"; }

echo "▶ Dựng DB kpi_sim từ listing_desk (bảng kế toán)…"
docker exec "$CONTAINER" sh -c 'dropdb -U "$POSTGRES_USER" --if-exists kpi_sim && createdb -U "$POSTGRES_USER" kpi_sim'
# Trigger / khoá ngoại sang bảng ngoài phạm vi bị bỏ (báo lỗi khi tạo) — không ảnh hưởng tính KPI, lại tránh tác vụ phụ
docker exec "$CONTAINER" sh -c 'pg_dump -U "$POSTGRES_USER" -d listing_desk --no-owner --no-privileges \
  -t "accounting_*" -t stores -t app_settings -t schema_migrations' | in_db kpi_sim "" >/dev/null 2>&1 || true

if [ "$FROM_PROD" = 1 ]; then
  echo "▶ Lấy Bảng mã / mục tiêu / kết quả tháng từ production (chỉ đọc)…"
  args=""; for t in $SMALL_TABLES; do args="$args -t $t"; done
  dump=$(mktemp)
  ssh "$SERVER" "docker exec amazon-listing-db-1 sh -c 'PGOPTIONS=\"-c statement_timeout=120s\" pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" --data-only --no-owner $args'" > "$dump"
  {
    echo "BEGIN; SET session_replication_role = replica;"
    for t in $SMALL_TABLES; do echo "DELETE FROM $t;"; done
    grep -v "^SELECT pg_catalog.set_config\|^SET \|transaction_timeout" "$dump"
    echo "COMMIT;"
  } | in_db kpi_sim "-v ON_ERROR_STOP=1"
  rm -f "$dump"
fi

URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2- | tr -d '"' | sed -E 's#/[^/?]+(\?|$)#/kpi_sim\1#')
set +e
DATABASE_URL="$URL" node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/kpi-usecase-sim.ts
code=$?
set -e
if [ "$KEEP" = 1 ]; then echo "(giữ DB kpi_sim)"; else docker exec "$CONTAINER" sh -c 'dropdb -U "$POSTGRES_USER" kpi_sim'; fi
exit $code
