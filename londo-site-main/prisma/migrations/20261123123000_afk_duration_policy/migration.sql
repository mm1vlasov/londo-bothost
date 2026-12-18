-- The application validates each new request against the family's current policy.
-- Historical requests retain the duration accepted when they were submitted.
ALTER TABLE "afk_applications"
  DROP CONSTRAINT IF EXISTS "afk_duration_valid",
  ADD CONSTRAINT "afk_duration_valid" CHECK ("requested_end_at" > "requested_start_at");
