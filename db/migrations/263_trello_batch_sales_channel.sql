-- Kênh FBA/FBM người dùng chọn khi tạo batch listing; NULL = batch cũ, theo kênh của template.
ALTER TABLE trello_listing_batches ADD COLUMN IF NOT EXISTS sales_channel TEXT;
