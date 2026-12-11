-- New Releases: bắt thêm hàng bán theo số lượng viết liền ("2500Pcs", "100PCS", "3-Pack", "100 Sheets", "5 Rolls").
DELETE FROM nr_items
WHERE COALESCE(data->'metrics'->>'title', '') ~* (
  '\y(socks?|balaclavas?|ski masks?|face masks?|pajamas?|pyjamas?|loungewear|lounge pants|boxers?|briefs|underwear|'
  || 'button[- ]?(down|up)|button shirts?|hawaiian|knit(ted)?|crochet|embroider(ed|y)|rhinestones?|sequins?|'
  || '3d (print(ed)?|graphic|realistic|digital)|all[- ]over print(ed)?|costumes?|cosplay|leggings|plaid|quarter zip|zipper|velvet|fur trim|hairy|pullover sweater|wristlet|beaded|gift set|'
  || '\d+[- ]?(pairs?|packs?|pcs|pieces|sheets|rolls|count|ct)|set of \d+)\y'
)
   OR COALESCE(data->'hit'->>'title', '') ~* (
  '\y(socks?|balaclavas?|ski masks?|face masks?|pajamas?|pyjamas?|loungewear|lounge pants|boxers?|briefs|underwear|'
  || 'button[- ]?(down|up)|button shirts?|hawaiian|knit(ted)?|crochet|embroider(ed|y)|rhinestones?|sequins?|'
  || '3d (print(ed)?|graphic|realistic|digital)|all[- ]over print(ed)?|costumes?|cosplay|leggings|plaid|quarter zip|zipper|velvet|fur trim|hairy|pullover sweater|wristlet|beaded|gift set|'
  || '\d+[- ]?(pairs?|packs?|pcs|pieces|sheets|rolls|count|ct)|set of \d+)\y'
);

UPDATE nr_runs r SET kept = (SELECT count(*) FROM nr_items i WHERE i.run_id = r.id)
WHERE r.status = 'completed';
