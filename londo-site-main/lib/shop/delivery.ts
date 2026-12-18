import { prisma } from "@/lib/db/prisma";

const pendingRole = { family: "MEMPHIS", type: "DISCORD_ROLE", status: "PENDING_FULFILLMENT" } as const;

// The debit records the role at checkout, including on purchases made before this worker existed.
async function withPurchasedRoles<T extends { id: string }>(purchases: T[]) {
  const ids = purchases.map(purchase => purchase.id);
  const snapshots = ids.length ? await prisma.$queryRaw<{ id: string; roleId: string | null }[]>`
    SELECT DISTINCT ON (metadata->>'purchaseId') metadata->>'purchaseId' AS id, metadata->>'discordRoleId' AS "roleId"
    FROM economy_transactions
    WHERE reason = 'SHOP_PURCHASE' AND metadata->>'purchaseId' = ANY(${ids}::text[])
    ORDER BY metadata->>'purchaseId', created_at, economy_transactions.id
  ` : [];
  const roles = new Map(snapshots.map(row => [row.id, row.roleId]));
  return purchases.map(purchase => ({ ...purchase, discordRoleId: roles.get(purchase.id) ?? null }));
}

export async function allPendingRolePurchases() {
  return withPurchasedRoles(await prisma.shopPurchase.findMany({ where: pendingRole }));
}

export async function pendingRolePurchase(id: string) {
  const row = await prisma.shopPurchase.findFirst({
    where: { ...pendingRole, id }, select: { id: true, discordUserId: true },
  });
  if (!row) return null;
  const [purchase] = await withPurchasedRoles([row]);
  return purchase;
}

export async function pendingRolePage(after: string | null) {
  const limit = 25;
  const rows = await prisma.shopPurchase.findMany({
    where: { ...pendingRole, ...(after && { id: { gt: after } }) },
    orderBy: { id: "asc" }, take: limit + 1, select: { id: true },
  });
  const pending = rows.slice(0, limit);
  return { pending, nextCursor: rows.length > limit ? pending[pending.length - 1].id : null };
}
