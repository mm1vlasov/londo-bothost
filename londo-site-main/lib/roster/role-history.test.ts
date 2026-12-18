import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { parseBotLogEvent } from "../logs/validation";
import { recordBotLogs } from "../logs/store";
import { prisma } from "../db/prisma";

const ids = Array.from({ length: 249 }, (_, i) => String(BigInt("876000000000000000") + BigInt(i)));
const target = { discordId: "879000000000000001", username: "qa", displayName: "QA" };
const guild = "877000000000000001";
const event = { serverId: guild, summary: "Member left", target, type: "MEMBER_LEFT", sourceEventId: randomUUID() };
test("role history accepts a full Discord role list and rejects invalid data", () => {
  for (const roles of [ids, []]) assert.deepEqual(parseBotLogEvent({ ...event, metadata: { discordRoleIds: roles } }).metadata?.discordRoleIds, roles);
  for (const value of [["not-an-id"], null, [ids[0], ids[0]], Array(251).fill(ids[0])]) {
    assert.throws(() => parseBotLogEvent({ ...event, metadata: { discordRoleIds: value } }));
  }
});
test("200 arrivals and departures keep 400 independent role snapshots and replay once in PostgreSQL", { skip: !process.env.LONDO_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.LONDO_TEST_DATABASE_URL!;
  const run = randomUUID();
  const entries = Array.from({ length: 400 }, (_, i) => parseBotLogEvent({
    ...event, sourceEventId: run + "-" + i, type: i % 2 ? "MEMBER_LEFT" : "MEMBER_JOINED",
    target: { ...target, discordId: String(BigInt(target.discordId) + BigInt(Math.floor(i / 2))) },
    occurredAt: new Date(Date.now() - 60000 + i).toISOString(), metadata: { discordRoleIds: i % 2 ? ids : [ids[0]] },
  }));
  const where = { sourceEventId: { startsWith: run } };
  try {
    for (let i = 0; i < entries.length; i += 25) await recordBotLogs(entries.slice(i, i + 25));
    await recordBotLogs(entries.slice(-25));
    assert.equal(await prisma.logEvent.count({ where }), 400);
    const left = await prisma.logEvent.findFirstOrThrow({ where: { sourceEventId: run + "-399" } });
    assert.deepEqual(left.metadata, { discordRoleIds: ids });
    const joined = await prisma.logEvent.findFirstOrThrow({ where: { sourceEventId: run + "-398" } });
    assert.deepEqual((joined.metadata as { discordRoleIds: string[] }).discordRoleIds, [ids[0]]);
  } finally { await prisma.logEvent.deleteMany({ where }); await prisma.$disconnect(); }
});
