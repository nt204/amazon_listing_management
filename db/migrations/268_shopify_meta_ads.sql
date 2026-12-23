-- 268_shopify_meta_ads.sql
-- Chi phí + doanh thu quảng cáo lấy thẳng từ Meta (META_ADS_TOKEN, chỉ quyền ads_read), source = 'api'.
-- meta_ad_accounts: các tài khoản quảng cáo của store. revenue: giá trị mua hàng Meta ghi nhận cho quảng cáo (tính ACOS).
ALTER TABLE shopify_stores ADD COLUMN IF NOT EXISTS meta_ad_accounts TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE shopify_ads_daily ADD COLUMN IF NOT EXISTS revenue NUMERIC(14, 2) NOT NULL DEFAULT 0;

UPDATE shopify_stores SET meta_ad_accounts = '{1789690462227721,3174374869418680}' WHERE name = 'Ranvibes' AND meta_ad_accounts = '{}';
UPDATE shopify_stores SET meta_ad_accounts = '{1696824969109230}' WHERE name = 'Fastpeace' AND meta_ad_accounts = '{}';
