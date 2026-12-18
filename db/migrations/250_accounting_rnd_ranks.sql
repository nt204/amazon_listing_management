-- 250_accounting_rnd_ranks.sql
-- Rank nhân sự R&D (Intern / Fresher / Junior / Senior) cho bảng R&D / PIC IDEA ở tab KQKD.
-- Khóa chính là person_key (tên bỏ dấu, viết thường, chuẩn hoá khoảng trắng như personKey() ở frontend)
-- để dùng chung giữa chế độ All và từng store.

CREATE TABLE IF NOT EXISTS accounting_rnd_ranks (
  person_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  rank TEXT NOT NULL CHECK (rank IN ('Intern', 'Fresher', 'Junior', 'Senior')),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

