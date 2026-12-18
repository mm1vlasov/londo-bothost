import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { completeReviewOperation, INTERVIEW_LOCK_PREFIX } from "./review-operation";

const url = process.env.LONDO_TEST_DATABASE_URL;
test("interview confirmation survives an uncertain Discord response", { skip: !url }, async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const staff = await db.user.create({ data: { discordId: randomUUID(), displayName: "Staff", username: "test" } });
  const app = await db.familyApplication.create({ data: { discordUserId: randomUUID(), family: "MEMPHIS", discordDisplayName: "Test", discordUsername: "test", answers: {}, claimedByUserId: staff.id } });
  try {
    const run = (perform: Parameters<typeof completeReviewOperation>[4]) => completeReviewOperation("interview", app.id, "MEMPHIS", staff.id, perform, db);
    const refused = await run(async () => ({ status: "not-started", message: "Missing permissions" }));
    assert.equal(refused.status, "not-started");
    assert.equal((await db.familyApplication.findUniqueOrThrow({ where: { id: app.id } })).operationLock, null);
    assert.equal((await run(async () => { throw Error("Lost response"); })).status, "pending");
    const stored = await db.familyApplication.findUniqueOrThrow({ where: { id: app.id } });
    assert.equal(stored.status, "NEW");
    assert.ok(stored.operationLock?.startsWith(INTERVIEW_LOCK_PREFIX));
    assert.equal(stored.operationLockedAt, null);
    const retry = async () => ({ status: "confirmed" as const, changes: { discordTextChannelId: "text", discordVoiceChannelId: "voice", callStartedAt: new Date() } });
    const results = await Promise.all([run(retry), run(retry)]);
    assert.equal(results.filter(result => result.status === "completed").length, 1);
    assert.equal((await run(async () => assert.fail("call was already confirmed"))).status, "already-completed");
    assert.equal(await db.auditLog.count({ where: { targetId: app.id, action: "APPLICATION_CALL_STARTED" } }), 1);
    const updated = await db.familyApplication.findUniqueOrThrow({ where: { id: app.id } });
    assert.equal(updated.status, "CALL");
    assert.equal(updated.discordVoiceChannelId, "voice");
    assert.equal(updated.claimedByUserId, staff.id);
  } finally {
    await db.auditLog.deleteMany({ where: { targetId: app.id } });
    await db.familyApplication.delete({ where: { id: app.id } });
    await db.user.delete({ where: { id: staff.id } });
    await db.$disconnect();
  }
});
