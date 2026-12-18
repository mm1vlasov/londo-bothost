import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import type { SessionUser } from "../auth/session";
import { seal } from "./crypto";

test("a delayed Discord listing cannot replace the last saved result after the decision", {
  skip: !process.env.LONDO_TEST_DATABASE_URL,
  timeout: 20_000,
}, async t => {
  process.env.DATABASE_URL = process.env.LONDO_TEST_DATABASE_URL!;
  const oldKey = process.env.DISCORD_OAUTH_ENCRYPTION_KEY;
  process.env.DISCORD_OAUTH_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const { prisma } = await import("../db/prisma");
  const { runCheck } = await import("./service");
  const users = await Promise.all(["applicant", "reviewer"].map(name =>
    prisma.user.create({ data: { discordId: randomUUID(), username: name, displayName: name } })));
  const [applicant, reviewer] = users;
  const staff: SessionUser = { ...reviewer, avatarUrl: null, effectiveAccess: "FULL_ACCESS" };
  const tokens = { access_token: "test-access", refresh_token: "test-refresh", scope: "guilds", expires_in: 3600 };
  const expiresAt = new Date(Date.now() + 3600_000);
  const app = await prisma.familyApplication.create({ data: {
    discordUserId: applicant.discordId, discordUsername: applicant.username, discordDisplayName: applicant.displayName,
    family: "MEMPHIS", answers: {},
  } });
  try {
    await prisma.discordOAuthConsent.create({ data: {
      userId: applicant.id, discordId: applicant.discordId, scopes: tokens.scope,
      credentials: seal(tokens), tokenExpiresAt: expiresAt, expiresAt,
    } });
    const savedGuild = { id: "870000000000000111", name: "Saved guild", icon: null, roles: null, roleStatus: "NOT_CHECKED" };
    const saved = await prisma.discordApplicationCheck.create({ data: {
      applicationId: app.id, checkedByUserId: reviewer.id, status: "SUCCESS", checkedAt: new Date(Date.now() - 60_000),
      expiresAt, matchedGuildIds: [], resultSnapshot: [savedGuild],
    } });
    // Commit the moderator's decision while Discord is processing the OAuth request.
    t.mock.method(globalThis, "fetch", async () => {
      await prisma.familyApplication.update({ where: { id: app.id }, data: { status: "ACCEPTED" } });
      return Response.json([{ id: "870000000000000222", name: "Late guild" }]);
    });
    const result = await runCheck(staff, app.id);
    assert.deepEqual(result.guilds.map(guild => guild.id), [savedGuild.id]);
    const checks = await prisma.discordApplicationCheck.findMany({ where: { applicationId: app.id } });
    assert.deepEqual(checks.map(check => check.id), [saved.id]);
  } finally {
    if (oldKey === undefined) delete process.env.DISCORD_OAUTH_ENCRYPTION_KEY;
    else process.env.DISCORD_OAUTH_ENCRYPTION_KEY = oldKey;
    await prisma.familyApplication.delete({ where: { id: app.id } });
    await prisma.auditLog.deleteMany({ where: { actorId: reviewer.id } });
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
    await prisma.$disconnect();
  }
});
