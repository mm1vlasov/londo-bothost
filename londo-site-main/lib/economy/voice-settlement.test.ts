import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";

const databaseUrl = process.env.LONDO_TEST_DATABASE_URL;

test("voice settlements, restart and both rankings on PostgreSQL", { skip: !databaseUrl }, async t => {
  // RECONCILE intentionally replaces the complete active set. Give this test its own migrated schema.
  const admin = new PrismaClient({ datasourceUrl: databaseUrl });
  const schema = "voice_test_" + randomUUID().replaceAll("-", "");
  const url = new URL(databaseUrl!);
  url.searchParams.set("schema", schema);
  url.searchParams.set("connection_limit", "12");
  process.env.DATABASE_URL = url.href;
  const secret = randomUUID();
  process.env.LONDO_BOT_TO_SITE_SECRET = secret;
  const { prisma } = await import("../db/prisma");
  const { POST } = await import("../../app/api/internal/voice/route");
  const { GET } = await import("../../app/api/internal/leaderboard/route");
  const headers = { "x-londo-bot-secret": secret, "content-type": "application/json" };
  const post = (body: object) => POST(new NextRequest("http://localhost/api/internal/voice", { method: "POST", headers, body: JSON.stringify(body) }));
  const ids = Array.from({ length: 200 }, (_, i) => String(BigInt("850000000000000001") + BigInt(i)));
  const start = (discordUserId: string) => post({ operation: "START", discordUserId });
  const settle = (discordUserId: string, keepActive: boolean) => post({ operation: "SETTLE", discordUserId, keepActive });
  const reconcile = (activeDiscordUserIds: string[]) => post({ operation: "RECONCILE", activeDiscordUserIds });
  const base = Date.parse("2026-01-01T00:00:00Z");
  try {
    const cli = join(dirname(createRequire(import.meta.url).resolve("prisma/package.json")), "build/index.js");
    execFileSync(process.execPath, [cli, "migrate", "deploy", "--schema", "prisma/schema.prisma"], { stdio: "pipe" });
    await t.test("overlapping checks count both an unpaid fragment and a paid minute exactly once", async sub => {
      const id = "850000000000000990";
      sub.mock.timers.enable({ apis: ["Date"], now: base });
      const joins = await Promise.all(Array.from({ length: 12 }, () => start(id)));
      assert.ok(joins.every(r => r.status === 200));
      for (const [seconds, paid] of [[30, 0], [90, 1]] as const) {
        sub.mock.timers.setTime(base + seconds * 1000);
        const replies = await Promise.all(Array.from({ length: 12 }, () => settle(id, true)));
        assert.ok(replies.every(r => r.status === 200));
        const bodies = await Promise.all(replies.map(r => r.json()));
        assert.equal(bodies.reduce((sum, r) => sum + r.paidMinutes, 0), paid);
        const profile = await prisma.voiceProfile.findUniqueOrThrow({ where: { discordUserId: id } });
        assert.equal(profile.totalVoiceSeconds, BigInt(seconds));
        assert.equal(profile.voiceSecondsRemainder, 30);
        assert.equal(profile.xp, 2 * paid);
        assert.equal(profile.balance.toFixed(4), paid ? "0.0333" : "0.0000");
      }
      await Promise.all([settle(id, false), settle(id, true)]);
      sub.mock.timers.setTime(base + 180_000);
      assert.equal((await (await settle(id, true)).json()).paidMinutes, 0);
      assert.equal(await prisma.economyTransaction.count({ where: { discordUserId: id } }), 1);
    });

    await t.test("a failed restart rolls back the entire snapshot; a retry resets 200 sessions together", async sub => {
      sub.mock.timers.enable({ apis: ["Date"], now: base + 3600_000 });
      const id = ids[0];
      const former = "850000000000000998";
      assert.equal((await start(former)).status, 200);
      assert.equal((await start(id)).status, 200);
      sub.mock.timers.setTime(base + 3690_000);
      assert.equal((await (await settle(id, true)).json()).paidMinutes, 1);
      sub.mock.timers.setTime(base + 7290_000);
      // A temporary constraint stands in for a failed write partway through a snapshot.
      await prisma.$executeRawUnsafe(`ALTER TABLE voice_active_sessions ADD CONSTRAINT qa_voice_failure CHECK (discord_user_id <> '${ids[1]}')`);
      assert.equal((await reconcile(ids)).status, 503);
      assert.equal((await prisma.voiceActiveSession.findUniqueOrThrow({ where: { discordUserId: former } })).active, true);
      assert.equal(await prisma.voiceProfile.count({ where: { discordUserId: { in: ids.slice(1) } } }), 0);
      await prisma.$executeRawUnsafe("ALTER TABLE voice_active_sessions DROP CONSTRAINT qa_voice_failure");
      assert.equal((await (await reconcile([...ids, ids[0]])).json()).activeSessions, 200);
      assert.equal(await prisma.voiceActiveSession.count({ where: { active: true } }), 200);
      assert.equal((await prisma.voiceActiveSession.findUniqueOrThrow({ where: { discordUserId: former } })).active, false);
      assert.equal((await (await settle(id, true)).json()).paidMinutes, 0);
      const resumed = await prisma.voiceProfile.findUniqueOrThrow({ where: { discordUserId: id } });
      assert.equal(resumed.totalVoiceSeconds, BigInt(90));
      assert.equal(resumed.voiceSecondsRemainder, 30);
      assert.equal((await post({ operation: "SETTLE", discordUserId: id, keepActive: "false" })).status, 400);

      sub.mock.timers.setTime(base + 7350_000);
      const checkpoints = await Promise.all(ids.map(discordUserId => settle(discordUserId, true)));
      for (const response of checkpoints) {
        assert.equal(response.status, 200);
        assert.equal((await response.json()).paidMinutes, 1);
      }
      const profiles = await prisma.voiceProfile.findMany({ where: { discordUserId: { in: ids } } });
      assert.equal(profiles.length, 200);
      for (const profile of profiles) {
        const returning = profile.discordUserId === id;
        assert.equal(profile.totalVoiceSeconds, BigInt(returning ? 150 : 60));
        assert.equal(profile.voiceSecondsRemainder, returning ? 30 : 0);
        assert.equal(profile.xp, returning ? 4 : 2);
        assert.equal(profile.balance.toFixed(4), returning ? "0.0666" : "0.0333");
      }
      assert.equal(await prisma.economyTransaction.count({ where: { discordUserId: { in: ids } } }), 201);
      assert.equal((await (await reconcile([])).json()).activeSessions, 0);
      assert.equal(await prisma.voiceActiveSession.count({ where: { active: true } }), 0);
    });

    await t.test("a restart overlapping a final settlement keeps ledger, balance and cursor consistent", async sub => {
      const id = "850000000000000997";
      sub.mock.timers.enable({ apis: ["Date"], now: base });
      assert.equal((await start(id)).status, 200);
      sub.mock.timers.setTime(base + 60_000);
      const replies = await Promise.all([settle(id, false), reconcile([id])]);
      assert.ok(replies.every(r => r.ok));
      const { paidMinutes } = await replies[0].json();
      assert.ok(paidMinutes === 0 || paidMinutes === 1);
      const profile = await prisma.voiceProfile.findUniqueOrThrow({ where: { discordUserId: id } });
      const session = await prisma.voiceActiveSession.findUniqueOrThrow({ where: { discordUserId: id } });
      assert.equal(session.lastCheckpointAt.getTime(), base + 60_000);
      assert.equal(session.active, paidMinutes === 1);
      assert.equal(profile.totalVoiceSeconds, BigInt(60 * paidMinutes));
      assert.equal(profile.xp, 2 * paidMinutes);
      assert.equal(profile.balance.toFixed(4), paidMinutes ? "0.0333" : "0.0000");
      assert.equal(await prisma.economyTransaction.count({ where: { discordUserId: id } }), paidMinutes);
    });

    await t.test("the two top tens include only active family members and resolve ties consistently", async () => {
      const ranked = ids.slice(0, 21);
      await prisma.discordIdentity.createMany({ data: ranked.map(discordUserId => ({ discordUserId, username: "qa", displayName: "qa" })) });
      await prisma.familyMembership.createMany({ data: ranked.map((discordUserId, i) => ({ discordUserId, family: "MEMPHIS", active: i < 20, lastSyncedAt: new Date() })) });
      for (const [i, discordUserId] of ranked.entries()) {
        await prisma.voiceProfile.upsert({ where: { discordUserId }, create: { discordUserId }, update: {} });
        await prisma.voiceProfile.update({ where: { discordUserId }, data: { balance: i === 20 ? 9999 : Math.floor(i/2), totalVoiceSeconds: i === 20 ? BigInt(9999) : BigInt(100 - Math.floor(i/2)) } });
      }
      const board = await (await GET(new NextRequest("http://localhost/api/internal/leaderboard", { headers }))).json();
      assert.deepEqual(board.coins.map((row: { discordUserId: string }) => row.discordUserId), [18,19,16,17,14,15,12,13,10,11].map(i => ids[i]));
      assert.deepEqual(board.voice.map((row: { discordUserId: string }) => row.discordUserId), ids.slice(0, 10));
    });
  } finally {
    await prisma.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.$disconnect();
  }
});
