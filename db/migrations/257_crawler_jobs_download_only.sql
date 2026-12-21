-- 257_crawler_jobs_download_only.sql
-- Lệnh crawl chỉ tải file về máy Mac, KHÔNG nạp vào database / R2 / báo cáo.
ALTER TABLE accounting_crawler_jobs ADD COLUMN IF NOT EXISTS download_only BOOLEAN NOT NULL DEFAULT FALSE;
