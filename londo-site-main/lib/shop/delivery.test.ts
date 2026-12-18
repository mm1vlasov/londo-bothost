import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const url = process.env.LONDO_TEST_DATABASE_URL;

test("shop queue pages and role snapshots on PostgreSQL", { skip: !url }, async () => {
  process.env.DATABASE_URL = url;
  const { prisma: db } = await import("../db/prisma");
  const { pendingRolePage, pendingRolePurchase } = await import("./delivery");
  const prefix = "zz-" + randomUUID();
  const oldRole = "800000000000000010";
  const newRole = "800000000000000011";
  const ids = Array.from({ length: 26 }, (_, n) => prefix + "-" + String(n).padStart(2, "0"));
  await db.familyShopSettings.upsert({ where: { family: "MEMPHIS" }, update: {}, create: { family: "MEMPHIS" } });
  const item = await db.shopItem.create({ data: { name: "QA", family: "MEMPHIS", type: "DISCORD_ROLE", price: 1, discordRoleId: newRole } });
  try {
    await db.voiceProfile.create({ data: { discordUserId: prefix } });
    await db.shopPurchase.createMany({ data: ids.map(id => ({ id, family: "MEMPHIS", type: "DISCORD_ROLE", price: 1, itemId: item.id, discordUserId: prefix })) });
    await db.economyTransaction.create({ data: { discordUserId: prefix, amount: 1, type: "DEBIT", reason: "SHOP_PURCHASE", source: "SHOP", sourceId: prefix, metadata: { purchaseId: ids[0], discordRoleId: oldRole } } });
    const { listPurchases } = await import("./data");
    const page = await listPurchases("PENDING_FULFILLMENT");
    assert.equal(page.purchases.length, 25);
    assert.equal(page.hasNext, true);
    const second = await listPurchases("PENDING_FULFILLMENT", 2);
    assert.ok(second.purchases.length > 0);
    const firstIds = new Set(page.purchases.map(p => p.id));
    assert.ok(second.purchases.every(p => !firstIds.has(p.id) && p.status === "PENDING_FULFILLMENT"));
    const first = await pendingRolePage(prefix);
    assert.deepEqual(first.pending, ids.slice(0, 25).map(id => ({ id })));
    assert.equal(first.nextCursor, ids[24]);
    await db.shopPurchase.update({ where: { id: ids[24] }, data: { status: "COMPLETED" } });
    const next = await pendingRolePage(first.nextCursor);
    assert.equal(next.pending[0].id, ids[25]);
    assert.deepEqual(await pendingRolePurchase(ids[0]), { id: ids[0], discordUserId: prefix, discordRoleId: oldRole });
    assert.equal((await pendingRolePurchase(ids[1]))?.discordRoleId, null);
    assert.equal(await pendingRolePurchase(ids[24]), null);
  } finally {
    await db.shopPurchase.deleteMany({ where: { itemId: item.id } });
    await db.shopItem.delete({ where: { id: item.id } });
    await db.voiceProfile.deleteMany({ where: { discordUserId: prefix } });
    await db.$disconnect();
  }
});
