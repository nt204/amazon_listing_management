-- Lượt máy quét lỗi SAU khi đã crawl xong Amazon (SellerSprite chặn / lỗi mạng, AI lỗi): giữ kết quả search Amazon của
-- ngách để lần quét lại chạy tiếp từ bước SellerSprite, không crawl lại Amazon (lib/niche-research/watch-store.ts).
-- Bảng riêng (không thêm cột vào niche_watch_items: danh sách ngách SELECT w.* sẽ kéo theo JSON lớn).
-- Xoá khi lượt xong; quá 48 giờ thì không dùng (crawl lại) và bị dọn ở lượt lưu sau.
CREATE TABLE IF NOT EXISTS niche_watch_resume_hits (
  watch_item_id UUID PRIMARY KEY REFERENCES niche_watch_items(id) ON DELETE CASCADE,
  hits JSONB NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
