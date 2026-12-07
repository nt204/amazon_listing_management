-- Phôi tự thêm cho Nghiên cứu ngách (trang Quản lý quét → Từ điển). Gộp với phôi của Accounting
-- (Bảng Mã SKU + bảng giá vốn) khi gợi ý ô "Phôi"; không ghi ngược sang Accounting.
CREATE TABLE IF NOT EXISTS niche_product_types (
  name TEXT PRIMARY KEY,            -- chữ thường, gộp khoảng trắng (vd "wooden sign")
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
