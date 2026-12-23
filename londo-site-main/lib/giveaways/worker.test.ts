import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const url = process.env.LONDO_TEST_DATABASE_URL;

test("giveaway worker and concurrent entry on PostgreSQL", { skip: !url }, async t => {
  process.env.DATABASE_URL = url;
  const { prisma: db } = await import("../db/prisma");
  const { changeParticipation, finishGiveawayForBot, giveawayWorkPage } = await import("./data");
  const prefix = "zz-" + randomUUID();
  const user = await db.user.create({ data: { discordId: prefix, username: "QA", displayName: "QA" } });
  const familyRoles = { fam: "800000000000000001", memphis: "800000000000000002" };
  const required = "800000000000000003";
  const member = { familyRoles, roleIds: [familyRoles.fam, familyRoles.memphis, required] };
  const now = Date.now();
  const future = new Date(now + 60 * 60 * 1000);
  const past = new Date(now - 60 * 1000);
  const active = { family: "MEMPHIS", status: "ACTIVE", prize: "QA", description: "QA", winnerCount: 1, endsAt: future,
    createdByUserId: user.id, discordChannelId: "800000000000000004" } as const;
  const restricted = prefix + "-a";
  const due = prefix + "-b";
  try {
    await db.giveaway.createMany({ data: [
      { ...active, id: restricted, requiredRoleId: required }, { ...active, id: due, endsAt: past },
      { ...active, id: prefix + "-c", status: "PUBLISHING" }, { ...active, id: prefix + "-d", status: "CANCELLED", discordPending: true },
      { ...active, id: prefix + "-e" }, { ...active, id: prefix + "-f", family: "PHOENIX", discordPending: true },
      { ...active, id: prefix + "-g", family: "ALL" },
    ] });
    await t.test("family rules and required role precede the write, concurrent clicks enter once", async () => {
      const enter = (roleIds: string[]) => changeParticipation(restricted, user.discordId, true, { familyRoles, roleIds });
      assert.equal((await enter([familyRoles.memphis, required])).code, "WRONG_FAMILY");
      assert.equal((await enter([familyRoles.fam, required])).code, "WRONG_FAMILY");
      assert.equal((await enter([familyRoles.fam, familyRoles.memphis])).code, "MISSING_ROLE");
      assert.equal(await db.giveawayParticipant.count({ where: { giveawayId: restricted } }), 0);
      const results = await Promise.all([enter(member.roleIds), enter(member.roleIds)]);
      assert.deepEqual(results.map(r => r.code).sort(), ["ALREADY_JOINED", "OK"]);
      assert.equal((await changeParticipation(prefix + "-g", user.discordId, true, { familyRoles, roleIds: [familyRoles.fam] })).code, "OK");
      assert.equal((await changeParticipation(due, user.discordId, true, member)).code, "INACTIVE_GIVEAWAY");
    });
    await t.test("queue returns actionable cards, participant counts and no member list", async () => {
      const { giveaways } = await giveawayWorkPage(prefix);
      const own = giveaways.filter(g => g.id.startsWith(prefix));
      assert.deepEqual(own.map(g => g.id), [restricted, due, prefix + "-c", prefix + "-d", prefix + "-g"]);
      assert.equal(own[0].participantCount, 1);
      assert.equal(own[0].discordRevision, 1);
      assert.ok(own.every(g => !("participants" in g)));
    });
    await t.test("two finish requests perform one draw and return compact final cards", async () => {
      await db.giveawayParticipant.create({ data: { giveawayId: due, discordUserId: user.discordId } });
      const results = await Promise.all([finishGiveawayForBot(due), finishGiveawayForBot(due)]);
      assert.equal(results.filter(r => r.finished).length, 1);
      for (const { giveaway } of results) {
        assert.equal(giveaway.status, "ENDED");
        assert.equal(giveaway.participantCount, 1);
        assert.deepEqual(giveaway.winners.map(w => w.discordUserId), [user.discordId]);
        assert.ok(!("participants" in giveaway));
      }
      assert.equal(await db.giveawayDrawEvent.count({ where: { giveawayId: due } }), 1);
    });
  } finally {
    await db.auditLog.deleteMany({ where: { targetId: { startsWith: prefix } } });
    await db.giveaway.deleteMany({ where: { createdByUserId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});

test("public giveaways admit guild members while Memphis requires both roles", async () => {
  const {isFamilyEligible} = await import("./data");
  const roles = {fam:"fam",memphis:"mem"};
  assert.equal(isFamilyEligible("ALL",roles,new Set()),true);
  assert.equal(isFamilyEligible("MEMPHIS",roles,new Set(["mem"])),false);
  assert.equal(isFamilyEligible("MEMPHIS",roles,new Set(["mem","fam"])),true);
  assert.equal(isFamilyEligible("PHOENIX",roles,new Set(["fam"])),false);
});
