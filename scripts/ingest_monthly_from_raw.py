#!/usr/bin/env python3
"""
ingest_monthly_from_raw.py
Production Monthly Accounting Pipeline:
Reads directly from raw crawler downloads (CSV/TSV), calculates complete P&L per SKU and Store,
and upserts into PostgreSQL tables: accounting_sku_monthly and accounting_monthly_store_summary.

Safety & Cleanliness:
- Strict SKU mapping (no garbage SKUs from portfolio names like GROUP, RESERVE, RUNNING).
- Month-lagged Storage Fee: Period M reads file 14 with month_of_charge = M-1 (from previous month downloads or fallback).
- Protection lock: will not overwrite existing finalized month unless --force is specified.
- ROI is stored as negative ratio matching Excel Row 2 formula (=iferror(U2/H2,"")).
"""

import os
import sys
import csv
import re
import argparse
import datetime
import json
import glob
import time
import psycopg2
from psycopg2.extras import execute_values, execute_batch
from collections import defaultdict
from decimal import Decimal

DEFAULT_DB_URL = "postgresql://listing_desk:listing_desk@localhost:2412/listing_desk"
DEFAULT_DOWNLOAD_ROOT = os.path.expanduser("~/AmazonAccounting/downloads")

CURRENCY_RATES = {
    'USD': 1.0,
    'CAD': 0.738,
    'MXN': 0.056
}

# Phí chủ store (cột AE "AWD/Subscription/Disposal Fee/Phí chủ store" file TỔNG KẾT, từ tháng 9/2026):
# -IF(C1>=9, IF(E2>20000, E2*0.5%, 1000000/$AF$1), 0) — 0.5% doanh thu nếu > 20,000 USD, không thì 1,000,000 VND
OWNER_FEE_FROM = (2026, 9)
OWNER_FEE_RATE = 0.005
OWNER_FEE_REVENUE_THRESHOLD = 20000.0
OWNER_FEE_MIN_VND = 1_000_000
USD_VND_RATE = 25000.0  # ô AF1 sheet SKU-monthly

# Store mà ô AE2 (file TỔNG KẾT) không cộng phí "Service Fee / Subscription" — kế toán chốt theo đúng công thức Excel.
STORES_EXCLUDE_SUBSCRIPTION_FEE = {'FASTPEACE'}

# Giao dịch cố ý không cộng ở parse_transactions. Loại nào nằm ngoài các danh sách này sẽ được in cảnh báo khi nạp,
# để Amazon thêm loại phí mới thì biết ngay (22/12/2026: phí coupon/deal/Vine "Amazon Fees" bị bỏ sót 1.070 USD).
# - Đã lấy từ báo cáo riêng (placement, lưu kho, lưu kho dài hạn, quảng cáo):
FBA_FEES_FROM_OTHER_REPORTS = ('Inbound Placement', 'Long Term Storage', 'Long-Term Storage')
SERVICE_FEES_FROM_OTHER_REPORTS = ('Cost of Advertising', 'Refund for Advertiser', 'Inbound Placement')
# - Chuyển tiền / đối trừ, hoặc chỉ có ở đơn FBM (fbm_monthly_engine.py tính):
TRANSACTION_TYPES_NOT_IN_FBA_PNL = {
    'Transfer', 'Debt', 'Order_Retrocharge', 'Refund_Retrocharge', 'A-to-z Guarantee Claim', 'Chargeback Refund',
    'FBA Inventory Fee', 'FBA Inventory Fee - Correction', 'FBA Inventory Fee - Reversal',
}

def load_owner_fee_rules(conn):
    """
    Đọc cấu hình phí chủ store từ app_settings (nếu có), fallback về hằng số mặc định.
    Cấu hình mẫu trong DB: {"start_period": "2026-09", "revenue_threshold": 20000.0, "rate": 0.005, "fixed_vnd": 1000000.0, "usd_vnd_rate": 25000.0}
    """
    rules = {
        'from_year': OWNER_FEE_FROM[0],
        'from_month': OWNER_FEE_FROM[1],
        'rate': OWNER_FEE_RATE,
        'threshold': OWNER_FEE_REVENUE_THRESHOLD,
        'min_vnd': OWNER_FEE_MIN_VND,
        'usd_vnd_rate': USD_VND_RATE
    }
    try:
        cur = conn.cursor()
        cur.execute("SELECT value FROM app_settings WHERE key = 'accounting:store_owner_fee'")
        row = cur.fetchone()
        if row and row[0]:
            cfg = row[0] if isinstance(row[0], dict) else json.loads(row[0])
            if 'start_period' in cfg and isinstance(cfg['start_period'], str):
                p_parts = [int(x) for x in cfg['start_period'].split('-')]
                rules['from_year'] = p_parts[0]
                rules['from_month'] = p_parts[1]
            if 'rate' in cfg: rules['rate'] = float(cfg['rate'])
            if 'revenue_threshold' in cfg: rules['threshold'] = float(cfg['revenue_threshold'])
            if 'fixed_vnd' in cfg: rules['min_vnd'] = float(cfg['fixed_vnd'])
            if 'usd_vnd_rate' in cfg: rules['usd_vnd_rate'] = float(cfg['usd_vnd_rate'])
    except Exception:
        pass
    return rules

def get_db_connection():
    db_urls = [
        os.getenv("DATABASE_URL"),
        # VPS qua Tailscale (Mac mini) — IP public 167.233.26.87:2412 chỉ mở cho máy trong ALLOW_DB
        "postgresql://listing_desk:listing_desk@100.95.98.3:2412/listing_desk",
        "postgresql://listing_desk:listing_desk@167.233.26.87:2412/listing_desk",
        "postgresql://listing_desk:listing_desk@localhost:2412/listing_desk",
    ]
    for url in db_urls:
        if not url:
            continue
        try:
            conn = psycopg2.connect(url, connect_timeout=4)
            return conn
        except Exception:
            continue
    raise ConnectionError("Không thể kết nối tới cơ sở dữ liệu PostgreSQL (đã thử DATABASE_URL, Tailscale 100.95.98.3:2412, 167.233.26.87:2412, localhost:2412)")

def resolve_store(conn, store_arg):
    cur = conn.cursor()
    cur.execute("""
        SELECT id, name FROM stores 
        WHERE id::text = %s OR UPPER(name) = UPPER(%s)
        LIMIT 1;
    """, (store_arg, store_arg))
    row = cur.fetchone()
    if not row:
        raise ValueError(f"Store '{store_arg}' not found in database stores table.")
    return row[0], row[1]

def load_sku_catalog(conn, store_id):
    cur = conn.cursor()
    cur.execute("""
        SELECT sku, asin, fnsku, product_type, amazon_fee, referral_fee_pct, pic_mkt, status, mockup_url
        FROM accounting_sku_master
        WHERE store_id = %s AND deleted_at IS NULL
    """, (store_id,))
    rows = cur.fetchall()
    sku_master = {}
    asin_to_sku = {}
    fnsku_to_sku = {}
    for r in rows:
        sku = r[0].strip() if r[0] else ''
        asin = r[1].strip() if r[1] else ''
        fnsku = r[2].strip() if r[2] else ''
        if not sku:
            continue
        sku_master[sku] = {
            'sku': sku,
            'asin': asin,
            'fnsku': fnsku,
            'product_type': r[3] or '',
            'amazon_fee': float(r[4]) if r[4] is not None else 0.0,
            'referral_fee_pct': float(r[5]) if r[5] is not None else 0.15,
            'pic_mkt': r[6] or '',
            'status': r[7] or '',
            'mockup_url': r[8] or None
        }
        if asin:
            asin_to_sku[asin] = sku
        if fnsku:
            fnsku_to_sku[fnsku] = sku
    return sku_master, asin_to_sku, fnsku_to_sku

def resolve_sku(val, sku_master, fnsku_to_sku, asin_to_sku):
    """
    Truy ngược bất kỳ mã nào (SKU, FNSKU, ASIN) về SKU chuẩn trong accounting_sku_master.
    Hỗ trợ cả so khớp chính xác và không phân biệt hoa/thường.
    """
    if not val:
        return ''
    s = str(val).strip()
    if s in sku_master:
        return s
    if s in fnsku_to_sku:
        return fnsku_to_sku[s]
    if s in asin_to_sku:
        return asin_to_sku[s]
    
    # So khớp không phân biệt hoa thường
    s_upper = s.upper()
    for k in sku_master:
        if k.upper() == s_upper:
            return k
    for f, k in fnsku_to_sku.items():
        if f.upper() == s_upper:
            return k
    for a, k in asin_to_sku.items():
        if a.upper() == s_upper:
            return k
    return ''

