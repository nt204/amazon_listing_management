#!/bin/bash
# Lượt mỗi tối: tải số thị trường mới, rồi chạy lần lượt mấy store lâu chưa chạy nhất (store đang dở đợt thì đi trước).
#   bash scripts/rnd-auto/dem.sh [--so=2] [--gui] [--xem]      --xem: chỉ in store sẽ chạy, không chạy gì
#   RND_AUTO_STORES="MALFIRST LIMIMA …" đổi danh sách store. Lịch mẫu: scripts/rnd-auto/lich.plist
set -uo pipefail
cd "$(dirname "$0")/../.."
STORES="${RND_AUTO_STORES:-MALFIRST LIMIMA BOZSPACER WARMSTOREY EKASPEEK FASTPEACE}"
SO=2; GUI=(); XEM=
for a in "$@"; do case "$a" in --so=*) SO="${a#*=}";; --gui) GUI=(--gui);; --xem) XEM=1;; *) echo "Không hiểu cờ $a"; exit 1;; esac; done
[[ "$SO" =~ ^[1-9]$ ]] || { echo "--so là số store, từ 1 tới 9."; exit 1; }
for p in "$HOME/.local/bin" "$HOME/.local/nodejs24/bin" /opt/homebrew/bin; do [ -d "$p" ] && PATH="$PATH:$p"; done; export PATH

# "0 <giờ chạy gần nhất>" = đang dở đợt, "1 …" = bắt đầu đợt mới; chưa chạy bao giờ thì giờ là 0
CHON="$(for s in $STORES; do
  D="output/rnd-store/$s/dem"; DO=1; [ -f "$D/dot.json" ] && DO=0
  LAST="$(ls -t "$D"/chay-*.jsonl "$D"/xong/chay-*.jsonl 2>/dev/null | head -1)"
  echo "$DO $([ -n "$LAST" ] && stat -f %m "$LAST" || echo 0) $s"
done | sort -s -k1,1n -k2,2n | head -n "$SO" | awk '{print $3}')"
echo "$(date '+%d/%m %H:%M') tối nay: $(echo $CHON)"
[ -z "$XEM" ] || exit 0

# Giữ máy thức tới khi xong (máy bàn để ngủ sau vài phút)
command -v caffeinate >/dev/null && caffeinate -i -w $$ &
bash scripts/rnd-store.sh sync </dev/null || echo "(!) Không tải được số thị trường mới, dùng số đang có trên máy."
XAU=0
for s in $CHON; do
  # Hai store này có bản đang dùng nằm ở thư mục nhap-2812, chỉ cần cho lần mở bản đầu tiên
  TU=(); [ -d "output/rnd-store/$s/nhap-2812" ] && TU=(--tu=nhap-2812)
  echo "== $s"
  bash scripts/rnd-auto/run.sh "$s" --ban=dem --quet ${TU[@]+"${TU[@]}"} ${GUI[@]+"${GUI[@]}"} || { echo "(!) $s chưa xong, tối sau làm tiếp."; XAU=1; }
done
echo "$(date '+%d/%m %H:%M') xong lượt tối"
exit $XAU
