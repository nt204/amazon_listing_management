-- 249_accounting_orders_fbm_covering_idx.sql
-- Partial covering index cho truy vấn Basecost FBM (kênh Merchant) giúp Index-Only Scan theo store_id.
CREATE INDEX IF NOT EXISTS idx_accounting_orders_fbm_store_order_inc
  ON accounting_orders (store_id, amazon_order_id)
  INCLUDE (date, sku, asin, quantity, order_status)
  WHERE fulfillment_channel = 'Merchant';