def load_monthly_basecosts_from_db(conn, store_id, period):
    cur = conn.cursor()
    cur.execute("""
        SELECT sku, basecost_thang 
        FROM accounting_monthly_base_cost
        WHERE store_id = %s AND period = %s
    """, (store_id, period))
    rows = cur.fetchall()
    basecosts = {}
    for r in rows:
        sku = r[0].strip() if r[0] else ''
        bc = float(r[1]) if r[1] is not None else 0.0
        if sku:
            basecosts[sku] = bc
    return basecosts

def find_file(download_dir, prefix):
    if not download_dir or not os.path.exists(download_dir):
        return None
    for f in os.listdir(download_dir):
        if f.startswith(prefix) and (f.endswith('.csv') or f.endswith('.tsv')):
            return os.path.join(download_dir, f)
    return None

def parse_all_orders(orders_file, sku_master, asin_to_sku, fnsku_to_sku, basecosts, settled_order_ids):
    sku_orders = defaultdict(lambda: {
        'revenue': 0.0,
        'quantity': 0,
        'basecost': 0.0,
        'amazon_fee_unrec': 0.0,
        'tax_order': 0.0,
        'settled_count': 0,
        'unrec_count': 0
    })
    
    if not orders_file or not os.path.exists(orders_file):
        print(f"  ⚠️ Warning: AllOrders file not found: {orders_file}")
        return sku_orders

    unmapped_orders = defaultdict(lambda: {'qty': 0, 'sales': 0.0, 'orders': set()})

    with open(orders_file, 'r', encoding='utf-8', errors='replace') as f:
        reader = csv.DictReader(f, delimiter='\t')
        for row in reader:
            order_id = row.get('amazon-order-id', '').strip()
            sales_channel = row.get('sales-channel', '').strip()
            
            # Exclude removal orders
            if order_id.startswith('S01-') or sales_channel == 'Non-Amazon':
                continue
            
            status = row.get('order-status', '').strip()
            if status == 'Cancelled':
                continue
                
            raw_sku = row.get('sku', '').strip()
            asin = row.get('asin', '').strip()
            
            # Resolve SKU from SKU, FNSKU, or ASIN
            sku = resolve_sku(raw_sku, sku_master, fnsku_to_sku, asin_to_sku)
            if not sku and asin in asin_to_sku:
                sku = asin_to_sku[asin]

            raw_currency = row.get('currency', '').strip()
            currency = raw_currency or 'USD'
            fulfillment = row.get('fulfillment-channel', '').strip()
            
            try: qty = int(row.get('quantity', 0) or 0)
            except: qty = 0
            try: price = float(row.get('item-price', 0) or 0)
            except: price = 0.0
            try: shipping = float(row.get('shipping-price', 0) or 0)
            except: shipping = 0.0
            
            total = (price + shipping) if fulfillment == 'Merchant' else price
            rate = CURRENCY_RATES.get(currency, 1.0)
            sales = total * rate

            if not sku or sku not in sku_master:
                unmapped_orders[(raw_sku, asin)]['qty'] += qty
                unmapped_orders[(raw_sku, asin)]['sales'] += sales
                unmapped_orders[(raw_sku, asin)]['orders'].add(order_id)
                continue
            
            sku_info = sku_master.get(sku, {})
            std_fba_fee = sku_info.get('amazon_fee', 0.0)
            referral_pct = sku_info.get('referral_fee_pct', 0.15)
            
            bc_unit = basecosts.get(sku) or 0.0
            item_basecost = bc_unit * qty
            
            is_settled = (order_id in settled_order_ids)
            
            if is_settled:
                tax = -sales * 0.01
                unrec_fee = 0.0
                sku_orders[sku]['settled_count'] += 1
            else:
                # Sheet Basecost cột O: đơn chưa có giá (currency trống / item-price = 0) không ước tính phí
                unrec_fee = -(std_fba_fee * qty + referral_pct * sales) if (raw_currency and price != 0) else 0.0
                tax = -(sales * referral_pct * 0.10 + sales * 0.01)
                sku_orders[sku]['unrec_count'] += 1
            
            sku_orders[sku]['revenue'] += sales
            sku_orders[sku]['quantity'] += qty
            sku_orders[sku]['basecost'] += -item_basecost
            sku_orders[sku]['amazon_fee_unrec'] += unrec_fee
            sku_orders[sku]['tax_order'] += tax

    if unmapped_orders:
        print("\n🚨 [CẢNH BÁO ĐƠN HÀNG CHỨA SKU CHƯA CÓ TRONG BẢNG MÃ]:")
        for (r_sku, r_asin), info in unmapped_orders.items():
            print(f"  ⚠️ SKU '{r_sku}' (ASIN: {r_asin}) - {info['qty']} sản phẩm | Doanh thu: ${info['sales']:.2f} ({len(info['orders'])} đơn: {list(info['orders'])[:3]}...)")
        print("  -> Vui lòng bổ sung SKU trên vào bảng accounting_sku_master để ghi nhận doanh thu đầy đủ!\n")

    return sku_orders

def get_month_order_ids(orders_file):
    if not orders_file or not os.path.exists(orders_file):
        return set()
    m_ids = set()
    with open(orders_file, 'r', encoding='utf-8', errors='replace') as f:
        reader = csv.DictReader(f, delimiter='\t')
        for row in reader:
            oid = row.get('amazon-order-id', '').strip()
            sales_channel = row.get('sales-channel', '').strip()
            status = row.get('order-status', '').strip()
            if oid.startswith('S01-') or sales_channel == 'Non-Amazon':
                continue
            if status == 'Cancelled':
                continue
            m_ids.add(oid)
    return m_ids

def read_transaction_rows(trans_file):
    """Đọc DateRangeTransactions (bỏ phần ghi chú phía trên header). Trả về list dict hoặc None nếu không đọc được."""
    if not trans_file or not os.path.exists(trans_file):
        return None
    with open(trans_file, 'r', encoding='utf-8-sig', errors='replace') as f:
        lines = f.readlines()
    for i, line in enumerate(lines):
        if line.startswith('"date/time","settlement id"') or line.startswith('date/time,settlement id'):
            return list(csv.DictReader(lines[i:]))
    print(f"  ⚠️ Warning: Could not find DateRangeTransactions header in {trans_file}")
    return None

def to_float(val):
    if not val: return 0.0
    try: return float(str(val).replace(',', '').strip())
    except: return 0.0

def find_later_trans_files(download_dir, year, month, max_months=3):
    """
    File giao dịch của các tháng SAU kỳ đang tính (cùng store).
    Đơn đặt cuối tháng M thường được Amazon thanh toán ở tháng M+1 → phí thật nằm ở file tháng sau
    (Excel: cột 'Tháng (Fastpeace RP)' = tháng đặt đơn, J = SUMIFS theo tháng đặt đơn trên toàn bộ Trans Rp).
    """
    download_root = os.path.dirname(os.path.normpath(download_dir))
    download_root = os.path.dirname(download_root)
    store_folder = os.path.basename(os.path.normpath(download_dir))
    files = []
    y, m = year, month
    for _ in range(max_months):
        y, m = (y, m + 1) if m < 12 else (y + 1, 1)
        f = find_file(os.path.join(download_root, f"{y}-{m:02d}", store_folder), "15_DateRangeTransactions")
        if f:
            files.append(f)
    return files

def parse_late_order_fees(trans_files, sku_master, asin_to_sku, fnsku_to_sku, month_order_ids):
    """Phí Amazon của đơn tháng này nhưng được thanh toán trong file giao dịch các tháng sau."""
    sku_fees = defaultdict(float)
    settled = set()
    for trans_file in trans_files:
        for row in read_transaction_rows(trans_file) or []:
            if row.get('type', '').strip() != 'Order':
                continue
            order_id = row.get('order id', '').strip()
            if order_id not in month_order_ids:
                continue
            sku = resolve_sku(row.get('sku', '').strip(), sku_master, fnsku_to_sku, asin_to_sku)
            if not sku or sku not in sku_master:
                continue
            total = to_float(row.get('total'))
            product_sales = to_float(row.get('product sales'))
            shipping_credits = to_float(row.get('shipping credits'))
            fee = (total - product_sales - shipping_credits) if row.get('fulfillment', '').strip() == 'Seller' else (total - product_sales)
            sku_fees[sku] += fee
            settled.add(order_id)
    return sku_fees, settled

