-- Add targeted indexes for voice bridge context lookup, sweeper overdue scan, and RSVP join
CREATE INDEX IF NOT EXISTS "call_jobs_event_id_status_idx" ON "call_jobs"("event_id", "status");
CREATE INDEX IF NOT EXISTS "call_attempts_provider_ended_at_deadline_at_idx" ON "call_attempts"("provider", "ended_at", "deadline_at");
CREATE INDEX IF NOT EXISTS "rsvps_latest_call_attempt_id_idx" ON "rsvps"("latest_call_attempt_id");
