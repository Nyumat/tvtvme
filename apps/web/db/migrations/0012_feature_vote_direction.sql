ALTER TABLE "feature_vote" ADD COLUMN IF NOT EXISTS "direction" integer DEFAULT 1 NOT NULL;

DO $$ BEGIN
  ALTER TABLE "feature_vote"
    ADD CONSTRAINT "feature_vote_direction_check"
    CHECK ("direction" in (1, -1));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "feature_request" DROP CONSTRAINT IF EXISTS "feature_request_vote_count_nonneg";
