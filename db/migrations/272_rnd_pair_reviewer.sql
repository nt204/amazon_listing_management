-- Người R&D bấm "Làm" / "Bỏ" trên màn AI R&D. reviewed_by có giá trị = quyết định của người, không phải của lệnh quét hay của AI.
ALTER TABLE rnd_pair_history ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE rnd_pair_history ADD COLUMN IF NOT EXISTS reviewed_by_name TEXT;
