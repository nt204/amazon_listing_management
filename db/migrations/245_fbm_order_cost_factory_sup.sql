-- 245_fbm_order_cost_factory_sup.sql
-- Basecost FBM: lưu xưởng của file đơn xưởng (nhận theo mẫu file: Dreamship / Printway / Printbelle / Merchize).
-- Bảng Basecost FBM: đơn đã có file xưởng thì cột Sup + lọc Sup theo xưởng của file, còn lại theo Bảng mã FBM.
-- File Order_*.xlsx / sheet "ĐẦU VÀO FBM PW" / dán tay trộn nhiều xưởng → NULL.

ALTER TABLE accounting_fbm_order_costs ADD COLUMN IF NOT EXISTS factory_sup TEXT;

-- Dữ liệu đã nhập: suy từ tên file export của từng xưởng (giống detectFactorySup theo cột)
UPDATE accounting_fbm_order_costs
SET factory_sup = CASE
  WHEN file_name ~* '^order_exported_data' THEN 'Printway'
  WHEN file_name ~* '^export_order_info' THEN 'Printbelle'
  WHEN file_name ~* 'merchize\.store' THEN 'Merchize'
  WHEN file_name ~* '^Orders( \(\d+\))?\.xlsx$' THEN 'Dreamship'
END
WHERE source = 'file' AND factory_sup IS NULL
  AND file_name ~* '^(order_exported_data|export_order_info|Orders( \(\d+\))?\.xlsx$)|merchize\.store';
