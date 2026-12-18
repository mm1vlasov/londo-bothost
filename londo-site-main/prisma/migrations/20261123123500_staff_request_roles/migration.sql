-- The request stores the highest approved Discord scope, including newer staff ranks.
ALTER TABLE "staff_access_requests"
  DROP CONSTRAINT IF EXISTS "staff_access_requests_requested_role_check",
  ADD CONSTRAINT "staff_access_requests_requested_role_check" CHECK ("requested_role" <> 'USER');
