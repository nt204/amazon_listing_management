-- 261_shopify_accounting.sql
-- Kế toán Shopify (mục Shopify dưới Accounting), tách riêng khỏi dữ liệu Amazon. Thay sheet "SHOPIFY - KẾ TOÁN TỔNG HỢP".
-- Nguồn dữ liệu: file export của Shopify / sheet kế toán (source = 'file'), sau này là API kế toán (source = 'api').
-- order_code = mã đơn chữ thường, bỏ dấu # (vd rv1332). Không lưu tên, email, địa chỉ khách.

CREATE TABLE IF NOT EXISTS shopify_stores (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  -- Chữ đứng đầu mã đơn (vd rv): chặn nạp nhầm file của store khác
  order_prefix TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO shopify_stores (name, order_prefix) VALUES ('Ranvibes', 'rv'), ('Fastpeace', NULL)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS shopify_orders (
  store_id INTEGER NOT NULL REFERENCES shopify_stores(id),
  order_code TEXT NOT NULL,
  ordered_at TIMESTAMP NOT NULL, -- giờ của store
  financial_status TEXT,
  fulfillment_status TEXT,
  currency TEXT,
  subtotal NUMERIC(14, 2),
  shipping NUMERIC(14, 2),
  taxes NUMERIC(14, 2),
  discount NUMERIC(14, 2),
  total NUMERIC(14, 2),
  refunded NUMERIC(14, 2),
  cancelled_at TIMESTAMP,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, order_code)
);
CREATE INDEX IF NOT EXISTS shopify_orders_date_idx ON shopify_orders (ordered_at DESC);

CREATE TABLE IF NOT EXISTS shopify_order_lines (
  store_id INTEGER NOT NULL,
  order_code TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  sku TEXT,
  title TEXT NOT NULL DEFAULT '',
  vendor TEXT,
  quantity INTEGER NOT NULL DEFAULT 0,
  unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  is_tip BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (store_id, order_code, line_no),
  FOREIGN KEY (store_id, order_code) REFERENCES shopify_orders (store_id, order_code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS shopify_transactions (
  id BIGSERIAL PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES shopify_stores(id),
  txn_key TEXT NOT NULL,
  txn_at TIMESTAMP NOT NULL, -- giờ của store
  type TEXT NOT NULL,
  order_code TEXT,
  amount NUMERIC(14, 2) NOT NULL,
  fee NUMERIC(14, 2) NOT NULL,
  net NUMERIC(14, 2) NOT NULL,
  currency TEXT,
  presentment_amount NUMERIC(14, 2),
  presentment_currency TEXT,
  card_brand TEXT,
  payout_status TEXT,
  payout_date DATE,
  source TEXT NOT NULL DEFAULT 'file',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, txn_key)
);
CREATE INDEX IF NOT EXISTS shopify_transactions_date_idx ON shopify_transactions (txn_at DESC);
CREATE INDEX IF NOT EXISTS shopify_transactions_order_idx ON shopify_transactions (store_id, order_code);

-- Chi phí quảng cáo theo ngày; spend luôn là số dương. campaign để dò SKU trong tên campaign.
CREATE TABLE IF NOT EXISTS shopify_ads_daily (
  id BIGSERIAL PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES shopify_stores(id),
  day DATE NOT NULL,
  campaign TEXT NOT NULL DEFAULT '',
  spend NUMERIC(14, 2) NOT NULL,
  source TEXT NOT NULL DEFAULT 'file',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, day, campaign, source)
);

-- Base cost theo mã đơn. raw_code giữ mã gốc: "RS-rv1011", "rv1046R1" là hàng gửi lại của đơn rv1011 / rv1046.
CREATE TABLE IF NOT EXISTS shopify_base_costs (
  id BIGSERIAL PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES shopify_stores(id),
  order_code TEXT NOT NULL,
  raw_code TEXT NOT NULL,
  is_reship BOOLEAN NOT NULL DEFAULT FALSE,
  cost NUMERIC(14, 2) NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shopify_base_costs_order_idx ON shopify_base_costs (store_id, order_code);

CREATE TABLE IF NOT EXISTS shopify_sku_map (
  id BIGSERIAL PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES shopify_stores(id),
  sku TEXT NOT NULL,
  mockup TEXT,
  pic_mkt TEXT,
  pic_idea TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, sku)
);

-- Quyền "shopify": mở sẵn cho Admin và Kế toán; vai trò khác bật ở Cài đặt → Phân quyền.
UPDATE app_roles SET allowed_features = array_append(allowed_features, 'shopify')
WHERE id IN ('admin', 'accountant') AND NOT ('shopify' = ANY(allowed_features));

UPDATE app_users SET allowed_features = array_append(allowed_features, 'shopify')
WHERE allowed_features IS NOT NULL AND NOT ('shopify' = ANY(allowed_features))
  AND (role = 'admin' OR (role = 'accountant' AND NOT COALESCE(custom_features, FALSE)));