def compute_outflow_by_sku(orders_file, trans_file, removal_file, period, sku_master, asin_to_sku, fnsku_to_sku):
    """
    "Hàng ra kho" trong tháng theo sheet LƯỢNG BÁN (dùng cho cột 'Đã bán' của BASECOST THÁNG):
      SL bán (đơn không Cancelled, đã có giá) − SL Return + SL Adjustment + SL Removal
      - Adjustment: '...Warehouse' (Lost/Damaged) cộng SL; 'General Adjustment' cộng nếu tiền > 0, trừ nếu tiền < 0
      - Removal: requested − cancelled của yêu cầu removal tạo trong tháng
    Sheet cộng theo ASIN nên ở đây cũng gom theo ASIN rồi gán lại cho từng SKU.
    Khác sheet: SKU không có đơn trong tháng vẫn được tính Return/Adjustment/Removal (sheet bỏ sót các dòng này).
    """
    sku_asin = {sku: info.get('asin', '') for sku, info in sku_master.items()}

    def asin_of(code):
        sku = resolve_sku(code, sku_master, fnsku_to_sku, asin_to_sku)
        return sku_asin.get(sku) or (code if code in asin_to_sku else '')

    by_asin = defaultdict(float)
    if orders_file and os.path.exists(orders_file):
        with open(orders_file, 'r', encoding='utf-8', errors='replace') as f:
            for row in csv.DictReader(f, delimiter='\t'):
                if row.get('order-status', '').strip() == 'Cancelled' or not row.get('currency', '').strip():
                    continue
                asin = row.get('asin', '').strip() or asin_of(row.get('sku', '').strip())
                by_asin[asin] += to_float(row.get('quantity'))

    for row in read_transaction_rows(trans_file) or []:
        asin = asin_of(row.get('sku', '').strip())
        if not asin:
            continue
        qty = to_float(row.get('quantity'))
        desc = row.get('description', '')
        if row.get('type', '').strip() == 'Refund':
            by_asin[asin] -= qty
        if 'Warehouse' in desc:
            by_asin[asin] += qty
        if 'General Adjustment' in desc:
            total = to_float(row.get('total'))
            by_asin[asin] += qty if total > 0 else (-qty if total < 0 else 0)

    if removal_file and os.path.exists(removal_file):
        with open(removal_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            for row in csv.DictReader(f):
                if (row.get('request-date') or '')[:7] != period:
                    continue
                asin = asin_of(row.get('sku', '').strip() or row.get('fnsku', '').strip())
                if asin:
                    by_asin[asin] += to_float(row.get('requested-quantity')) - to_float(row.get('cancelled-quantity'))

    return {sku: by_asin.get(asin, 0.0) if asin else 0.0 for sku, asin in sku_asin.items()}

def wait_for_base_cost_resync(conn, store_id, timeout=240, settle=8):
    """Chờ worker Base Cost (server) xử lý xong hàng đợi của store: hết dòng trong queue và bảng không còn thay đổi."""
    import time
    cur = conn.cursor()
    deadline = time.time() + timeout
    last_change, stable_since = None, None
    while time.time() < deadline:
        cur.execute("SELECT count(*) FROM accounting_base_cost_resync_queue WHERE store_id = %s", (store_id,))
        queued = cur.fetchone()[0] > 0
        cur.execute("SELECT max(updated_at) FROM accounting_monthly_base_cost WHERE store_id = %s", (store_id,))
        changed = cur.fetchone()[0]
        conn.commit()
        # stable_since None: lượt đầu — store chưa có dòng Base Cost (max = NULL = last_change) vẫn phải bắt đầu đếm
        if queued or stable_since is None or changed != last_change:
            last_change, stable_since = changed, time.time()
        elif time.time() - stable_since >= settle:
            return True
        time.sleep(2)
    return False

def load_removal_order_map(download_dir, sku_master, fnsku_to_sku, asin_to_sku):
    rem_map = {}
    files_to_scan = []
    current_rem = find_file(download_dir, "11_RemovalOrderDetail")
    if current_rem:
        files_to_scan.append(current_rem)
    try:
        store_folder = os.path.basename(os.path.normpath(download_dir))
        download_root = os.path.dirname(os.path.dirname(os.path.normpath(download_dir)))
        for p in glob.glob(os.path.join(download_root, "*", store_folder, "*RemovalOrderDetail*")):
            if p not in files_to_scan:
                files_to_scan.append(p)
    except Exception:
        pass

    for rfile in files_to_scan:
        if not rfile or not os.path.exists(rfile):
            continue
        try:
            with open(rfile, 'r', encoding='utf-8-sig', errors='replace') as f:
                for row in csv.DictReader(f):
                    oid = row.get('order-id', '').strip()
                    if not oid or oid in rem_map:
                        continue
                    raw_sku = row.get('sku', '').strip()
                    fnsku = row.get('fnsku', '').strip()
                    sku = resolve_sku(raw_sku or fnsku, sku_master, fnsku_to_sku, asin_to_sku)
                    if sku:
                        rem_map[oid] = sku
        except Exception:
            pass
    return rem_map

def load_order_sku_map(conn, store_id, orders_file, sku_master, asin_to_sku, fnsku_to_sku):
    order_sku = {}
    if conn and store_id:
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT amazon_order_id, sku FROM accounting_orders WHERE store_id = %s", (store_id,))
                for oid, sku in cur.fetchall():
                    if oid and sku:
                        s = resolve_sku(sku, sku_master, fnsku_to_sku, asin_to_sku)
                        if s:
                            order_sku[oid] = s
        except Exception:
            pass
    if orders_file and os.path.exists(orders_file):
        try:
            delimiter = '\t' if orders_file.endswith('.tsv') else ','
            with open(orders_file, 'r', encoding='utf-8-sig', errors='replace') as f:
                for row in csv.DictReader(f, delimiter=delimiter):
                    oid = (row.get('amazon-order-id') or row.get('order-id') or '').strip()
                    if not oid or oid in order_sku:
                        continue
                    raw_sku = (row.get('sku') or '').strip()
                    asin = (row.get('asin') or '').strip()
                    sku = resolve_sku(raw_sku, sku_master, fnsku_to_sku, asin_to_sku) or asin_to_sku.get(asin, '')
                    if sku:
                        order_sku[oid] = sku
        except Exception:
            pass
    return order_sku

def parse_transactions(trans_file, sku_master, asin_to_sku, fnsku_to_sku, basecosts, month_order_ids, removal_order_map=None, order_to_sku=None, include_subscription_fee=True):
    sku_trans = defaultdict(lambda: {
        'amazon_fee_trans': 0.0,
        'return_amount': 0.0,
        'adjustment': 0.0,
        'fba_customer_return_fee': 0.0,
        'liquidations': 0.0,
        'basecost_return_adjustment': 0.0,
        'basecost_adjustment': 0.0,
        'removal_trans': 0.0
    })
    
    settled_order_ids = set()
    awd_sub_fees = 0.0
    fba_storage_fee_trans = 0.0
    # Excel cột AC 'VAT/Tax Adjustment': mọi giao dịch có description = "Other" (không cộng vào lợi nhuận)
    vat_tax_adjustment = 0.0
    unmapped_transactions = defaultdict(float)
    unhandled_fees = defaultdict(float)

    if not trans_file or not os.path.exists(trans_file):
        print(f"  ⚠️ Warning: DateRangeTransactions file not found: {trans_file}")
        return sku_trans, settled_order_ids, awd_sub_fees, fba_storage_fee_trans, vat_tax_adjustment

    rows = read_transaction_rows(trans_file)
    if rows is None:
        return sku_trans, settled_order_ids, awd_sub_fees, fba_storage_fee_trans, vat_tax_adjustment

    for row in rows:
        ttype = row.get('type', '').strip()
        order_id = row.get('order id', '').strip()
        raw_sku = row.get('sku', '').strip()
        desc = row.get('description', '').strip()
        
        # Resolve SKU from SKU, FNSKU, ASIN in description, removal order ID, or order ID
        target_sku = resolve_sku(raw_sku, sku_master, fnsku_to_sku, asin_to_sku)
        if not target_sku and desc:
            m = re.search(r'for ASIN: ([A-Z0-9]+)', desc) or re.search(r'ASIN:?\s*([A-Z0-9]{10})', desc)
            if m:
                target_sku = asin_to_sku.get(m.group(1), '')
        if not target_sku and order_id:
            if removal_order_map and order_id in removal_order_map:
                target_sku = removal_order_map[order_id]
            elif order_to_sku and order_id in order_to_sku:
                target_sku = order_to_sku[order_id]
        
        def get_f(col):
            val = row.get(col, '')
            if not val: return 0.0
            val = str(val).replace(',', '').strip()
            try: return float(val)
            except: return 0.0
        
        total = get_f('total')
        product_sales = get_f('product sales')
        shipping_credits = get_f('shipping credits')
        fulfillment = row.get('fulfillment', '').strip()
        
        if desc == 'Other':
            vat_tax_adjustment += total
        
        if ttype == 'Order':
            if target_sku and target_sku in sku_master:
                if order_id in month_order_ids:
                    settled_order_ids.add(order_id)
                    fee = (total - product_sales - shipping_credits) if fulfillment == 'Seller' else (total - product_sales)
                    sku_trans[target_sku]['amazon_fee_trans'] += fee
            elif raw_sku and order_id in month_order_ids:
                unmapped_transactions[(ttype, raw_sku)] += total
            
        elif ttype == 'Refund':
            if target_sku and target_sku in sku_master:
                sku_trans[target_sku]['return_amount'] += total
                bc_unit = basecosts.get(target_sku) or 0.0
                qty = abs(get_f('quantity')) or 1.0
                if total < 0:
                    sku_trans[target_sku]['basecost_return_adjustment'] += bc_unit * qty
                elif total > 0:
                    sku_trans[target_sku]['basecost_return_adjustment'] -= bc_unit * qty
            elif raw_sku:
                unmapped_transactions[(ttype, raw_sku)] += total
                
        elif ttype in ['Adjustment', 'Fee Adjustment']:
            if target_sku and target_sku in sku_master:
                sku_trans[target_sku]['adjustment'] += total
                # "Fee Adjustment" (VD "Weight and Dimension Change") chỉ là Amazon hoàn / thu lại phí — không có hàng
                # ra vào kho nên không điều chỉnh basecost. Chỉ "Adjustment" (FBA Inventory Reimbursement) mới đụng basecost.
                if ttype == 'Fee Adjustment':
                    continue
                bc_unit = basecosts.get(target_sku) or 0.0
                qty = abs(get_f('quantity')) or 1.0
                if total < 0:
                    sku_trans[target_sku]['basecost_return_adjustment'] += bc_unit * qty
                    sku_trans[target_sku]['basecost_adjustment'] += bc_unit * qty
                elif total > 0:
                    sku_trans[target_sku]['basecost_return_adjustment'] -= bc_unit * qty
                    sku_trans[target_sku]['basecost_adjustment'] -= bc_unit * qty
            elif raw_sku:
                unmapped_transactions[(ttype, raw_sku)] += total
                    
        elif 'FBA Customer Return' in ttype or 'FBA Customer Return' in desc:
            if target_sku and target_sku in sku_master:
                sku_trans[target_sku]['fba_customer_return_fee'] += total
            else:
                awd_sub_fees += total
                
        elif ttype == 'Liquidations' or 'Liquidations' in desc:
            if target_sku and target_sku in sku_master:
                sku_trans[target_sku]['liquidations'] += total
            else:
                unmapped_transactions[('Liquidations', raw_sku or desc[:30])] += total
            
        elif 'Removal' in desc or 'removal' in desc.lower():
            if target_sku and target_sku in sku_master:
                sku_trans[target_sku]['removal_trans'] += total
            else:
                unmapped_transactions[('Removal', raw_sku or desc[:30])] += total
                # Giống ô AE2 trong Excel: chi phí removal không gắn được SKU cộng vào chi phí chung của store
                awd_sub_fees += total
            
        elif ttype == 'FBA Transaction fees':
            if 'AWD' in desc:
                awd_sub_fees += total
            elif 'FBA Inventory Storage Fee' in desc:
                fba_storage_fee_trans += total
            elif 'Inbound Defect Fee' in desc:
                awd_sub_fees += total
            elif not any(k in desc for k in FBA_FEES_FROM_OTHER_REPORTS):
                unhandled_fees[(ttype, desc[:50])] += total
                
        elif ttype == 'Service Fee':
            if 'Subscription' in desc:
                if include_subscription_fee:
                    awd_sub_fees += total
            elif not any(k in desc for k in SERVICE_FEES_FROM_OTHER_REPORTS):
                unhandled_fees[(ttype, desc[:50])] += total

        elif ttype == 'Amazon Fees':
            # Phí coupon / deal / Vine: Amazon thu theo chương trình, không gắn SKU → chi phí chung (ô AE2 file TỔNG KẾT)
            awd_sub_fees += total

        elif ttype not in TRANSACTION_TYPES_NOT_IN_FBA_PNL:
            unhandled_fees[(ttype, desc[:50])] += total
                
    if unmapped_transactions:
        print("\n⚠️ [GIAO DỊCH CHỨA MÃ CHƯA MAP ĐƯỢC VỚI BẢNG MÃ]:")
        for (tp, code), amt in unmapped_transactions.items():
            print(f"  • Loại: {tp} | Mã: '{code}' | Số tiền: ${amt:.2f}")

    unhandled_fees = {k: v for k, v in unhandled_fees.items() if abs(v) >= 0.005}
    if unhandled_fees:
        print("\n⚠️ [LOẠI GIAO DỊCH LẠ — CHƯA TÍNH VÀO LỢI NHUẬN, cần xem lại parse_transactions]:")
        for (tp, d), amt in unhandled_fees.items():
            print(f"  • Loại: {tp} | Mô tả: '{d}' | Số tiền: ${amt:.2f}")

    return sku_trans, settled_order_ids, awd_sub_fees, fba_storage_fee_trans, vat_tax_adjustment

def parse_ads(ads_file, valid_skus):
    sku_ads = defaultdict(lambda: {'spend': 0.0, 'sales': 0.0, 'tax': 0.0})
    if not ads_file or not os.path.exists(ads_file):
        return sku_ads
        
    sorted_skus = sorted(list(valid_skus), key=lambda x: len(x), reverse=True)
    
    with open(ads_file, 'r', encoding='utf-8-sig', errors='replace') as f:
        reader = csv.DictReader(f)
        for row in reader:
            name = row.get('Portfolio') or row.get('Portfolio name') or ''
            name = name.strip()
            if not name:
                continue
                
            # Match against genuine SKUs only
            matched_sku = None
            tokens = re.findall(r'[A-Za-z0-9_-]+', name)
            for t in reversed(tokens):
                t_clean = t.strip()
                if t_clean in valid_skus:
                    matched_sku = t_clean
                    break
                t_upper = t_clean.upper()
                if t_upper in valid_skus:
                    matched_sku = t_upper
                    break
                    
            if not matched_sku:
                # Fallback: check substrings if token has prefixes/suffixes
                upper_name = name.upper()
                for s in sorted_skus[:100]: # Check top longest SKUs only if needed
                    if s.upper() in upper_name:
                        matched_sku = s
                        break
                        
            # If no genuine SKU found, skip to avoid garbage SKUs
            if not matched_sku:
                continue
            
            def get_f(col):
                val = row.get(col, '')
                if not val: return 0.0
                try: return float(str(val).replace(',', ''))
                except: return 0.0
            
            spend = get_f('Spend(USD)') or get_f('Spend')
            sales = get_f('Sales(USD)') or get_f('Sales')
            tax = spend * 0.10
            
            sku_ads[matched_sku]['spend'] += spend
            sku_ads[matched_sku]['sales'] += sales
            sku_ads[matched_sku]['tax'] += tax
            
    return sku_ads

def parse_auxiliary_fees(download_dir, sku_master, asin_to_sku, fnsku_to_sku, basecosts, storage_file=None, storage_month=None, period=None):
    # Placement
    placement_file = find_file(download_dir, "12_InboundPlacementFees")
    sku_placement = defaultdict(float)
    if placement_file and os.path.exists(placement_file):
        with open(placement_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            reader = csv.DictReader(f)
            for row in reader:
                asin = (row.get('asin') or row.get('ASIN') or '').strip()
                raw_sku = (row.get('sku') or row.get('SKU') or '').strip()
                sku = resolve_sku(raw_sku, sku_master, fnsku_to_sku, asin_to_sku) or asin_to_sku.get(asin, '')
                amt = row.get('amount') or row.get('Total charges') or 0
                try: chg = float(str(amt).replace(',', '') or 0)
                except: chg = 0.0
                if sku and sku in sku_master:
                    sku_placement[sku] += chg

    # Long-term storage
    lt_file = find_file(download_dir, "13_LongTermStorageFees")
    sku_longterm = defaultdict(float)
    if lt_file and os.path.exists(lt_file):
        with open(lt_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            reader = csv.DictReader(f)
            for row in reader:
                asin = (row.get('asin') or row.get('ASIN') or '').strip()
                raw_sku = (row.get('sku') or '').strip()
                fnsku = (row.get('fnsku') or '').strip()
                sku = resolve_sku(raw_sku or fnsku, sku_master, fnsku_to_sku, asin_to_sku) or asin_to_sku.get(asin, '')
                amt = row.get('amount-charged') or 0
                try: chg = float(str(amt).replace(',', '') or 0)
                except: chg = 0.0
                if sku and sku in sku_master:
                    sku_longterm[sku] += chg

    # Removal orders
    removal_file = find_file(download_dir, "11_RemovalOrderDetail")
    sku_removal = defaultdict(float)
    if removal_file and os.path.exists(removal_file):
        with open(removal_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            reader = csv.DictReader(f)
            for row in reader:
                raw_sku = row.get('sku', '').strip()
                fnsku = row.get('fnsku', '').strip()
                sku = resolve_sku(raw_sku or fnsku, sku_master, fnsku_to_sku, asin_to_sku)
                # Giống sheet Removal RP: SL = requested − cancelled (tính cả yêu cầu đang Pending),
                # bỏ yêu cầu Cancelled, chỉ lấy yêu cầu tạo trong kỳ
                if row.get('order-status', '').strip() == 'Cancelled':
                    continue
                if period and (row.get('request-date') or '')[:7] != period:
                    continue
                qty = to_float(row.get('requested-quantity')) - to_float(row.get('cancelled-quantity'))
                bc_unit = basecosts.get(sku, 0.0)
                if sku and sku in sku_master:
                    sku_removal[sku] += bc_unit * qty

    # Storage fees: period M uses report with month_of_charge = M-1
    sku_storage = defaultdict(float)
    if storage_file and os.path.exists(storage_file):
        with open(storage_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            reader = csv.DictReader(f)
            for row in reader:
                if storage_month and (row.get('month_of_charge') or '').strip()[:7] != storage_month:
                    continue
                asin = (row.get('asin') or '').strip()
                fnsku = (row.get('fnsku') or '').strip()
                sku = resolve_sku(fnsku, sku_master, fnsku_to_sku, asin_to_sku) or asin_to_sku.get(asin, '')
                amt = row.get('estimated_monthly_storage_fee') or 0
                try: chg = float(str(amt).replace(',', '') or 0)
                except: chg = 0.0
                if sku and sku in sku_master:
                    sku_storage[sku] += chg

    return sku_placement, sku_longterm, sku_removal, sku_storage

def save_product_weights(conn, store_id, storage_file):
    """Cân nặng + size tier từ File 14 → accounting_product_weights (phí removal / liquidation ở tab TỒN).
    Phần phụ: lỗi thì chỉ báo, không làm hỏng số liệu tháng đã ghi."""
    if not storage_file or not os.path.exists(storage_file):
        return
    try:
        weights = {}
        with open(storage_file, 'r', encoding='utf-8-sig', errors='replace') as f:
            for row in csv.DictReader(f):
                fnsku = (row.get('fnsku') or '').strip()
                tier = (row.get('product_size_tier') or '').strip()
                month = (row.get('month_of_charge') or '').strip()[:7]
                weight = to_float(row.get('weight'))
                if fnsku and tier and month and weight > 0 and (row.get('weight_units') or '').strip() == 'pounds':
                    weights[fnsku] = (store_id, fnsku, weight, tier, month)
        if weights:
            with conn.cursor() as cur:
                execute_values(cur, """
                    INSERT INTO accounting_product_weights (store_id, fnsku, weight_lb, size_tier, month_of_charge)
                    VALUES %s
                    ON CONFLICT (store_id, fnsku) DO UPDATE SET weight_lb = EXCLUDED.weight_lb, size_tier = EXCLUDED.size_tier,
                        month_of_charge = EXCLUDED.month_of_charge, updated_at = NOW()
                    WHERE accounting_product_weights.month_of_charge <= EXCLUDED.month_of_charge
                """, list(weights.values()))
            conn.commit()
        print(f"⚖️  Cập nhật cân nặng {len(weights)} FNSKU")
    except Exception as e:
        conn.rollback()
        print(f"⚠️ Không cập nhật được cân nặng sản phẩm: {e}")

def ingest_monthly(store_name_or_id, period, raw_dir=None, dry_run=False, force=False):
    year, month = [int(p) for p in period.split('-')]
    
    conn = get_db_connection()
    store_id, store_name = resolve_store(conn, store_name_or_id)
    print(f"\n🚀 Running Monthly Ingestion Pipeline for: {store_name} ({store_id}) | Month: {period}")
    
    # Check if month is already locked / finalized in DB
    cur = conn.cursor()
    cur.execute("""
        SELECT count(*) FROM accounting_monthly_store_summary 
        WHERE store_id = %s AND year = %s AND month = %s
    """, (store_id, year, month))
    exists = cur.fetchone()[0] > 0
    if exists and not force and not dry_run:
        print(f"⚠️ Kỳ {period} đã tồn tại trong cơ sở dữ liệu. Bỏ qua để bảo vệ số liệu lịch sử (Dùng --force để ghi đè).")
        conn.close()
        return False
        
    download_dir = raw_dir or os.path.join(DEFAULT_DOWNLOAD_ROOT, period, store_name)
    if not os.path.exists(download_dir):
        raise FileNotFoundError(f"Download directory not found: {download_dir}")
        
    print(f"📁 Reading raw crawler reports from: {download_dir}")
    
    # 1. Load catalog & basecosts from DB (đợi worker tính xong Base Cost nếu vừa có thay đổi hàng ra kho / lô hàng)
    if not wait_for_base_cost_resync(conn, store_id):
        print("⚠️ Base Cost đang được tính lại quá lâu (worker server chưa xong) — giá vốn kỳ này có thể chưa mới nhất.")
    sku_master, asin_to_sku, fnsku_to_sku = load_sku_catalog(conn, store_id)
    basecosts = load_monthly_basecosts_from_db(conn, store_id, period)
    print(f"📦 Loaded {len(sku_master)} valid SKUs from master, {len(basecosts)} basecosts for period {period}.")
    
    # 2. Parse All Orders
    orders_file = find_file(download_dir, "02_AllOrders")
    month_order_ids = get_month_order_ids(orders_file)
    print(f"🛒 Identified {len(month_order_ids)} orders placed in {period}.")
    
    # 3. Parse Transactions
    removal_order_map = load_removal_order_map(download_dir, sku_master, fnsku_to_sku, asin_to_sku)
    order_to_sku = load_order_sku_map(conn, store_id, orders_file, sku_master, asin_to_sku, fnsku_to_sku)
    print(f"🔍 Loaded reverse order lookups: {len(removal_order_map)} removal orders, {len(order_to_sku)} customer orders.")
    trans_file = find_file(download_dir, "15_DateRangeTransactions")
    sku_trans, settled_order_ids, awd_sub_fees, fba_storage_trans, vat_tax_adjustment = parse_transactions(
        trans_file, sku_master, asin_to_sku, fnsku_to_sku, basecosts, month_order_ids, removal_order_map, order_to_sku,
        include_subscription_fee=(store_name or '').strip().upper() not in STORES_EXCLUDE_SUBSCRIPTION_FEE,
    )
    print(f"💳 Settled {len(settled_order_ids)} orders in transactions. AWD/Sub fees = {awd_sub_fees:.2f}")

    # 3b. Đơn tháng này nhưng thanh toán ở các tháng sau → lấy phí thật thay vì phí ước tính
    later_trans_files = find_later_trans_files(download_dir, year, month)
    late_fees, late_settled = parse_late_order_fees(later_trans_files, sku_master, asin_to_sku, fnsku_to_sku, month_order_ids)
    for sku, fee in late_fees.items():
        sku_trans[sku]['amazon_fee_trans'] += fee
    settled_order_ids |= late_settled
    if later_trans_files:
        print(f"💳 +{len(late_settled)} đơn thanh toán muộn từ: {', '.join(os.path.basename(f) for f in later_trans_files)}")

    # 3c. Hàng ra kho trong tháng (cột 'Đã bán' của BASECOST THÁNG) → quyết định tồn đầu kỳ tháng sau
    outflow = compute_outflow_by_sku(
        orders_file, trans_file, find_file(download_dir, "11_RemovalOrderDetail"), period,
        sku_master, asin_to_sku, fnsku_to_sku,
    )
    print(f"📦 Hàng ra kho {period}: {sum(outflow.values()):.0f} sản phẩm")
    # Thiếu file đơn hàng / giao dịch thì không ghi hàng ra kho (tránh ghi 0 cho cả kỳ)
    outflow_complete = bool(orders_file and trans_file)
    if not outflow_complete:
        print(f"⚠️  Thiếu 02_AllOrders hoặc 15_DateRangeTransactions → không cập nhật hàng ra kho kỳ {period}")

    # 4. Parse Orders with settlement status
    sku_orders = parse_all_orders(orders_file, sku_master, asin_to_sku, fnsku_to_sku, basecosts, settled_order_ids)
    
    # 5. Parse Ads (Strict SKU filter against sku_master)
    ads_file = find_file(download_dir, "01_Portfolios") or find_file(download_dir, "05_Campaigns")
    sku_ads = parse_ads(ads_file, set(sku_master.keys()))
    print(f"📢 Parsed ads for {len(sku_ads)} valid SKUs.")
    
    # 6. Parse Placement, Long-term, Removal, Storage
    # Storage fee rule: period M reads report with month_of_charge = M-1
    prev_year, prev_month = (year, month - 1) if month > 1 else (year - 1, 12)
    storage_month = f"{prev_year}-{prev_month:02d}"
    download_root = os.path.dirname(os.path.dirname(os.path.normpath(download_dir)))
    storage_dir = os.path.join(download_root, storage_month, os.path.basename(os.path.normpath(download_dir)))
    # Crawler mới để file phí lưu kho tháng M-1 ngay trong thư mục tháng M (tên file mang tháng M-1);
    # thư mục cũ chỉ có file của chính tháng đó → chỉ nhận file đúng tên tháng, không thì tìm ở thư mục tháng M-1.
    storage_file = (find_file(download_dir, f"14_MonthlyStorageFees_{storage_month}")
                    or find_file(storage_dir, "14_MonthlyStorageFees"))
    
    if storage_file:
        print(f"🏬 Lưu kho kỳ {period} lấy từ báo cáo tháng {storage_month}: {storage_file}")
    else:
        print(f"⚠️  THIẾU báo cáo lưu kho tháng {storage_month} ({storage_dir})")
        print(f"   👉 Tải báo cáo thật từ Amazon (không đè DB):")
        print(f"      npx tsx mac-crawler/monthly_crawler.ts --month={storage_month} --store={store_name} --reports=14 --no-ingest")
        if fba_storage_trans != 0:
            print(f"   ℹ️ Phát hiện phí lưu kho thực tế trong DateRangeTransactions: ${fba_storage_trans:.2f}")

    sku_placement, sku_longterm, sku_removal, sku_storage = parse_auxiliary_fees(
        download_dir, sku_master, asin_to_sku, fnsku_to_sku, basecosts, storage_file, storage_month, period
    )
    
    # 7. Aggregate SKU level and Store level (strictly within sku_master)
    all_skus = sorted(list(sku_master.keys()))
    
    sku_rows = []
    tot = defaultdict(float)
    tot['awd_subscription_fees'] = awd_sub_fees
    
    for sku in all_skus:
        info = sku_master[sku]
        o_data = sku_orders[sku]
        a_data = sku_ads[sku]
        t_data = sku_trans[sku]
        
        rev = o_data['revenue']
        qty = o_data['quantity']
        ads_fee = -a_data['spend']
        bc = o_data['basecost']
        amz_unrec = o_data['amazon_fee_unrec']
        amz_trans = t_data['amazon_fee_trans']
        tax = -a_data['tax'] + o_data['tax_order']
        ret = t_data['return_amount']
        adj = t_data['adjustment']
        storage = -sku_storage[sku]
        placement = -sku_placement[sku]
        longterm = -sku_longterm[sku]
        fba_ret = t_data['fba_customer_return_fee']
        liq = t_data['liquidations']
        bc_ret_adj = t_data['basecost_return_adjustment']
        bc_adj = t_data['basecost_adjustment']
        rem = -sku_removal[sku] + t_data['removal_trans']
        
        sku_profit = rev + ads_fee + bc + amz_unrec + amz_trans + tax + ret + adj + storage + placement + longterm + fba_ret + liq + bc_ret_adj + rem
        
        tacos = (ads_fee / rev) if rev > 0 else 0.0
        acos = (ads_fee / a_data['sales']) if a_data['sales'] > 0 else 0.0
        margin = (sku_profit / rev) if rev > 0 else 0.0
        # ROI theo chuẩn Excel (cột Z): Profit / (Revenue - Profit)
        cost = rev - sku_profit
        roi = (sku_profit / cost) if cost != 0 else 0.0
        profit_per_item = (sku_profit / qty) if qty > 0 else 0.0
        bc_per_item = (bc / qty) if qty > 0 else 0.0
        
        sku_rows.append({
            'sku': sku,
            'asin': info.get('asin', ''),
            'product_type': info.get('product_type', ''),
            'mockup_url': info.get('mockup_url'),
            'fnsku': info.get('fnsku', ''),
            'status': info.get('status', ''),
            'revenue': rev,
            'quantity': qty,
            'ads_fee': ads_fee,
            'basecost': bc,
            'amazon_fee_unrecognized': amz_unrec,
            'amazon_fee_trans': amz_trans,
            'thue': tax,
            'return_amount': ret,
            'adjustment': adj,
            'storage_fee': storage,
            'placement_fee': placement,
            'long_term_fee': longterm,
            'fba_customer_return_fee': fba_ret,
            'liquidations': liq,
            'basecost_return_adjustment': bc_ret_adj,
            'basecost_adjustment': bc_adj,
            'removal': rem,
            'profit': sku_profit,
            'tacos': tacos,
            'acos': acos,
            'margin': margin,
            'roi': roi,
            'profit_per_item': profit_per_item,
            'basecost_per_item': bc_per_item,
            'revenue_ads': a_data['sales']
        })
        
        tot['revenue'] += rev
        tot['quantity'] += qty
        tot['ads_fee'] += ads_fee
        tot['basecost'] += bc
        tot['amazon_fee_unrec'] += amz_unrec
        tot['amazon_fee_trans'] += amz_trans
        tot['thue'] += tax
        tot['return'] += ret
        tot['adjustment'] += adj
        tot['storage'] += storage
        tot['placement'] += placement
        tot['longterm'] += longterm
        tot['fba_ret'] += fba_ret
        tot['liquidations'] += liq
        tot['basecost_return_adj'] += bc_ret_adj
        tot['basecost_adjustment'] += bc_adj
        tot['removal'] += rem
        tot['sku_profit'] += sku_profit
        tot['revenue_ads'] += a_data['sales']

    owner_fee_rules = load_owner_fee_rules(conn)
    owner_fee = 0.0
    if (year, month) >= (owner_fee_rules['from_year'], owner_fee_rules['from_month']):
        owner_fee = -(tot['revenue'] * owner_fee_rules['rate'] if tot['revenue'] > owner_fee_rules['threshold']
                      else owner_fee_rules['min_vnd'] / owner_fee_rules['usd_vnd_rate'])
        print(f"👤 Phí chủ store {period}: {owner_fee:.2f} (Rate: {owner_fee_rules['rate']*100:.1f}%, Ngưỡng: ${owner_fee_rules['threshold']:,.0f})")
    awd_sub_fees += owner_fee
    tot['awd_subscription_fees'] = awd_sub_fees
    net_profit = tot['sku_profit'] + awd_sub_fees
    
    store_tacos = (tot['ads_fee'] / tot['revenue']) if tot['revenue'] > 0 else 0.0
    store_acos = (tot['ads_fee'] / tot['revenue_ads']) if tot['revenue_ads'] > 0 else 0.0
    store_margin = (net_profit / tot['revenue']) if tot['revenue'] > 0 else 0.0
    store_cost = tot['revenue'] - net_profit
    store_roi = (net_profit / store_cost) if store_cost != 0 else 0.0
    
    active_skus = sum(1 for r in sku_rows if r['revenue'] > 0 or r['quantity'] > 0 or r['ads_fee'] != 0 or r['profit'] != 0 or r['storage_fee'] != 0)
    
    print("\n" + "="*80)
    print(f"📊 SUMMARY RESULTS FOR {store_name} | {period}")
    print("="*80)
    print(f"Total Revenue                  : ${tot['revenue']:>14.2f}")
    print(f"Total Quantity                 : {tot['quantity']:>14.0f}")
    print(f"Total Ads Fee                  : ${tot['ads_fee']:>14.2f}")
    print(f"Total Basecost                 : ${tot['basecost']:>14.2f}")
    print(f"Total Amazon Fee (Unrecognized): ${tot['amazon_fee_unrec']:>14.2f}")
    print(f"Total Amazon Fee (Transactions): ${tot['amazon_fee_trans']:>14.2f}")
    print(f"Total Taxes                    : ${tot['thue']:>14.2f}")
    print(f"Total Returns                  : ${tot['return']:>14.2f}")
    print(f"Total Adjustments              : ${tot['adjustment']:>14.2f}")
    print(f"Total Storage Fee              : ${tot['storage']:>14.2f}")
    print(f"Total Placement Fee            : ${tot['placement']:>14.2f}")
    print(f"Total Long-Term Fee            : ${tot['longterm']:>14.2f}")
    print(f"Total FBA Customer Return Fee  : ${tot['fba_ret']:>14.2f}")
    print(f"Total Liquidations             : ${tot['liquidations']:>14.2f}")
    print(f"Total Basecost Return Adj      : ${tot['basecost_return_adj']:>14.2f}")
    print(f"Total Basecost Adjustment      : ${tot['basecost_adjustment']:>14.2f}")
    print(f"Total Removal                  : ${tot['removal']:>14.2f}")
    print(f"Total SKU Profit               : ${tot['sku_profit']:>14.2f}")
    print(f"AWD / Subscription Fees        : ${awd_sub_fees:>14.2f}")
    print(f"VAT/Tax Adjustment (ngoài LN)  : ${vat_tax_adjustment:>14.2f}")
    print(f"Net Profit (Store Total)       : ${net_profit:>14.2f}")
    print(f"Revenue Ads                    : ${tot['revenue_ads']:>14.2f}")
    print(f"Store TACoS                    : {store_tacos:>14.2%}")
    print(f"Store ACoS                     : {store_acos:>14.2%}")
    print(f"Store Margin                   : {store_margin:>14.2%}")
    print(f"Store ROI (Excel definition)   : {store_roi:>14.4f}")
    print(f"Active SKUs                    : {active_skus:>14d} / {len(sku_rows)}")
    print("="*80)
    
    if dry_run:
        print("\n⚡ DRY RUN: Skipped database write.")
        conn.close()
        return False

    # 8. Upsert into database
    print(f"\n💾 Upserting {len(sku_rows)} genuine SKUs into accounting_sku_monthly in bulk...")
    # Delete any invalid SKUs outside of sku_master for this month
    cur.execute(
        "DELETE FROM accounting_sku_monthly WHERE store_id = %s AND year = %s AND month = %s AND sku NOT IN %s",
        (store_id, year, month, tuple(sku_master.keys()))
    )
    
    sku_insert_sql = """
        INSERT INTO accounting_sku_monthly (
            store_id, year, month, sku, asin, product_type, mockup_url, fnsku, status,
            revenue, quantity, ads_fee, basecost, amazon_fee_unrecognized, amazon_fee_trans,
            thue, return_amount, adjustment, storage_fee, placement_fee, long_term_fee,
            fba_customer_return_fee, liquidations, basecost_return_adjustment, basecost_adjustment, removal,
            profit, tacos, acos, margin, roi, profit_per_item, basecost_per_item,
            revenue_ads, created_at, updated_at
        ) VALUES %s
        ON CONFLICT (store_id, year, month, sku) DO UPDATE
        SET asin = EXCLUDED.asin,
            product_type = EXCLUDED.product_type,
            mockup_url = COALESCE(EXCLUDED.mockup_url, accounting_sku_monthly.mockup_url),
            fnsku = EXCLUDED.fnsku,
            status = EXCLUDED.status,
            revenue = EXCLUDED.revenue,
            quantity = EXCLUDED.quantity,
            ads_fee = EXCLUDED.ads_fee,
            basecost = EXCLUDED.basecost,
            amazon_fee_unrecognized = EXCLUDED.amazon_fee_unrecognized,
            amazon_fee_trans = EXCLUDED.amazon_fee_trans,
            thue = EXCLUDED.thue,
            return_amount = EXCLUDED.return_amount,
            adjustment = EXCLUDED.adjustment,
            storage_fee = EXCLUDED.storage_fee,
            placement_fee = EXCLUDED.placement_fee,
            long_term_fee = EXCLUDED.long_term_fee,
            fba_customer_return_fee = EXCLUDED.fba_customer_return_fee,
            liquidations = EXCLUDED.liquidations,
            basecost_return_adjustment = EXCLUDED.basecost_return_adjustment,
            basecost_adjustment = EXCLUDED.basecost_adjustment,
            removal = EXCLUDED.removal,
            profit = EXCLUDED.profit,
            tacos = EXCLUDED.tacos,
            acos = EXCLUDED.acos,
            margin = EXCLUDED.margin,
            roi = EXCLUDED.roi,
            profit_per_item = EXCLUDED.profit_per_item,
            basecost_per_item = EXCLUDED.basecost_per_item,
            revenue_ads = EXCLUDED.revenue_ads,
            updated_at = NOW();
    """
    now_dt = datetime.datetime.now()
    sku_tuples = [
        (
            store_id, year, month, r['sku'], r['asin'], r['product_type'], r['mockup_url'], r['fnsku'], r['status'],
            r['revenue'], r['quantity'], r['ads_fee'], r['basecost'], r['amazon_fee_unrecognized'], r['amazon_fee_trans'],
            r['thue'], r['return_amount'], r['adjustment'], r['storage_fee'], r['placement_fee'], r['long_term_fee'],
            r['fba_customer_return_fee'], r['liquidations'], r['basecost_return_adjustment'], r['basecost_adjustment'], r['removal'],
            r['profit'], r['tacos'], r['acos'], r['margin'], r['roi'], r['profit_per_item'], r['basecost_per_item'],
            r['revenue_ads'], now_dt, now_dt
        )
        for r in sku_rows
    ]
    if sku_tuples:
        execute_values(cur, sku_insert_sql, sku_tuples, page_size=250)

    print(f"💾 Upserting store summary into accounting_monthly_store_summary...")
    cur.execute("""
        INSERT INTO accounting_monthly_store_summary (
            store_id, year, month, total_revenue, total_quantity, total_ads_fee, total_basecost,
            total_amazon_fee_unrecognized, total_amazon_fee_trans, total_thue, total_return_amount,
            total_adjustment, total_storage_fee, total_placement_fee, total_long_term_fee,
            total_fba_customer_return_fee, total_liquidations, total_basecost_return_adj,
            basecost_adjustment, total_removal, awd_subscription_fees, vat_tax_adjustment, total_sku_profit, net_profit,
            total_revenue_ads, tacos, acos, margin, roi, active_sku_count, total_sku_count,
            created_at, updated_at
        ) VALUES (
            %s, %s, %s, %s, %s, %s, %s,
            %s, %s, %s, %s,
            %s, %s, %s, %s,
            %s, %s, %s,
            %s, %s, %s, %s, %s, %s,
            %s, %s, %s, %s, %s, %s, %s,
            NOW(), NOW()
        )
        ON CONFLICT (store_id, year, month) DO UPDATE
        SET total_revenue = EXCLUDED.total_revenue,
            total_quantity = EXCLUDED.total_quantity,
            total_ads_fee = EXCLUDED.total_ads_fee,
            total_basecost = EXCLUDED.total_basecost,
            total_amazon_fee_unrecognized = EXCLUDED.total_amazon_fee_unrecognized,
            total_amazon_fee_trans = EXCLUDED.total_amazon_fee_trans,
            total_thue = EXCLUDED.total_thue,
            total_return_amount = EXCLUDED.total_return_amount,
            total_adjustment = EXCLUDED.total_adjustment,
            total_storage_fee = EXCLUDED.total_storage_fee,
            total_placement_fee = EXCLUDED.total_placement_fee,
            total_long_term_fee = EXCLUDED.total_long_term_fee,
            total_fba_customer_return_fee = EXCLUDED.total_fba_customer_return_fee,
            total_liquidations = EXCLUDED.total_liquidations,
            total_basecost_return_adj = EXCLUDED.total_basecost_return_adj,
            basecost_adjustment = EXCLUDED.basecost_adjustment,
            total_removal = EXCLUDED.total_removal,
            awd_subscription_fees = EXCLUDED.awd_subscription_fees,
            vat_tax_adjustment = EXCLUDED.vat_tax_adjustment,
            total_sku_profit = EXCLUDED.total_sku_profit,
            net_profit = EXCLUDED.net_profit,
            total_revenue_ads = EXCLUDED.total_revenue_ads,
            tacos = EXCLUDED.tacos,
            acos = EXCLUDED.acos,
            margin = EXCLUDED.margin,
            roi = EXCLUDED.roi,
            active_sku_count = EXCLUDED.active_sku_count,
            total_sku_count = EXCLUDED.total_sku_count,
            updated_at = NOW();
    """, (
        store_id, year, month, tot['revenue'], tot['quantity'], tot['ads_fee'], tot['basecost'],
        tot['amazon_fee_unrec'], tot['amazon_fee_trans'], tot['thue'], tot['return'],
        tot['adjustment'], tot['storage'], tot['placement'], tot['longterm'],
        tot['fba_ret'], tot['liquidations'], tot['basecost_return_adj'], tot['basecost_adjustment'],
        tot['removal'], awd_sub_fees, vat_tax_adjustment, tot['sku_profit'], net_profit,
        tot['revenue_ads'], store_tacos, store_acos, store_margin, store_roi, active_skus, len(sku_rows)
    ))

    # Ghi hàng ra kho vào Base Cost tháng; số thay đổi thì worker tính lại Base Cost từ tháng sau
    cur.execute("""
        SELECT sku, sl_ra_kho::float, sl_ra_kho_source FROM accounting_monthly_base_cost
        WHERE store_id = %s AND period = %s AND deleted_at IS NULL
    """, (store_id, period))
    current_outflow = {r[0]: (r[1], r[2]) for r in cur.fetchall()}
    # Kỳ đã có file thô thì cả kỳ tính từ file thô: SKU không phát sinh giao dịch = 0, không giữ số nạp từ sheet
    outflow = {**{sku: 0.0 for sku in current_outflow}, **outflow} if outflow_complete else {}
    # Số từ file thô ('ingest') thay số nạp từ sheet và không bị đồng bộ sheet ghi đè về sau
    changed = [(qty, sku) for sku, qty in outflow.items()
               if sku in current_outflow and (current_outflow[sku][0] is None or abs(current_outflow[sku][0] - qty) > 1e-9)]
    changed_skus = {sku for _, sku in changed}
    mark_skus = [sku for sku, (_, source) in current_outflow.items() if sku in outflow and source != 'ingest' and sku not in changed_skus]
    if mark_skus:
        cur.execute("""
            UPDATE accounting_monthly_base_cost SET sl_ra_kho_source = 'ingest'
            WHERE store_id = %s AND period = %s AND sku = ANY(%s) AND deleted_at IS NULL
        """, (store_id, period, mark_skus))
    if changed:
        execute_batch(cur, """
            UPDATE accounting_monthly_base_cost
            SET sl_ra_kho = %s, sl_ra_kho_source = 'ingest', last_changed_by = 'monthly-ingest', updated_at = NOW()
            WHERE store_id = %s AND period = %s AND sku = %s AND deleted_at IS NULL
        """, [(qty, store_id, period, sku) for qty, sku in changed], page_size=200)
    missing = [sku for sku in outflow if sku not in current_outflow]
    if missing:
        print(f"⚠️ {len(missing)} SKU chưa có dòng Base Cost kỳ {period} (chưa ghi hàng ra kho): {missing[:5]}...")
    if changed:
        next_period = f"{year}-{month + 1:02d}" if month < 12 else f"{year + 1}-01"
        cur.execute("SELECT accounting_enqueue_base_cost_resync(%s::uuid, %s)", (store_id, next_period))
        print(f"📦 Cập nhật hàng ra kho cho {len(changed)} SKU → Base Cost tự tính lại từ {next_period}")

    conn.commit()
    save_product_weights(conn, store_id, storage_file)
    conn.close()
    print("✅ Monthly ingestion completed successfully!\n")
    return True

def month_exists(store_name_or_id, period):
    year, month = [int(p) for p in period.split('-')]
    conn = get_db_connection()
    store_id, _ = resolve_store(conn, store_name_or_id)
    cur = conn.cursor()
    cur.execute(
        "SELECT count(*) FROM accounting_monthly_store_summary WHERE store_id = %s AND year = %s AND month = %s",
        (store_id, year, month),
    )
    exists = cur.fetchone()[0] > 0
    conn.close()
    return exists

def refresh_previous_month(store_name_or_id, period, raw_dir=None):
    """
    File giao dịch tháng M chứa phí thật của các đơn cuối tháng M-1 (thanh toán muộn).
    Trước khi nạp tháng M, tính lại tháng M-1 để thay phí ước tính bằng phí thật — giống Excel tự cập nhật
    cột J khi dán Trans Rp tháng mới. Chỉ chạy khi tháng M-1 đã có trong DB và còn file thô.
    """
    year, month = [int(p) for p in period.split('-')]
    prev_year, prev_month = (year, month - 1) if month > 1 else (year - 1, 12)
    prev_period = f"{prev_year}-{prev_month:02d}"
    store_folder = os.path.basename(os.path.normpath(raw_dir)) if raw_dir else None
    if raw_dir:
        prev_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.normpath(raw_dir))), prev_period, store_folder)
    else:
        prev_dir = None
    conn = get_db_connection()
    store_id, store_name = resolve_store(conn, store_name_or_id)
    cur = conn.cursor()
    cur.execute(
        "SELECT count(*) FROM accounting_monthly_store_summary WHERE store_id = %s AND year = %s AND month = %s",
        (store_id, prev_year, prev_month),
    )
    exists = cur.fetchone()[0] > 0
    conn.close()
    prev_dir = prev_dir or os.path.join(DEFAULT_DOWNLOAD_ROOT, prev_period, store_name)
    if not exists or not os.path.exists(prev_dir):
        return
    print(f"🔁 Tính lại kỳ {prev_period} để cập nhật phí Amazon của đơn thanh toán muộn trong kỳ {period}...")
    ingest_monthly(store_name_or_id, prev_period, raw_dir=prev_dir, force=True)
    ingest_fbm_monthly_safe(store_name_or_id, prev_period, raw_dir=prev_dir)

def ingest_fbm_monthly(store_name_or_id, period, raw_dir=None, dry_run=False, overwrite_file=False):
    """
    SKU FBM-monthly của kỳ (tab "SKU FBM-monthly" file TỔNG KẾT) từ cùng bộ file thô — scripts/fbm_monthly_raw.py.
    Store không có BẢNG MÃ FBM thì bỏ qua. Kỳ nạp từ Google Sheet (data_source = 'file') chỉ bị ghi đè khi
    overwrite_file (nút "Tính từ file thô" của tab SKU FBM-monthly → --channel fbm).
    """
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from fbm_monthly_raw import compute_fbm_from_raw
    from fbm_monthly_db import upsert_fbm_month

    year, month = [int(p) for p in period.split('-')]
    conn = get_db_connection()
    store_id, store_name = resolve_store(conn, store_name_or_id)
    cur = conn.cursor()
    cur.execute("""
        SELECT data_source FROM accounting_fbm_monthly_store_summary WHERE store_id = %s AND year = %s AND month = %s
    """, (store_id, year, month))
    existing = cur.fetchone()
    if existing and existing[0] == 'file' and not overwrite_file:
        print(f"ℹ️ FBM {store_name} {period}: kỳ nạp từ file TỔNG KẾT — giữ nguyên (tính lại bằng --channel fbm)")
        conn.close()
        return False
    download_dir = raw_dir or os.path.join(DEFAULT_DOWNLOAD_ROOT, period, store_name)
    orders_file = find_file(download_dir, "02_AllOrders")
    trans_file = find_file(download_dir, "15_DateRangeTransactions")
    if not orders_file or not trans_file:
        raise FileNotFoundError(f"Thiếu 02_AllOrders / 15_DateRangeTransactions trong {download_dir}")
    ads_file = find_file(download_dir, "01_Portfolios") or find_file(download_dir, "05_Campaigns")
    result = compute_fbm_from_raw(
        conn, store_id, store_name, year, month, orders_file, trans_file,
        find_later_trans_files(download_dir, year, month), ads_file, read_transaction_rows,
    )
    if result is None:
        print(f"ℹ️ {store_name} không có BẢNG MÃ FBM — bỏ qua SKU FBM-monthly")
        conn.close()
        return False
    rows, summary = result
    print(f"📊 FBM {store_name} {period}: Revenue ${summary['revenue']:.2f} | Qty {summary['quantity']:.0f} | "
          f"SKU Profit ${summary['profit']:.2f} | Phí chủ store ${summary['owner_fee']:.2f}")
    print(f"FBM Net Profit (Store Total)   : ${summary['net_profit']:>14.2f}")
    if dry_run:
        conn.close()
        return False
    upsert_fbm_month(conn, store_id, year, month, rows, summary, None)
    conn.commit()
    conn.close()
    print("✅ FBM monthly ingestion completed successfully!")
    return True

def ingest_fbm_monthly_safe(store_name_or_id, period, raw_dir=None, dry_run=False):
    """Chạy FBM sau FBA: lỗi FBM không làm hỏng kết quả FBA đã ghi."""
    try:
        ingest_fbm_monthly(store_name_or_id, period, raw_dir=raw_dir, dry_run=dry_run)
    except Exception as e:
        print(f"⚠️ SKU FBM-monthly {period} lỗi: {e}")

def main():
    parser = argparse.ArgumentParser(description="Ingest monthly accounting data from raw crawler reports.")
    parser.add_argument("--store", required=True, help="Store name or ID (e.g. WARMSTOREY)")
    parser.add_argument("--month", required=True, help="Target month in YYYY-MM format (e.g. 2026-09)")
    parser.add_argument("--dir", required=False, help="Custom download directory path")
    parser.add_argument("--dry-run", action="store_true", help="Calculate without writing to database")
    parser.add_argument("--force", action="store_true", help="Force overwrite even if month already exists in DB")
    parser.add_argument("--no-refresh-prev", action="store_true", help="Không tính lại tháng trước sau khi nạp tháng này")
    parser.add_argument("--channel", choices=["all", "fba", "fbm"], default="all",
                        help="all: SKU Monthly FBA rồi SKU FBM-monthly; fbm: chỉ FBM (ghi đè cả kỳ nạp từ file TỔNG KẾT)")
    
    args = parser.parse_args()
    if args.channel == "fbm":
        ingest_fbm_monthly(args.store, args.month, raw_dir=args.dir, dry_run=args.dry_run, overwrite_file=True)
        return
    # Tháng trước tính lại TRƯỚC: phí thanh toán muộn nằm trong file tháng này, và hàng ra kho tháng trước
    # quyết định tồn đầu kỳ → Base Cost tháng này.
    if not args.dry_run and not args.no_refresh_prev and (args.force or not month_exists(args.store, args.month)):
        refresh_previous_month(args.store, args.month, raw_dir=args.dir)
    ingest_monthly(args.store, args.month, raw_dir=args.dir, dry_run=args.dry_run, force=args.force)
    if args.channel == "all":
        ingest_fbm_monthly_safe(args.store, args.month, raw_dir=args.dir, dry_run=args.dry_run)

if __name__ == '__main__':
    main()
