ALTER TYPE "GiveawayStatus" ADD VALUE 'PUBLISHING';
ALTER TABLE "giveaways"
  ADD COLUMN "discord_pending" boolean NOT NULL DEFAULT false,
  ADD COLUMN "discord_revision" integer NOT NULL DEFAULT 0;
