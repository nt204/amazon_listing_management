-- AI R&D tách một store thành hai mục FBA và FBM (ví dụ FASTPEACE-FBA, FASTPEACE-FBM). Mục con có id riêng; mọi bảng rnd_* của AI R&D theo store ghi id này vào store_id.
-- Store không tách thì id của mục chính là id trong bảng stores, nên dữ liệu cũ giữ nguyên. Tách bằng: bash scripts/rnd-store.sh tach-kenh --store=X --ghi
CREATE TABLE IF NOT EXISTS rnd_store_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('FBA', 'FBM')),
  UNIQUE (store_id, channel)
);
-- base_id, base_name: store thật bên kế toán.
CREATE OR REPLACE VIEW rnd_stores AS
  SELECT s.id, s.name, s.status, s.id AS base_id, s.name AS base_name, NULL::text AS channel
  FROM stores s WHERE NOT EXISTS (SELECT 1 FROM rnd_store_channels c WHERE c.store_id = s.id)
  UNION ALL
  SELECT c.id, s.name || '-' || c.channel, s.status, s.id, s.name, c.channel
  FROM rnd_store_channels c JOIN stores s ON s.id = c.store_id;
-- store_id giờ có thể là id của mục con nên không trỏ thẳng vào stores được nữa.
ALTER TABLE rnd_store_reports DROP CONSTRAINT IF EXISTS rnd_store_reports_store_id_fkey;
ALTER TABLE rnd_store_drafts DROP CONSTRAINT IF EXISTS rnd_store_drafts_store_id_fkey;
ALTER TABLE rnd_store_stock DROP CONSTRAINT IF EXISTS rnd_store_stock_store_id_fkey;
ALTER TABLE rnd_pair_history DROP CONSTRAINT IF EXISTS rnd_pair_history_store_id_fkey;
ALTER TABLE rnd_phoi_costs DROP CONSTRAINT IF EXISTS rnd_phoi_costs_store_id_fkey;
ALTER TABLE rnd_agent_stores DROP CONSTRAINT IF EXISTS rnd_agent_stores_store_id_fkey;
ALTER TABLE rnd_agent_batches DROP CONSTRAINT IF EXISTS rnd_agent_batches_store_id_fkey;
