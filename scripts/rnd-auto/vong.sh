#!/bin/bash
# Một vòng: mỗi store một đợt, nhóm cặp có bằng chứng tốt lấy hết trước, ý mới gửi lên app. Sau mỗi store ghi lại bảng tiến độ.
#   bash scripts/rnd-auto/vong.sh 2 [PID]     PID: đợi tiến trình này (vòng trước) xong rồi mới bắt đầu
# Đứt giữa chừng thì gõ lại đúng lệnh: store đã xong vòng này được bỏ qua, đợt dở được làm tiếp.
cd "$(dirname "$0")/../.." || exit 1
VONG="${1:?Cần số vòng}"; [[ "$VONG" =~ ^[0-9]+$ ]] || { echo "Số vòng không hợp lệ."; exit 1; }
for p in "$HOME/.local/bin" "$HOME/.local/nodejs24/bin" /opt/homebrew/bin; do [ -d "$p" ] && PATH="$PATH:$p"; done; export PATH
NK=output/rnd-store/_nhat-ky; mkdir -p "$NK"
if [ -n "${2:-}" ]; then echo "$(date '+%d/%m %H:%M') đợi tiến trình $2 xong"; while kill -0 "$2" 2>/dev/null; do sleep 30; done; fi
export RND_TOT_TRUOC=1 RND_AUTO_CHO=999
for s in LIMIMA EKASPEEK BOZSPACER WARMSTOREY FASTPEACE-FBA FASTPEACE-FBM MALFIRST; do
  X="$NK/vong$VONG-$s.xong"
  [ ! -f "$X" ] || { echo "$s đã xong vòng $VONG"; continue; }
  # 2h–5h server dọn dữ liệu PPC
  while H=$((10#$(date +%H))); [ "$H" -ge 2 ] && [ "$H" -lt 5 ]; do sleep 60; done
  if bash scripts/rnd-auto/dem.sh --store="$s" --gui; then touch "$X"; echo "== $s XONG VÒNG $VONG, $(date '+%d/%m %H:%M')"; else echo "(!) $s chưa xong vòng $VONG, $(date '+%d/%m %H:%M')"; fi
  node scripts/rnd-auto/tien-do.mjs >/dev/null || echo "(!) Chưa ghi được bảng tiến độ."
done
echo "$(date '+%d/%m %H:%M') HẾT VÒNG $VONG"
