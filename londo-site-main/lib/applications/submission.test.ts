import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const url = process.env.LONDO_TEST_DATABASE_URL;
test("application submission receipts on PostgreSQL", { skip: !url }, async t => {
  process.env.DATABASE_URL = url;
  const { prisma: db } = await import("../db/prisma");
  const { submitOnSite } = await import("./submission");
  const actors = await Promise.all([1, 2].map(() => db.user.create({ data: { username: "test", displayName: "Test", discordId: randomUUID() } })));
  const [user, other] = actors.map(row => ({ ...row, avatarUrl: null }));
  const key = randomUUID();
  const answers = { gameNickname: "Test User", staticId: "123", oocAge: "18", joinReason: "Знакомые", discoverySource: "Игра", charactersScreenshotUrl: "https://example.com/test.png" };
  const member = async () => "MEMBER" as const;
  try {
    await t.test("unavailable membership is retryable, non-members and invalid keys cannot submit", async () => {
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, key, async () => "UNAVAILABLE"), { code: "MEMBERSHIP_UNAVAILABLE", status: 503 });
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, key, async () => "NOT_MEMBER"), { code: "NOT_MEMBER", status: 403 });
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, key, async () => "AUTHORIZE"), { code: "MEMBERSHIP_AUTHORIZE" });
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, key, async () => "GUILD_NOT_CONFIGURED"), { status: 503 });
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, key, async () => "GUILD_UNREACHABLE"), { status: 503 });
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, "bad", member), /идентификатор/);
      assert.equal(await db.familyApplication.count({ where: { discordUserId: user.discordId } }), 0);
    });
    await t.test("simultaneous requests commit one application and one audit record", async () => {
      const responses = await Promise.all(Array.from({ length: 8 }, () => submitOnSite(user, "MEMPHIS", answers, key, member)));
      assert.equal(new Set(responses.map(r => r.id)).size, 1);
      assert.equal(responses.filter(r => !r.replayed).length, 1);
      assert.equal(await db.auditLog.count({ where: { targetId: responses[0].id, action: "APPLICATION_CREATED" } }), 1);
      await assert.rejects(submitOnSite(user, "MEMPHIS", answers, randomUUID(), member), { code: "ACTIVE_APPLICATION", status: 409 });
    });
    await t.test("the original receipt survives review and an offline bot and is scoped to the applicant", async () => {
      const record = await db.familyApplication.findFirstOrThrow({ where: { discordUserId: user.discordId } });
      await db.familyApplication.update({ where: { id: record.id }, data: { status: "REJECTED" } });
      const receipt = await submitOnSite(user, "MEMPHIS", answers, key, async () => assert.fail("should recover the saved receipt"));
      assert.deepEqual(receipt, { id: record.id, replayed: true });
      const separate = await submitOnSite(other, "MEMPHIS", answers, key, member);
      assert.notEqual(separate.id, record.id);
      assert.equal((await submitOnSite(user, "MEMPHIS", answers, undefined, member)).replayed, false);
    });
  } finally {
    await db.auditLog.deleteMany({ where: { actorId: { in: actors.map(u => u.id) } } });
    await db.familyApplication.deleteMany({ where: { discordUserId: { in: actors.map(u => u.discordId) } } });
    await db.user.deleteMany({ where: { id: { in: actors.map(u => u.id) } } });
    await db.$disconnect();
  }
});
