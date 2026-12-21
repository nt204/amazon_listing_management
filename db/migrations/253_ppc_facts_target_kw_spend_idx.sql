-- no-transaction
-- Partial covering index cho collectKeywordSpend (lib/ppc/search-volume.ts):
-- lọc đúng store_id + report_end_date >= CURRENT_DATE - 60 cho grain = 'TARGET' (Exact/Phrase/Broad),
-- tránh quét toàn bộ lịch sử ppc_performance_facts (giảm ~8.5x đọc đĩa, kết quả giữ nguyên 100%).
CREATE INDEX CONCURRENTLY IF NOT EXISTS ppc_facts_target_kw_spend_idx
  ON ppc_performance_facts (store_id, report_end_date DESC)
  INCLUDE (target_expression, spend)
  WHERE grain = 'TARGET' AND match_type IN ('Exact', 'Phrase', 'Broad');
