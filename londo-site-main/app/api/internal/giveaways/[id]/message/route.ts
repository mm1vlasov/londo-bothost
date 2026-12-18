import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { isDiscordSnowflake } from "@/lib/giveaways/validation";
export const dynamic = "force-dynamic"; export const revalidate = 0;
type Context = { params: Promise<{ id: string }> };
export async function POST(request: NextRequest, { params }: Context) {
  if (!botAuthorized(request)) return unauthorized();
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (body?.operation === "SYNCED" && Number.isInteger(body.revision)) {
    await prisma.giveaway.updateMany({ where: { id, discordRevision: body.revision, discordPending: true }, data: { discordPending: false } });
    return noStore({ ok: true });
  }
  if (body?.operation === "EXPIRED") {
    await prisma.giveaway.updateMany({ where: { id, status: "PUBLISHING", endsAt: { lte: new Date() }, discordMessageId: null }, data: { status: "CANCELLED" } });
    return noStore({ ok: true });
  }
  if (!isDiscordSnowflake(body?.discordMessageId)) return noStore({ ok: false, code: "INVALID_REQUEST" }, 400);
  const messageId: string = body.discordMessageId;
  const bound = await prisma.$transaction(async tx => {
    const changed = await tx.giveaway.updateMany({
      where: { id, status: "PUBLISHING", discordMessageId: null },
      data: { discordMessageId: messageId, status: "ACTIVE" },
    });
    if (changed.count) {
      await tx.auditLog.create({ data: { action: "GIVEAWAY_STARTED", targetId: id, targetType: "Giveaway" } });
      return true;
    }
    const cancelled = await tx.giveaway.updateMany({
      where: { id, status: "CANCELLED", startedAt: { not: null }, discordMessageId: null },
      data: { discordMessageId: messageId, discordPending: true, discordRevision: { increment: 1 } },
    });
    return !!cancelled.count || !!await tx.giveaway.findFirst({ where: { id, discordMessageId: messageId } });
  });
  return bound ? noStore({ ok: true }) : noStore({ error: "Состояние розыгрыша изменилось." }, 409);
}
