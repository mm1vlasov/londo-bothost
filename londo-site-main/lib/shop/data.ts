import { Prisma, type ShopPurchaseStatus } from "@prisma/client";
import { settlePurchase } from "./purchase";
import { prisma } from "@/lib/db/prisma";

export const shopInclude = { items: { include: { _count: { select: { purchases: true } } }, where: { deletedAt: null }, orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }] } } satisfies Prisma.FamilyShopSettingsInclude;
export async function getShop(family: "MEMPHIS") { return prisma.familyShopSettings.upsert({ where: { family }, create: { family }, update: {}, include: shopInclude }); }
export async function listShops() { return [await getShop("MEMPHIS")]; }
const PAGE_SIZE = 25;

export async function listPurchases(status?: ShopPurchaseStatus, page = 1) {
  const rows = await prisma.shopPurchase.findMany({
    where: { family: "MEMPHIS", ...(status ? { status } : {}) },
    select: {
      id: true, createdAt: true, completedAt: true, type: true, status: true, price: true,
      item: { select: { name: true } },
      fulfilledBy: { select: { displayName: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  return { purchases: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}

export async function completePurchase(id: string, actorId: string) { return settlePurchase(id, false, actorId); }
export async function refundPurchase(id: string, actorId: string) { return settlePurchase(id, true, actorId); }
