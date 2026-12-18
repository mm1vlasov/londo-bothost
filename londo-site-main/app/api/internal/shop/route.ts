import type { NextRequest } from "next/server";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { prisma } from "@/lib/db/prisma";
import { deliverRole } from "@/lib/roulette/delivery";
import { listShops } from "@/lib/shop/data";
import { allPendingRolePurchases, pendingRolePage, pendingRolePurchase } from "@/lib/shop/delivery";
import { buyItem, settlePurchase } from "@/lib/shop/purchase";
import { parseFamily } from "@/lib/shop/validation";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  const [shops, pending] = await Promise.all([listShops(), allPendingRolePurchases()]);
  return noStore({ shops, pending });
}
export async function POST(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  try {
    const body = await request.json();
    if (body.operation === "CATALOG") return noStore({ shops: await listShops() });
    if (body.operation === "PENDING_PURCHASES") {
      if (body.after != null && (typeof body.after !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(body.after))) return noStore({ code: "INVALID_INPUT" }, 400);
      return noStore(await pendingRolePage(body.after ?? null));
    }
    if (body.operation === "PENDING_PURCHASE" && typeof body.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(body.id)) {
      return noStore({ purchase: await pendingRolePurchase(body.id) });
    }
    if (body.operation === "PENDING_REWARDS") {
      const rows = await prisma.rouletteSpin.findMany({ where: { status: "PENDING_DELIVERY", prizeType: "DISCORD_ROLE", ...(typeof body.after === "string" ? { id: { gt: body.after } } : {}) },
        orderBy: { id: "asc" }, take: 25, select: { id: true } });
      return noStore({ ids: rows.map(row => row.id) });
    }
    if (body.operation === "DELIVER_REWARD" && typeof body.id === "string") {
      const result = await deliverRole(body.id);
      return noStore({ status: result.status });
    }
    if (body.operation === "BUY") {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(body.itemId ?? "") || !/^\d{17,20}$/.test(body.discordUserId ?? "") || !/^\d{17,20}$/.test(body.interactionId ?? "")) return noStore({ code: "INVALID_INPUT" }, 400);
      return noStore({ purchase: await buyItem(body.itemId, body.discordUserId, body.interactionId) });
    }
    if (body.operation === "RESULT" && typeof body.id === "string") {
      const purchase = await prisma.shopPurchase.findFirst({ where: { id: body.id, family: "MEMPHIS" } });
      if (!purchase) return noStore({ code: "PURCHASE_UNAVAILABLE" }, 404);
      return noStore({ purchase });
    }
    if (body.operation === "SETTLE" && typeof body.id === "string" && typeof body.refund === "boolean") return noStore(await settlePurchase(body.id, body.refund, null, true));
    if (body.operation === "PANEL") {
      const family = parseFamily(body.family);
      if (!/^\d{17,20}$/.test(body.messageId ?? "") || !/^\d{17,20}$/.test(body.channelId ?? "")) return noStore({ code: "INVALID_INPUT" },400);
      const updated = await prisma.familyShopSettings.updateMany({ where: { family, discordChannelId: body.channelId, discordMessageId: body.previousMessageId ?? null }, data: { discordMessageId: body.messageId } });
      return noStore({ ok: updated.count === 1 }, updated.count ? 200 : 409);
    }
    return noStore({ code: "INVALID_INPUT" },400);
  } catch (error) { const code = error instanceof Error ? error.message : "PURCHASE_FAILED"; const allowed = ["ITEM_UNAVAILABLE","SHOP_CLOSED","WRONG_FAMILY","ROLE_PENDING","ALREADY_OWNED","ROLE_UNAVAILABLE","INSUFFICIENT_BALANCE"]; return noStore({ code: allowed.includes(code) ? code : "PURCHASE_FAILED" },409); }
}
