#!/usr/bin/env python3
"""
Script độc lập chạy trên pcmini (h10-dashboard) — KHÔNG sửa code own_catalog.py.
Đọc CHỈ ĐỌC (?mode=ro) từ ~/data/warehouse/datahub.db (bảng ns_products) và đẩy
lên API của hệ thống Amazon Listing Management:
  POST /api/accounting/inventory/sku-master/sync

Biến môi trường:
  DATAHUB_DB          (mặc định ~/data/warehouse/datahub.db)
  NCE_SYNC_URL        (vd: https://<domain>/api/accounting/inventory/sku-master/sync)
  NCE_SYNC_API_KEY    (khớp với SKU_MASTER_SYNC_API_KEY trên server)
  NCE_DEFAULT_STORE   (tên hoặc UUID store mặc định nếu brand không khớp tên store)
  NCE_BRAND_MAP_JSON  (tùy chọn, vd: '{"BrandA":"Fastpeace"}')
  NCE_SYNC_MODE       (fill_empty | update_non_empty, mặc định fill_empty)
"""

import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request

DB_PATH = os.path.expanduser(os.environ.get("DATAHUB_DB", "~/data/warehouse/datahub.db"))
SYNC_URL = os.environ.get("NCE_SYNC_URL", "").strip()
API_KEY = os.environ.get("NCE_SYNC_API_KEY", "").strip()
DEFAULT_STORE = os.environ.get("NCE_DEFAULT_STORE", "").strip()
SYNC_MODE = os.environ.get("NCE_SYNC_MODE", "fill_empty").strip() or "fill_empty"
BATCH_SIZE = 500


def load_brand_map():
    raw = os.environ.get("NCE_BRAND_MAP_JSON", "").strip()
    if not raw:
        return {}
    return json.loads(raw)


def fetch_ns_products(since=None):
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=30)
    conn.row_factory = sqlite3.Row
    try:
        if since:
            rows = conn.execute(
                """
                SELECT id AS external_id, trello_id, sku, asin, fnsku, brand, product_type,
                       niche, event, trang_thai, tinh_trang, loai_fba_fbm, pic_idea,
                       design_pic, mockup_url, amazon_fee, referal_pct, basecost,
                       fba_date, created_at, updated_at
                FROM ns_products
                WHERE sku IS NOT NULL AND TRIM(sku) != ''
                  AND (updated_at >= ? OR created_at >= ?)
                ORDER BY id ASC
                """,
                (since, since),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id AS external_id, trello_id, sku, asin, fnsku, brand, product_type,
                       niche, event, trang_thai, tinh_trang, loai_fba_fbm, pic_idea,
                       design_pic, mockup_url, amazon_fee, referal_pct, basecost,
                       fba_date, created_at, updated_at
                FROM ns_products
                WHERE sku IS NOT NULL AND TRIM(sku) != ''
                ORDER BY id ASC
                """
            ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def post_batch(items, brand_map):
    payload = {
        "mode": SYNC_MODE,
        "source": "h10-dashboard:ns_products",
        "items": items,
    }
    if DEFAULT_STORE:
        if len(DEFAULT_STORE) == 36 and "-" in DEFAULT_STORE:
            payload["default_store_id"] = DEFAULT_STORE
        else:
            payload["default_store_name"] = DEFAULT_STORE
    if brand_map:
        payload["brand_store_map"] = brand_map

    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        SYNC_URL,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "x-api-key": API_KEY,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {body[:500]}") from exc


def main():
    if not SYNC_URL or not API_KEY:
        print("Thiếu NCE_SYNC_URL hoặc NCE_SYNC_API_KEY", file=sys.stderr)
        sys.exit(1)

    since = sys.argv[1] if len(sys.argv) > 1 else None
    items = fetch_ns_products(since=since)
    if not items:
        print("Không có SKU nào để đồng bộ.")
        return

    brand_map = load_brand_map()
    totals = {"inserted": 0, "updated": 0, "unchanged": 0, "skipped": 0}

    for i in range(0, len(items), BATCH_SIZE):
        batch = items[i : i + BATCH_SIZE]
        res = post_batch(batch, brand_map)
        totals["inserted"] += res.get("inserted", 0)
        totals["updated"] += res.get("updated", 0)
        totals["unchanged"] += res.get("unchanged", 0)
        totals["skipped"] += len(res.get("skipped", []))

    print(json.dumps({"ok": True, "total_sent": len(items), **totals}, ensure_ascii=False))


if __name__ == "__main__":
    main()

