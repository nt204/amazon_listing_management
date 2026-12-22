-- 262_fbm_order_cost_flashship_sup.sql
-- File Order_<số>.xlsx là mẫu export của Flashship (Order Code + Shipment Method + Total Fee, xem detectFactorySup).
-- Migration 245 để NULL nên cột Sup vẫn theo Bảng mã FBM; điền lại cho các đơn đã nhập.

UPDATE accounting_fbm_order_costs
SET factory_sup = 'Flashship'
WHERE source = 'file' AND factory_sup IS NULL
  AND file_name ~* '^Order_[0-9]+( ?\([0-9]+\))?\.xlsx$';
