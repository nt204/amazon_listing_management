-- New Releases: lọc lại hàng xưởng theo CẢ tên SellerSprite lẫn tên trên trang Amazon (222 chỉ xét một tên:
-- B0HM37SGG1 tên SellerSprite ngắn không có "Button-Down" nên lọt).
DELETE FROM nr_items
WHERE COALESCE(data->'metrics'->>'title', '') ~* (
  '\y(socks?|balaclavas?|ski masks?|face masks?|pajamas?|pyjamas?|loungewear|lounge pants|boxers?|briefs|underwear|'
  || 'button[- ]?(down|up)|button shirts?|hawaiian|knit(ted)?|crochet|embroider(ed|y)|rhinestones?|sequins?|'
  || '3d (print(ed)?|graphic|realistic|digital)|all[- ]over print(ed)?|costumes?|cosplay|leggings|plaid|quarter zip|zipper|velvet|fur trim|hairy|pullover sweater|wristlet|beaded|gift set|'
  || '\d+ (pairs?|pack|pcs|pieces)|set of \d+)\y'
)
   OR COALESCE(data->'hit'->>'title', '') ~* (
  '\y(socks?|balaclavas?|ski masks?|face masks?|pajamas?|pyjamas?|loungewear|lounge pants|boxers?|briefs|underwear|'
  || 'button[- ]?(down|up)|button shirts?|hawaiian|knit(ted)?|crochet|embroider(ed|y)|rhinestones?|sequins?|'
  || '3d (print(ed)?|graphic|realistic|digital)|all[- ]over print(ed)?|costumes?|cosplay|leggings|plaid|quarter zip|zipper|velvet|fur trim|hairy|pullover sweater|wristlet|beaded|gift set|'
  || '\d+ (pairs?|pack|pcs|pieces)|set of \d+)\y'
);

UPDATE nr_runs r SET kept = (SELECT count(*) FROM nr_items i WHERE i.run_id = r.id)
WHERE r.status = 'completed';
