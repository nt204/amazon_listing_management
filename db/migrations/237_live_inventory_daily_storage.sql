-- 237_live_inventory_daily_storage.sql
-- Lưu cột estimated-storage-cost-next-month và tổng 8 cột estimated-ais-* (Aged Inventory Surcharge 181+ ngày)
-- vào bảng ảnh chụp mới nhất và bảng lịch sử tồn kho từng ngày.
ALTER TABLE accounting_live_inventory
  ADD COLUMN IF NOT EXISTS estimated_ais_cost NUMERIC(14, 4);

ALTER TABLE accounting_live_inventory_daily
  ADD COLUMN IF NOT EXISTS estimated_storage_cost NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS estimated_ais_cost NUMERIC(14, 4);

-- Bù cho ảnh chụp mới nhất đang có trong accounting_live_inventory
UPDATE accounting_live_inventory_daily d
SET estimated_storage_cost = l.estimated_storage_cost,
    estimated_ais_cost = l.estimated_ais_cost
FROM accounting_live_inventory l
WHERE d.store_id = l.store_id
  AND d.source = l.source
  AND d.sku = l.sku
  AND d.snapshot_date = (l.imported_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1
  AND (
    (d.estimated_storage_cost IS NULL AND l.estimated_storage_cost IS NOT NULL)
    OR (d.estimated_ais_cost IS NULL AND l.estimated_ais_cost IS NOT NULL)
  );
