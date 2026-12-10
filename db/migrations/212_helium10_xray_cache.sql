-- 212_helium10_xray_cache.sql
-- Bộ nhớ Helium 10 Xray (lib/helium10-xray-cache.ts): mỗi lượt gọi Xray (tốn hạn mức) lưu NGUYÊN VĂN phản hồi của từng
-- ASIN — số con, số cả nhóm, lịch sử ngày, BSR, giá, biến thể — để không phải tra lại. ASIN tra trong 14 ngày (không có
-- số liệu: 30 ngày) thì dùng lại, không gọi Xray.
CREATE TABLE IF NOT EXISTS helium10_xray_cache (
  asin TEXT PRIMARY KEY,
  -- Xray có số liệu cho ASIN (parseXray khác null)
  found BOOLEAN NOT NULL,
  -- Nguyên văn phần của ASIN trong phản hồi /rta/black-box/sales ({ data: {...} }); null = Xray không trả ASIN này
  raw JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
