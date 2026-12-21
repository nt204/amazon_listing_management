-- Lưu kế hoạch mục tiêu đầu năm (Bảng 2 ở tab Plan KPI Kinh doanh), tách biệt với cột plan (kế hoạch thực tế đã điều chỉnh trong năm).
ALTER TABLE accounting_kpi_store_plans
  ADD COLUMN IF NOT EXISTS initial_plan JSONB,
  ADD COLUMN IF NOT EXISTS initial_source TEXT,
  ADD COLUMN IF NOT EXISTS initial_updated_by TEXT,
  ADD COLUMN IF NOT EXISTS initial_updated_at TIMESTAMPTZ;
