#!/usr/bin/env python3
"""
Đẩy SKU mới từ nceglobal.store sang Bảng Mã của NCE HUB. Chạy trên pcmini theo cron.

Đọc CHỈ ĐỌC bảng ns_products trong ~/data/warehouse/datahub.db (gương của nceglobal.store,
datahub-nce-store.timer làm mới 2 giờ một lần) rồi gọi
  POST /api/accounting/inventory/sku-master/sync

Chỉ đẩy thẻ có đủ SKU + store và đã tới bước đi hàng FBA (READY_LISTS).
File state giữ danh sách thẻ cũ lúc --init, các thẻ này không gửi. Thẻ mới được gửi lại mỗi lượt để điền bù
thông tin bổ sung sau; server chỉ điền ô trống nên gửi lại không ghi đè gì.

  h10_push_sku_master.py --init      # lần đầu: đánh dấu mọi thẻ đang có là thẻ cũ, không gửi gì
  h10_push_sku_master.py --dry-run   # xem sẽ thêm SKU nào, không ghi gì
  h10_push_sku_master.py --dry-run --all   # như trên, tính cả thẻ cũ đã đánh dấu
  h10_push_sku_master.py             # gửi thật (cron)

Biến môi trường (đọc thêm từ file .env cạnh script):
  NCE_SYNC_URL, NCE_SYNC_API_KEY (khớp SKU_MASTER_SYNC_API_KEY trên server)
  CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET (nếu domain nằm sau Cloudflare Access)
  DATAHUB_DB, NCE_SYNC_STATE (tùy chọn)
"""

import argparse
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
BATCH_SIZE = 500

SITE_URL = "https://nceglobal.store"

# Tên store trên nceglobal.store khác tên trên NCE HUB
STORE_ALIAS = {"BOSPACE": "BOZSPACER"}

# Cột Trello của sản phẩm đã chốt đi hàng FBA. Ý tưởng, đang duyệt, FBM, TikTok, Etsy không đẩy.
READY_LISTS = {
    "DONE-FBA",
    "ĐI HÀNG FBA",
    "ĐI HÀNG FBA TRONG THÁNG",
    "ĐI HÀNG FULL MOCKUP",
    "ĐÃ ĐI HÀNG",
    "ĐÃ UPMOCKUP",
}

# Loại sản phẩm lấy từ product_base; cột product_type bên nguồn đang chứa tên team.
# Không gửi tháng listing: fba_date bên nguồn là tháng xong thẻ, hay lệch tháng listing trên Bảng Mã.
SQL = """
SELECT id AS external_id, trello_id, TRIM(sku) AS sku, UPPER(TRIM(store)) AS store_name, current_list,
       asin, fnsku, product_base AS product_type, niche, event, trang_thai, loai_fba_fbm,
       pic_idea, pic_mkt, design_pic, mockup_url, amazon_fee, referal_pct, basecost,
       created_at, updated_at
FROM ns_products
WHERE TRIM(COALESCE(sku, '')) != '' AND TRIM(COALESCE(store, '')) != ''
ORDER BY id
"""


def load_env():
    path = os.path.join(HERE, ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("\"'"))


def fetch_ready():
    db = os.path.expanduser(os.environ.get("DATAHUB_DB", "~/data/warehouse/datahub.db"))
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=30)
    conn.row_factory = sqlite3.Row
    try:
        rows = [dict(r) for r in conn.execute(SQL)]
    finally:
        conn.close()
    out = []
    for r in rows:
        if " ".join((r.pop("current_list") or "").upper().split()) not in READY_LISTS:
            continue
        r["store_name"] = STORE_ALIAS.get(r["store_name"], r["store_name"])
        if (r["mockup_url"] or "").startswith("/"):
            r["mockup_url"] = SITE_URL + r["mockup_url"]
        out.append(r)
    return out


def key_of(item):
    return f"{item['external_id']}|{item['sku'].upper()}|{item['store_name']}"


def payload_of(item):
    # created_at bỏ ra để server không suy tháng listing từ ngày tạo thẻ
    return {k: v for k, v in item.items() if k != "created_at" and v not in (None, "")}


def post(items, dry_run):
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "nce-sku-sync/1.0",
        "x-api-key": os.environ["NCE_SYNC_API_KEY"],
    }
    if os.environ.get("CF_ACCESS_CLIENT_ID"):
        headers["CF-Access-Client-Id"] = os.environ["CF_ACCESS_CLIENT_ID"]
        headers["CF-Access-Client-Secret"] = os.environ.get("CF_ACCESS_CLIENT_SECRET", "")
    body = {
        "mode": "fill_empty",
        "source": "nceglobal.store",
        "dry_run": dry_run,
        "items": [payload_of(i) for i in items],
    }
    req = urllib.request.Request(
        os.environ["NCE_SYNC_URL"], data=json.dumps(body, ensure_ascii=False).encode("utf-8"), headers=headers, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')[:300]}") from exc


def save_state(path, seen):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(sorted(seen), f, ensure_ascii=False)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--init", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--all", action="store_true", help="tính cả thẻ đã đánh dấu (chỉ dùng với --dry-run)")
    args = ap.parse_args()
    if args.all and not args.dry_run:
        ap.error("--all chỉ dùng cùng --dry-run")

    load_env()
    state = os.path.expanduser(os.environ.get("NCE_SYNC_STATE", os.path.join(HERE, "sku_sync_state.json")))
    ready = fetch_ready()

    if args.init:
        if os.path.exists(state):
            sys.exit(f"Đã có {state}, không ghi đè.")
        save_state(state, {key_of(i) for i in ready})
        print(f"Đã đánh dấu {len(ready)} thẻ cũ.")
        return

    if not os.environ.get("NCE_SYNC_URL") or not os.environ.get("NCE_SYNC_API_KEY"):
        sys.exit("Thiếu NCE_SYNC_URL hoặc NCE_SYNC_API_KEY")
    if not os.path.exists(state) and not args.dry_run:
        sys.exit("Chưa có file state. Chạy --init trước để không đẩy toàn bộ thẻ cũ.")

    seen = set()
    if os.path.exists(state):
        with open(state, encoding="utf-8") as f:
            seen = set(json.load(f))
    items = [i for i in ready if args.all or key_of(i) not in seen]
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    if not items:
        print(stamp, "không có SKU mới")
        return

    for n in range(0, len(items), BATCH_SIZE):
        batch = items[n : n + BATCH_SIZE]
        res = post(batch, args.dry_run)
        print(stamp, json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
