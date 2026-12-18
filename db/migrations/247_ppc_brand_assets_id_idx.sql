-- Tra video theo Asset ID (bỏ phần :version_v1) dùng index, không quét cả bảng khi nhiều brand.
CREATE INDEX IF NOT EXISTS ppc_brand_assets_base_id_idx ON ppc_brand_assets (brand_entity_id, (split_part(asset_id, ':', 1)));
