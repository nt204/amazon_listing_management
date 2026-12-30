-- Lịch tuần của Agent R&D: days = các thứ chạy (1 = thứ Hai … 7 = Chủ nhật), last_slot = lượt lịch gần nhất đã xử lý (giờ VN).
ALTER TABLE rnd_agent_stores ADD COLUMN IF NOT EXISTS days SMALLINT[] NOT NULL DEFAULT '{}';
ALTER TABLE rnd_agent_stores ADD COLUMN IF NOT EXISTS last_slot DATE;
