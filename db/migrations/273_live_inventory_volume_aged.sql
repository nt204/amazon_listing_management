-- 273_live_inventory_volume_aged.sql
-- Báo cáo FBA Inventory (File 06): thể tích và phụ phí tồn kho lâu tách theo 8 khoảng tuổi hàng, cho tab TỒN.
-- Không sửa dữ liệu cũ: ngày nạp trước migration này để NULL (estimated_ais_cost chỉ có số tổng, không tách ngược được).
ALTER TABLE accounting_live_inventory
  ADD COLUMN IF NOT EXISTS item_volume NUMERIC(14, 6),
  ADD COLUMN IF NOT EXISTS storage_volume NUMERIC(16, 6),
  ADD COLUMN IF NOT EXISTS ais_181_210 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_211_240 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_241_270 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_271_300 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_301_330 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_331_365 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_366_455 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_456_plus NUMERIC(14, 4);

ALTER TABLE accounting_live_inventory_daily
  ADD COLUMN IF NOT EXISTS item_volume NUMERIC(14, 6),
  ADD COLUMN IF NOT EXISTS storage_volume NUMERIC(16, 6),
  ADD COLUMN IF NOT EXISTS ais_181_210 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_211_240 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_241_270 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_271_300 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_301_330 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_331_365 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_366_455 NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS ais_456_plus NUMERIC(14, 4);
