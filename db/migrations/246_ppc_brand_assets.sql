-- Thư viện Brand Asset (video / logo / ảnh) của từng brand, nạp từ sheet "Brand Assets Data" trong bulk file Amazon.
-- Lên camp SB05 chọn video bằng asset_name → lấy asset_id (Video Media IDs), asset_url dùng để xem trước.
CREATE TABLE IF NOT EXISTS ppc_brand_assets (
  brand_entity_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  asset_type TEXT NOT NULL DEFAULT '',
  asset_name TEXT NOT NULL DEFAULT '',
  asset_url TEXT NOT NULL DEFAULT '',
  brand_name TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (brand_entity_id, asset_id)
);
CREATE INDEX IF NOT EXISTS ppc_brand_assets_type_idx ON ppc_brand_assets (brand_entity_id, asset_type);
