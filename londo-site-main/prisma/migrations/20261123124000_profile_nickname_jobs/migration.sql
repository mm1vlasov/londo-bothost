CREATE TABLE "profile_nickname_jobs" (
    "user_id" TEXT PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "version" TEXT NOT NULL,
    "nickname" TEXT,
    "pending" BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX "profile_nickname_jobs_pending_user_id_idx" ON "profile_nickname_jobs"("pending", "user_id");
