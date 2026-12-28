-- Giá vốn về kho và phí FBA do team điền trên màn AI R&D cho phôi mới, khi file sup và Bảng mã chưa có số.
-- Một dòng cho mỗi store × phôi: điền ở một ý thì mọi ý cùng phôi của store dùng chung.
CREATE TABLE IF NOT EXISTS rnd_phoi_costs (
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  phoi TEXT NOT NULL,
  base NUMERIC(10, 2) CHECK (base > 0),
  fba NUMERIC(10, 2) CHECK (fba > 0),
  updated_by TEXT NOT NULL,
  updated_by_name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, phoi)
);
