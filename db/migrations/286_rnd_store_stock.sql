-- Tồn kho cho màn AI R&D, tính lại mỗi ngày (scripts/rnd-stock-daily.sh). Bảng riêng để không sửa bản báo cáo AI đã lập.
CREATE TABLE IF NOT EXISTS rnd_store_stock (
  store_id UUID PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  as_of DATE NOT NULL,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
