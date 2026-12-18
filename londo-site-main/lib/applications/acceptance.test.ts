import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { completeApplicationAcceptance, isApplicationAcceptancePending } from "./acceptance";

const datasourceUrl = process.env.LONDO_TEST_DATABASE_URL;

test("application acceptance recovery on PostgreSQL", { skip: !datasourceUrl }, async (t) => {
  const db = new PrismaClient({ datasourceUrl });
  const discordId = () => `800000${String(randomInt(10 ** 12)).padStart(12, "0")}`;
  const createdIds: string[] = [];
  const reviewer = await db.user.create({
    data: { discordId: discordId(), username: "acceptance-fixture", displayName: "Acceptance fixture" },
  }).catch(async (error) => {
    await db.$disconnect();
    throw error;
  });
  t.after(async () => {
    try {
      await db.auditLog.deleteMany({ where: { actorId: reviewer.id, targetId: { in: createdIds } } });
      await db.familyApplication.deleteMany({ where: { id: { in: createdIds } } });
      await db.user.delete({ where: { id: reviewer.id } });
    } finally {
      await db.$disconnect();
    }
  });

  async function createApplication() {
    const application = await db.familyApplication.create({
      data: {
        family: "MEMPHIS", status: "CALL", claimedByUserId: reviewer.id,
        discordUserId: discordId(), discordUsername: "applicant", discordDisplayName: "Applicant fixture",
        answers: {},
      },
    });
    createdIds.push(application.id);
    return application.id;
  }

  await t.test("Discord success followed by transaction rollback remains pending and can be finalized once", async () => {
    const id = await createApplication();
    const rollbackDb: Parameters<typeof completeApplicationAcceptance>[4] = {
      familyApplication: db.familyApplication,
      $transaction: operation => db.$transaction(async tx => {
        await operation(tx);
        throw new Error("simulate failure before commit");
      }),
    };
    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, async () => ({ status: "confirmed" }), rollbackDb)).status, "pending");
    const pending = await db.familyApplication.findUniqueOrThrow({ where: { id } });
    assert.equal(pending.status, "CALL");
    assert.equal(pending.operationLockedAt, null);
    assert.ok(isApplicationAcceptancePending(pending.operationLock));
    assert.equal(await db.auditLog.count({ where: { targetId: id } }), 0);

    // A new worker can resume after an error and need not wait for the old lease.
    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, async () => ({ status: "confirmed" }), db)).status, "accepted");
    const accepted = await db.familyApplication.findUniqueOrThrow({ where: { id } });
    assert.equal(accepted.status, "ACCEPTED");
    assert.equal(accepted.operationLock, null);
    assert.equal(accepted.claimedByUserId, null);
    assert.equal(accepted.reviewedByUserId, reviewer.id);
    assert.equal(await db.auditLog.count({ where: { action: "APPLICATION_ACCEPTED", targetId: id } }), 1);
    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, async () => assert.fail("already confirmed"), db)).status, "already-accepted");
  });

  await t.test("only a definitive failure before the first change clears the intent", async () => {
    const id = await createApplication();
    const preflight = async () => ({ status: "not-started" as const, message: "Missing Discord role" });
    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, preflight, db)).status, "not-started");
    assert.equal((await db.familyApplication.findUniqueOrThrow({ where: { id } })).operationLock, null);

    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, async () => { throw new Error("response lost"); }, db)).status, "pending");
    assert.equal((await completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, preflight, db)).status, "pending");
    assert.ok(isApplicationAcceptancePending((await db.familyApplication.findUniqueOrThrow({ where: { id } })).operationLock));
  });

  await t.test("one worker claims a live attempt and an expired attempt can be recovered", async () => {
    const id = await createApplication();
    await db.familyApplication.update({
      where: { id }, data: { operationLock: "accept:previous", operationLockedAt: new Date(0) },
    });
    let changes = 0;
    const accept = () => completeApplicationAcceptance(id, "MEMPHIS", reviewer.id, async () => {
      ++changes;
      return { status: "confirmed" };
    }, db);
    const results = await Promise.all([accept(), accept()]);
    assert.equal(changes, 1);
    assert.equal(results.filter(result => result.status === "accepted").length, 1);
  });
});
