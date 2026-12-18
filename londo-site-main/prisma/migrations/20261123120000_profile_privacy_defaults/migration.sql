-- Apply to new profiles only. Existing users keep their visibility preferences.
ALTER TABLE "profile_customizations"
  ALTER COLUMN "showStaticId" SET DEFAULT false,
  ALTER COLUMN "showBirthday" SET DEFAULT false,
  ALTER COLUMN "showCharacters" SET DEFAULT false;
