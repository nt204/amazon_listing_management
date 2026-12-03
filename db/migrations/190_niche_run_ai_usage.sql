-- 190_niche_run_ai_usage.sql
-- Token AI (phân loại tiêu đề + xem ảnh) của mỗi lượt nghiên cứu ngách, theo model:
-- {"gemini-3.5-flash-lite": {"calls": 3, "promptTokens": 12000, "completionTokens": 3000}}.
-- Tiền tính lúc đọc theo bảng giá (lib/niche-research/ai-usage.ts) để đổi giá thì số cũ cũng đúng theo.
ALTER TABLE niche_research_runs ADD COLUMN IF NOT EXISTS ai_usage JSONB;
