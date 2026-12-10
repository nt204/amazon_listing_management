-- Nhịp gọi SellerSprite chung cho mọi luồng quét + web (lib/niche-research/sellersprite-pace.ts).
-- 08–10/12/2026: 4 luồng gọi dồn ~2.600 lượt/giờ (keyword ngược gọi liền không nghỉ) → SellerSprite chặn
-- "ERR_ROBOT_CHECK too many requests" nhiều giờ. Mỗi lượt gọi giữ một suất: next_at = mốc sớm nhất suất kế tiếp được gọi.
CREATE TABLE IF NOT EXISTS sellersprite_pace (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hour_start TIMESTAMPTZ NOT NULL DEFAULT date_trunc('hour', NOW()),
  hour_calls INT NOT NULL DEFAULT 0,
  prev_hour_calls INT NOT NULL DEFAULT 0
);
