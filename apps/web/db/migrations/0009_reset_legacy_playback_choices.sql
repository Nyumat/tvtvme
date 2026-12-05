-- Player selections and Settings defaults previously shared the same storage.
-- Clear legacy choices once so accidental iframe preferences cannot survive.
-- New Settings choices continue using these fields after this migration.
UPDATE "user_settings"
SET "selectedServerId" = NULL,
    "userSelectedPlaybackServer" = false,
    "policyGenerationAtChoice" = NULL
WHERE "userSelectedPlaybackServer" = true;
