-- 266_shopify_api_sync.sql
-- Đồng bộ đơn + giao dịch Payments thẳng từ Shopify. Store có shop_domain thì lấy qua API (SHOPIFY_CLIENT_ID / SECRET).
ALTER TABLE shopify_stores
  ADD COLUMN IF NOT EXISTS shop_domain TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;

UPDATE shopify_stores SET shop_domain = '2vfhau-tt.myshopify.com' WHERE name = 'Ranvibes' AND shop_domain IS NULL;
