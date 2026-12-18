-- 248_fbm_order_costs_base_id_idx.sql
-- Expression index giúp JOIN/lọc theo Order ID gốc (bỏ tiền tố RS-/RS-RS-) dùng được index thay vì Seq Scan.
CREATE INDEX IF NOT EXISTS idx_fbm_order_costs_base_order_id
  ON accounting_fbm_order_costs (regexp_replace(order_id, '^(RS-)+', '', 'i'));
