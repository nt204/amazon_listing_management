-- 276_live_inventory_price.sql
-- Báo cáo FBA Inventory (File 06): giá bán (your-price), để ước tiền thanh lý ở tab TỒN (5% giá bán trừ phí Amazon).
-- Không sửa dữ liệu cũ: ngày nạp trước migration này để NULL.
ALTER TABLE accounting_live_inventory ADD COLUMN IF NOT EXISTS your_price NUMERIC(12, 2);
ALTER TABLE accounting_live_inventory_daily ADD COLUMN IF NOT EXISTS your_price NUMERIC(12, 2);
