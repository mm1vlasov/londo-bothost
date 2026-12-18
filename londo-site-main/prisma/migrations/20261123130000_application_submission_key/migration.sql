ALTER TABLE "family_applications" ADD COLUMN "submission_key" UUID;
CREATE UNIQUE INDEX "family_applications_discord_user_id_submission_key_key"
  ON "family_applications" ("discord_user_id", "submission_key");
