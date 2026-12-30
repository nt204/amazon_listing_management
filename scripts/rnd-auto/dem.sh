#!/bin/bash
# Lượt tối theo team: thứ Ba FBA 1, thứ Năm FBA 2, thứ Bảy FBA 3. Ngày khác thì không làm gì.
#   bash scripts/rnd-auto/dem.sh [--team=1|2|3] [--gui] [--xem]
#   --team  chạy team này ngay, không xét thứ và giờ      --gui  gửi bản nháp lên app chờ duyệt      --xem  chỉ in store sẽ chạy
#   Đổi team của store thì sửa hàm cua_team dưới đây. Lịch mẫu: scripts/rnd-auto/lich.plist
#   RND_AUTO_USD (mức dừng mỗi store, mặc định 6), RND_AUTO_CAP (số cặp mỗi store, mặc định 120), RND_AUTO_CHO (quá số ý chờ duyệt này thì bỏ qua store, mặc định 20)
set -uo pipefail
cd "$(dirname "$0")/../.."
cua_team() { case "$1" in 1) echo "BOZSPACER WARMSTOREY";; 2) echo "LIMIMA FASTPEACE";; 3) echo "MALFIRST EKASPEEK";; esac; }
TEAM=; GUI=; XEM=
for a in "$@"; do case "$a" in --team=[1-3]) TEAM="${a#*=}";; --gui) GUI=1;; --xem) XEM=1;; *) echo "Không hiểu cờ $a"; exit 1;; esac; done
for p in "$HOME/.local/bin" "$HOME/.local/nodejs24/bin" /opt/homebrew/bin; do [ -d "$p" ] && PATH="$PATH:$p"; done; export PATH
export RND_AUTO_USD="${RND_AUTO_USD:-6}"
gio() { echo "$((10#${RND_AUTO_GIO:-$(date +%H)}))"; }   # RND_AUTO_GIO, RND_AUTO_THU: chỉ để thử

TAY=$TEAM
if [ -z "$TEAM" ]; then
  # Quá nửa đêm vẫn tính là lượt của tối hôm trước
  THU="${RND_AUTO_THU:-$(if [ "$(gio)" -lt 2 ]; then date -v-1d +%u; else date +%u; fi)}"
  case "$THU" in 2) TEAM=1;; 4) TEAM=2;; 6) TEAM=3;; *) echo "$(date '+%d/%m %H:%M') tối nay không có lịch."; exit 0;; esac
  # Máy ngủ lúc 22:05 thì macOS chạy bù khi máy thức: không chạy bù vào giờ làm việc
  [ "$(gio)" -ge 22 ] || [ "$(gio)" -lt 2 ] || { echo "$(date '+%d/%m %H:%M') lỡ lượt tối của FBA $TEAM (máy ngủ?). Chạy bù: bash scripts/rnd-auto/dem.sh --team=$TEAM --gui"; exit 1; }
fi
CHON="$(cua_team "$TEAM")"
echo "$(date '+%d/%m %H:%M') FBA $TEAM: $CHON"
[ -z "$XEM" ] || exit 0

# Giữ máy thức tới khi xong (máy bàn để ngủ sau vài phút)
command -v caffeinate >/dev/null && caffeinate -i -w $$ &
bash scripts/rnd-store.sh sync </dev/null || echo "(!) Không tải được số thị trường mới, dùng số đang có trên máy."
XAU=0
for s in $CHON; do
  echo "== $s"
  T() { bash scripts/rnd-store.sh "$@" --store="$s" </dev/null; }
  # 2h–5h server dọn dữ liệu PPC: đợi tới 5h. Store trước phải chờ hạn mức nên đã tới giờ làm việc thì để lượt sau
  if [ -z "$TAY" ]; then
    while [ "$(gio)" -ge 2 ] && [ "$(gio)" -lt 5 ]; do sleep 60; done
    if [ "$(gio)" -ge 7 ] && [ "$(gio)" -lt 22 ]; then echo "(!) Đã tới giờ làm việc, để $s sang lượt sau."; XAU=1; continue; fi
  fi
  CHO="$(T cho-duyet | sed -nE 's/.*: ([0-9]+) ý chờ duyệt$/\1/p')"
  [ -n "$CHO" ] || { echo "(!) Không đọc được số ý chờ duyệt của $s, bỏ qua."; XAU=1; continue; }
  if [ "$CHO" -gt "${RND_AUTO_CHO:-20}" ]; then echo "$s còn $CHO ý chưa duyệt, bỏ qua tối nay."; continue; fi
  D="output/rnd-store/$s/dem"
  T dua-lich-su || echo "(!) Không chép được lịch sử cũ của máy này, chạy tiếp với lịch sử trên server."
  # Lượt trước gửi nháp lúc Helium 10 hết phiên thì chụp bù biểu đồ
  [ ! -d "$D/xong" ] || [ -f "$D/app.json" ] || T chup --ban=dem || echo "(!) Chưa chụp bù được biểu đồ lượt trước của $s."
  # Lần mở bản đầu tiên: theo cách xếp kiểu ngách của đợt gửi nháp gần nhất, chưa có thì bản nhap-2812, rồi mới tới bản gốc của store
  TU=(); CU="$(ls -t "output/rnd-store/$s"/*/xong/ideas.json "output/rnd-store/$s/nhap-2812/ideas.json" 2>/dev/null | head -1)"
  if [ -n "$CU" ]; then CU="${CU#output/rnd-store/$s/}"; TU=(--tu="${CU%/ideas.json}"); fi
  # Quét để biết từ nào còn thiếu lượt tìm rồi tra (không tốn lượt Magnet); run.sh quét lại với số mới tra
  if T mo-ban --ban=dem ${TU[@]+"${TU[@]}"} && T quet --ban=dem >/dev/null; then T tra-thieu || echo "(!) Không tra được từ còn thiếu của $s, chạy với số đang có."; fi
  bash scripts/rnd-auto/run.sh "$s" --ban=dem --quet --cap="${RND_AUTO_CAP:-120}" ${TU[@]+"${TU[@]}"} || { echo "(!) $s chưa xong, lượt sau làm tiếp."; XAU=1; continue; }
  [ -n "$GUI" ] || continue
  # chup trước nhap: nhap cất bản đã lưu đi. Thiếu biểu đồ vẫn gửi ý, lượt sau chụp bù
  T soat --ban=dem || { echo "(!) $s còn mâu thuẫn, chưa gửi bản nháp."; XAU=1; continue; }
  T chup --ban=dem || { echo "(!) $s chưa có đủ biểu đồ Helium 10, lượt sau chụp bù."; XAU=1; }
  T nhap --ban=dem || { echo "(!) $s chưa gửi được bản nháp."; XAU=1; }
done
echo "$(date '+%d/%m %H:%M') xong lượt tối"
exit $XAU
