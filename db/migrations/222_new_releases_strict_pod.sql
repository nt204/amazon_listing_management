-- New Releases: bỏ hàng xưởng trông giống POD khỏi kết quả đã quét (in tràn/3D lên áo may sẵn, tất, đồ len, thêu,
-- đính đá, mặt nạ, đồ ngủ, set nhiều món). Cùng nghĩa NON_POD_TITLE_RE (lib/niche-research/filters.ts); lượt mới lọc
-- sẵn qua NR_FILTERS.strictPod.
DELETE FROM nr_items
WHERE COALESCE(NULLIF(data->'metrics'->>'title', ''), data->'hit'->>'title', '') ~* (
  '\y(socks?|balaclavas?|ski masks?|face masks?|pajamas?|pyjamas?|loungewear|lounge pants|boxers?|briefs|underwear|'
  || 'button[- ]?(down|up)|button shirts?|hawaiian|knit(ted)?|crochet|embroider(ed|y)|rhinestones?|sequins?|'
  || '3d (print(ed)?|graphic|realistic|digital)|all[- ]over print(ed)?|costumes?|cosplay|leggings|plaid|quarter zip|zipper|velvet|fur trim|hairy|pullover sweater|wristlet|beaded|gift set|'
  || '\d+ (pairs?|pack|pcs|pieces)|set of \d+)\y'
);

UPDATE nr_runs r SET kept = (SELECT count(*) FROM nr_items i WHERE i.run_id = r.id)
WHERE r.status = 'completed';
