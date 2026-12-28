-- 275_product_weights.sql
-- Cân nặng + size tier từng FNSKU, lấy từ báo cáo Monthly Storage Fees của Amazon (File 14), giữ số của tháng mới nhất.
-- Dùng tính phí removal / liquidation ở tab TỒN.
CREATE TABLE IF NOT EXISTS accounting_product_weights (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  fnsku TEXT NOT NULL,
  weight_lb NUMERIC(10, 4) NOT NULL,
  size_tier TEXT NOT NULL,
  month_of_charge TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, fnsku)
);
