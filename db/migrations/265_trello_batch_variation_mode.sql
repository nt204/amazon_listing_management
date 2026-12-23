-- 'single' = mỗi thẻ một listing riêng; NULL = tự gộp các thẻ cùng phần đầu SKU thành parent/child.
ALTER TABLE trello_listing_batches ADD COLUMN IF NOT EXISTS variation_mode TEXT;
