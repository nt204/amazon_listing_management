-- Ảnh chụp biểu đồ Search Volume trên trang Helium 10, mở ra khi bấm vào từ khoá ở màn AI R&D (lệnh: scripts/rnd-store.sh chup).
-- Mỗi từ khoá giữ một ảnh mới nhất, WebP khoảng 40 KB nên lưu thẳng trong bảng.
CREATE TABLE IF NOT EXISTS keyword_volume_shots (
  marketplace TEXT NOT NULL,
  keyword_norm TEXT NOT NULL,
  image BYTEA NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (marketplace, keyword_norm)
);
