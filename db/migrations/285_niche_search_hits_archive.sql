-- Danh sách gốc Amazon (kết quả search trước khi lọc) của lượt quét xong gần nhất mỗi ngách, giữ 7 ngày: đổi bộ lọc thì
-- lọc lại từ đây, không crawl lại Amazon (scripts/niche-refilter-archived.ts).
-- Tách khỏi niche_watch_resume_hits: có dòng ở bảng đó nghĩa là ngách đang quét dở, máy quét sẽ lấy chạy tiếp.
CREATE TABLE IF NOT EXISTS niche_search_hits_archive (
  watch_item_id UUID PRIMARY KEY REFERENCES niche_watch_items(id) ON DELETE CASCADE,
  hits JSONB NOT NULL,
  -- Lúc crawl Amazon (không phải lúc lọc lại) → lọc lại nhiều lần không kéo dài hạn giữ
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS niche_search_hits_archive_saved_at_idx ON niche_search_hits_archive (saved_at);
