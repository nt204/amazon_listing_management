CREATE TABLE IF NOT EXISTS team_trello_boards (
  team_id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  board_name TEXT NOT NULL DEFAULT '',
  listing_source_list_id TEXT NOT NULL DEFAULT '',
  listing_target_list_id TEXT NOT NULL DEFAULT '',
  mockup_source_list_id TEXT NOT NULL DEFAULT '',
  mockup_target_list_id TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (team_id, board_id)
);

CREATE INDEX IF NOT EXISTS team_trello_boards_updated_at_idx
  ON team_trello_boards(team_id, updated_at DESC);

INSERT INTO team_trello_boards (
  team_id,
  board_id,
  board_name,
  listing_source_list_id,
  listing_target_list_id,
  mockup_source_list_id,
  mockup_target_list_id,
  created_by,
  updated_by,
  created_at,
  updated_at
)
SELECT DISTINCT ON (team_id, board_id)
  team_id,
  board_id,
  '',
  listing_source_list_id,
  listing_target_list_id,
  mockup_source_list_id,
  mockup_target_list_id,
  actor_id,
  actor_id,
  created_at,
  updated_at
FROM user_trello_settings
WHERE board_id <> ''
ORDER BY team_id, board_id, updated_at DESC
ON CONFLICT (team_id, board_id) DO NOTHING;
