ALTER TABLE "watchlist" ADD COLUMN IF NOT EXISTS "contentCatalog" text DEFAULT 'tmdb' NOT NULL;
ALTER TABLE "watchlist" ADD COLUMN IF NOT EXISTS "anilistId" integer;
ALTER TABLE "watchlist" ADD COLUMN IF NOT EXISTS "tmdbId" integer;

ALTER TABLE "playback_progress" ADD COLUMN IF NOT EXISTS "contentCatalog" text DEFAULT 'tmdb' NOT NULL;
ALTER TABLE "playback_progress" ADD COLUMN IF NOT EXISTS "anilistId" integer;
ALTER TABLE "playback_progress" ADD COLUMN IF NOT EXISTS "tmdbId" integer;

DO $$ BEGIN
  ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_content_catalog_check"
    CHECK ("contentCatalog" IN ('tmdb', 'anime'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "playback_progress" ADD CONSTRAINT "playback_progress_content_catalog_check"
    CHECK ("contentCatalog" IN ('tmdb', 'anime'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
