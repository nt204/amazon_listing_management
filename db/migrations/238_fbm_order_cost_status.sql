-- 238_fbm_order_cost_status.sql
-- Basecost FBM: lưu cột Status của file đơn xưởng (Order_*.xlsx Status, Printway OrderStatus, Printbelle Order_Status,
-- Merchize Fulfillment status). Đơn xưởng đã hủy (CANCELED / canceled / Cancelled…) hoặc hoàn 100%
-- (REFUNDED - Refund 100%…, Payment status = refunded) vẫn giữ dòng để xem, nhưng không tính basecost.
-- REQUEST_REFUND (chưa duyệt), hoàn một phần vẫn tính.
-- Dữ liệu nhập trước đây chưa có Status: nhập lại file đơn xưởng để cập nhật.

ALTER TABLE accounting_fbm_order_costs ADD COLUMN IF NOT EXISTS factory_status TEXT;

-- Giữ khớp với isFbmCostExcluded (lib/accounting/fbm-order-cost-parse.ts)
CREATE OR REPLACE FUNCTION accounting_fbm_cost_excluded(status TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(status ~* '^\s*CANCEL' OR status ~* '^\s*REFUNDED\M.*\m100\s*%' OR status ~* '^\s*REFUNDED\s*$', false)
$$;
