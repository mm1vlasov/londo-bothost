import { NextResponse, type NextRequest } from "next/server";
import { getGiveawayManager } from "@/lib/giveaways/access";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";
export const revalidate = 0;
type Context = { params: Promise<{ id: string }> };
export async function POST(_: NextRequest, { params }: Context) {
  const user = await getGiveawayManager();
  if (!user) return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const id = (await params).id;
  const result = await prisma.$transaction(async tx => {
    const changed = await tx.giveaway.updateMany({ where: { id, family: { in: ["MEMPHIS", "ALL"] }, status: { in: ["DRAFT", "SCHEDULED", "PUBLISHING", "ACTIVE"] } }, data: { status: "CANCELLED", discordPending: true, discordRevision: { increment: 1 } } });
    if (changed.count) await tx.auditLog.create({ data: { action: "GIVEAWAY_CANCELLED", actorId: user.id, targetId: id, targetType: "Giveaway" } });
    return changed.count;
  });
  if (!result) return NextResponse.json({ error: "Розыгрыш уже завершён." }, { status: 409 });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
