-- Một lần bấm có thể gồm nhiều phôi: mỗi thẻ mang template của phôi mình. NULL = dùng template của batch.
ALTER TABLE trello_listing_batch_items ADD COLUMN IF NOT EXISTS template_id TEXT;
