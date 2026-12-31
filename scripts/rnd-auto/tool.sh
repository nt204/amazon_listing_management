#!/bin/bash
# Cửa duy nhất để Claude chạy tự động gọi tool R&D: khoá cứng store và bản nháp, chỉ mở các lệnh đọc và lệnh ghi nháp.
#   bash scripts/rnd-auto/tool.sh <lệnh> --cờ=…      (RND_AUTO_STORE, RND_AUTO_BAN do run.sh đặt)
set -u
cd "$(dirname "$0")/../.."
: "${RND_AUTO_STORE:?chạy qua scripts/rnd-auto/run.sh}" "${RND_AUTO_BAN:?chạy qua scripts/rnd-auto/run.sh}"
CMD="${1:-}"; shift || true
for a in "$@"; do
  case "$a" in
    --store=*|--ban=*|--moi) echo "Không cần cờ $a: store và bản nháp đã khoá sẵn."; exit 1;;
    --magnet*) echo "Tra lượt Helium 10 mới tốn lượt của tài khoản, lượt chạy tự động không dùng."; exit 1;;
    --file=*)
      F="${a#--file=}"
      case "$F" in *..*) echo "Đường dẫn không hợp lệ."; exit 1;; "output/rnd-store/$RND_AUTO_STORE/$RND_AUTO_BAN/"*|"$PWD/output/rnd-store/$RND_AUTO_STORE/$RND_AUTO_BAN/"*) ;; *) echo "File phải nằm trong output/rnd-store/$RND_AUTO_STORE/$RND_AUTO_BAN/"; exit 1;; esac;;
  esac
done
STORE=(--store="$RND_AUTO_STORE"); BAN=(--ban="$RND_AUTO_BAN")
case "$CMD" in
  pairs|products|images|own-kw|ra-don|nhip|ton|y-kien) exec bash scripts/rnd-store.sh "$CMD" "${STORE[@]}" "$@" </dev/null;;
  con-lai|xem-cap|danh-dau|save|soat) exec bash scripts/rnd-store.sh "$CMD" "${STORE[@]}" "${BAN[@]}" "$@" </dev/null;;
  market|soi|khen-che) exec bash scripts/rnd-store.sh "$CMD" "${STORE[@]}" "$@" </dev/null;;
  kw|khe|trang1|sv) exec bash scripts/rnd-store.sh "$CMD" "$@" </dev/null;;
  phoi) [ $# -eq 0 ] || { echo "Lệnh phoi ở đây chỉ để đọc."; exit 1; }; exec bash scripts/rnd-store.sh phoi </dev/null;;
  *) echo "Lệnh \"$CMD\" không mở cho lượt chạy tự động. Dùng được: pairs products images own-kw ra-don nhip ton y-kien con-lai xem-cap danh-dau save soat market kw khe trang1 soi khen-che sv phoi"; exit 1;;
esac
