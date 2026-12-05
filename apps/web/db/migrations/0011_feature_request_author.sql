ALTER TABLE "feature_request" DROP CONSTRAINT IF EXISTS "feature_request_name_len";

ALTER TABLE "feature_request" ADD COLUMN IF NOT EXISTS "authorUserId" text;
ALTER TABLE "feature_request" ADD COLUMN IF NOT EXISTS "authorEmail" text;
ALTER TABLE "feature_request" ADD COLUMN IF NOT EXISTS "authorImage" text;

DO $$ BEGIN
  ALTER TABLE "feature_request"
    ADD CONSTRAINT "feature_request_authorUserId_user_id_fk"
    FOREIGN KEY ("authorUserId") REFERENCES "user"("id")
    ON DELETE set null ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "feature_request_author_idx"
  ON "feature_request" ("authorUserId");
