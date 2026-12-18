import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { endAfk, reviewAfk, submitAfk } from "./service";
import type { afkBot } from "./bot";

const datasourceUrl = process.env.LONDO_TEST_DATABASE_URL;

test("ending leave commits while its Discord grant waits, then removes the obsolete role", { skip: !datasourceUrl, timeout: 20_000 }, async () => {
  const db = new PrismaClient({ datasourceUrl });
  const user = "afk-" + randomUUID(), reviewer = "staff-" + randomUUID();
  const waiting = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const desired: string[][] = [];
  const bot = (async (operation: string, body: { desired: string[] }) => {
    if (operation === "check") return { code: "OK", roleId: "850000000000000001" };
    desired.push(body.desired);
    if (desired.length === 1) { waiting.resolve(); await resume.promise; }
    return { code: "OK" };
  }) as typeof afkBot;
  const deps = { db, bot };
  let applicationId: string | undefined, approval: ReturnType<typeof reviewAfk> | undefined;
  let guard: ReturnType<typeof setTimeout> | undefined;
  try {
    await db.discordIdentity.create({ data: { discordUserId: user, username: user, displayName: user } });
    await db.user.create({ data: { discordId: reviewer, username: reviewer, displayName: reviewer } });
    await db.familyMembership.create({ data: { discordUserId: user, family: "MEMPHIS", lastSyncedAt: new Date() } });
    applicationId = (await submitAfk(user, "MEMPHIS", "fixture", "60", randomUUID(), deps)).id;
    approval = reviewAfk(applicationId, "MEMPHIS", reviewer, "approve", null, deps);
    await Promise.race([waiting.promise, approval.then(() => { throw Error("grant did not reach Discord"); })]);
    const unblock = new Promise<never>((_, reject) => { guard = setTimeout(() => reject(Error("database row remained locked")), 4000); });
    await Promise.race([endAfk(user, "MEMPHIS", null, deps, applicationId), unblock]);
    clearTimeout(guard);
    resume.resolve();
    await approval;
    assert.deepEqual(desired, [["850000000000000001"], []]);
    assert.equal((await db.afkApplication.findUniqueOrThrow({ where: { id: applicationId } })).status, "CANCELLED");
  } finally {
    clearTimeout(guard); resume.resolve(); await approval?.catch(() => {});
    if (applicationId) {
      await db.auditLog.deleteMany({ where: { targetId: applicationId } });
      await db.afkSession.deleteMany({ where: { applicationId } });
      await db.afkApplication.deleteMany({ where: { id: applicationId } });
    }
    await db.familyMembership.deleteMany({ where: { discordUserId: user } });
    await db.discordIdentity.deleteMany({ where: { discordUserId: user } });
    await db.user.deleteMany({ where: { discordId: reviewer } });
    await db.$disconnect();
  }
});
