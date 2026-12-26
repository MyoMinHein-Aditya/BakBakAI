-- Non-destructive additive migration for Universal Event Invitation Agent optional context fields
ALTER TABLE "events"
  ADD COLUMN IF NOT EXISTS "organizer_name" TEXT,
  ADD COLUMN IF NOT EXISTS "dress_code" TEXT,
  ADD COLUMN IF NOT EXISTS "event_theme" TEXT,
  ADD COLUMN IF NOT EXISTS "additional_event_details" TEXT,
  ADD COLUMN IF NOT EXISTS "agent_gender" TEXT;
