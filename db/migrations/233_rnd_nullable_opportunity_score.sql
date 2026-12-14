-- Allow opportunity_score to be NULL when direct market evidence is insufficient
ALTER TABLE rnd_opportunities
  ALTER COLUMN opportunity_score DROP NOT NULL;
