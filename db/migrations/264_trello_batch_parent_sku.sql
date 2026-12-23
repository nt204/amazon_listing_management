-- SKU parent có sẵn trên Amazon mà batch gắn các biến thể vào; NULL = tạo parent mới cho từng bộ SKU.
ALTER TABLE trello_listing_batches ADD COLUMN IF NOT EXISTS parent_sku TEXT;
