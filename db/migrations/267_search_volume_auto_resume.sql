-- 267_search_volume_auto_resume.sql
-- Lượt quét H10 (Search Volume / rank) bấm từ web chạy trong tiến trình web: deploy khởi động lại app thì tự chạy tiếp.
-- auto_resume: lượt được phép tự chạy tiếp (lượt chạy bằng script thì không). forced_since: mốc của lượt "crawl lại từ đầu",
-- giữ lại để lượt chạy tiếp không coi ASIN quét trước mốc đó là đã xong. resume_count: số lần tự chạy tiếp liền nhau mà
-- không quét thêm được ASIN nào (chặn vòng lặp khi lượt quét làm sập app).
ALTER TABLE ppc_search_volume_sync_runs
  ADD COLUMN IF NOT EXISTS auto_resume BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS forced_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resume_count INTEGER NOT NULL DEFAULT 0;
