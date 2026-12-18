import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { notificationPage, receipt, resolutionReceipt } from "./service";
const url = process.env.LONDO_TEST_DATABASE_URL;

test("pending reviews ahead of a decision do not hide it, and edits use the original Discord channel", { skip: !url }, async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const prefix = "zz-" + randomUUID();
  const oldChannel = "810000000000000001", newChannel = "810000000000000002";
  const setting = await db.familyNotificationSettings.upsert({ where: { family: "MEMPHIS" }, update: {}, create: { family: "MEMPHIS" } });
  const ids = Array.from({ length: 112 }, (_, i) => prefix + "-" + String(i).padStart(3, "0"));
  const staff = await db.user.create({ data: { discordId: randomUUID(), username: "test", displayName: "Test" } });
  try {
    await db.familyNotificationSettings.update({ where: { family: "MEMPHIS" }, data: { channelId: newChannel } });
    await db.familyApplication.createMany({ data: ids.map((id, i) => ({
      id, family: "MEMPHIS", discordUserId: id, discordUsername: "test", discordDisplayName: "Test", answers: {},
      ...(i === 109 && { claimedByUserId: staff.id }), ...(i === 110 && { status: "REJECTED" }),
    })) });
    await db.auditLog.createMany({ data: ids.map(id => ({ id, action: "APPLICATION_CREATED", targetType: "FamilyApplication", targetId: id, metadata: { family: "MEMPHIS" } })) });
    await db.applicationNotificationReceipt.createMany({ data: ids.slice(0, -1).map(id => ({ eventId: id, family: "MEMPHIS", channelId: oldChannel, messageId: "810000000000000003" })) });
    const { items } = await notificationPage(prefix, 25, db);
    assert.deepEqual(items.filter(i => i.eventId.startsWith(prefix)).map(i => [i.eventId, i.mode, i.channelId]), [
      [ids[109], "UPDATE", oldChannel], [ids[110], "UPDATE", oldChannel], [ids[111], "CREATE", newChannel],
    ]);
    const confirmation = { eventId: ids[111], channelId: newChannel, family: "MEMPHIS", messageId: "810000000000000005" };
    assert.equal((await receipt(confirmation, db)).messageId, confirmation.messageId);
    assert.equal((await receipt(confirmation, db)).messageId, confirmation.messageId);
    assert.equal((await resolutionReceipt({ family: "MEMPHIS", eventId: ids[110], channelId: oldChannel, messageId: "810000000000000003", state: "REJECTED" }, db)).count, 1);
    assert.ok(!(await notificationPage(prefix, 25, db)).items.some(i => i.eventId === ids[110]));
  } finally {
    await db.applicationNotificationReceipt.deleteMany({ where: { eventId: { in: ids } } });
    await db.auditLog.deleteMany({ where: { id: { in: ids } } });
    await db.familyApplication.deleteMany({ where: { id: { in: ids } } });
    await db.user.delete({ where: { id: staff.id } });
    await db.familyNotificationSettings.update({ where: { family: "MEMPHIS" }, data: { channelId: setting.channelId } });
    await db.$disconnect();
  }
});
