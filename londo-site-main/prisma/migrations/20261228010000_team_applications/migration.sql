CREATE TABLE team_applications (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('recruit','media')),
 "discordId" TEXT NOT NULL, name TEXT NOT NULL, answers TEXT[] NOT NULL,
 status TEXT NOT NULL DEFAULT 'NEW', reviewer TEXT, reason TEXT, chat TEXT, voice TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "team_applications_kind_createdAt_idx" ON team_applications(kind,"createdAt");
CREATE UNIQUE INDEX team_open_application ON team_applications("discordId",kind)
 WHERE status NOT IN ('APPROVED','REJECTED');
CREATE TABLE team_events (
 id TEXT PRIMARY KEY, "applicationId" TEXT NOT NULL REFERENCES team_applications(id) ON UPDATE CASCADE ON DELETE RESTRICT,
 status TEXT NOT NULL, actor TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "nextAttempt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP, sent BOOLEAN NOT NULL DEFAULT false, "dmFailed" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "team_events_nextAttempt_idx" ON team_events("nextAttempt");
CREATE UNIQUE INDEX "team_events_applicationId_status_key" ON team_events("applicationId",status);
