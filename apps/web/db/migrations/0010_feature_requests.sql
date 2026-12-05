CREATE TABLE IF NOT EXISTS "feature_request" (
  "id" text PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "authorName" text,
  "voterKey" text NOT NULL,
  "ipHash" text,
  "voteCount" integer DEFAULT 1 NOT NULL,
  "createdAt" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "feature_request_title_len" CHECK (char_length("title") between 4 and 80),
  CONSTRAINT "feature_request_body_len" CHECK ("body" is null or char_length("body") <= 400),
  CONSTRAINT "feature_request_name_len" CHECK ("authorName" is null or char_length("authorName") <= 32),
  CONSTRAINT "feature_request_vote_count_nonneg" CHECK ("voteCount" >= 0)
);

CREATE TABLE IF NOT EXISTS "feature_vote" (
  "requestId" text NOT NULL,
  "voterKey" text NOT NULL,
  "createdAt" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "feature_vote_request_voter_pk" PRIMARY KEY ("requestId", "voterKey")
);

DO $$ BEGIN
  ALTER TABLE "feature_vote"
    ADD CONSTRAINT "feature_vote_requestId_feature_request_id_fk"
    FOREIGN KEY ("requestId") REFERENCES "feature_request"("id")
    ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "feature_request_title_lower_idx"
  ON "feature_request" (lower("title"));
CREATE INDEX IF NOT EXISTS "feature_request_top_idx"
  ON "feature_request" ("voteCount", "createdAt");
CREATE INDEX IF NOT EXISTS "feature_request_new_idx"
  ON "feature_request" ("createdAt");
CREATE INDEX IF NOT EXISTS "feature_request_voter_created_idx"
  ON "feature_request" ("voterKey", "createdAt");
CREATE INDEX IF NOT EXISTS "feature_request_ip_created_idx"
  ON "feature_request" ("ipHash", "createdAt");
CREATE INDEX IF NOT EXISTS "feature_vote_voter_created_idx"
  ON "feature_vote" ("voterKey", "createdAt");
