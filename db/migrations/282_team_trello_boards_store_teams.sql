ALTER TABLE team_trello_boards
  ADD COLUMN IF NOT EXISTS store_teams TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS team_trello_boards_store_teams_idx
  ON team_trello_boards USING GIN (store_teams);

UPDATE team_trello_boards b
SET store_teams = sub.teams
FROM (
  SELECT a.team_id, a.actor_id, array_agg(DISTINCT a.store_team ORDER BY a.store_team) AS teams
  FROM accounting_user_access a
  GROUP BY a.team_id, a.actor_id
) sub
WHERE b.team_id = sub.team_id
  AND b.created_by = sub.actor_id
  AND cardinality(b.store_teams) = 0;
