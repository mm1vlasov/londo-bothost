import { NextResponse, type NextRequest } from "next/server";
import { getGiveawayManager } from "@/lib/giveaways/access";
import { prisma } from "@/lib/db/prisma";

export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getGiveawayManager();
  if (!user) return NextResponse.json({ error: "Недостаточно прав." }, { status: 403 });
  const { id } = await params;
  const giveaway = await prisma.$transaction(async tx => {
    const result = await tx.giveaway.updateMany({
      where: { id, family: { in: ["MEMPHIS", "ALL"] }, status: { in: ["DRAFT", "SCHEDULED"] }, endsAt: { gt: new Date() } },
      data: { status: "PUBLISHING", startedAt: new Date() },
    });
    if (result.count) await tx.auditLog.create({ data: { action: "GIVEAWAY_START_REQUESTED", actorId: user.id, targetId: id, targetType: "Giveaway" } });
    return tx.giveaway.findFirst({ where: { id, family: { in: ["MEMPHIS", "ALL"] } } });
  });
  if (!giveaway) return NextResponse.json({ error: "Розыгрыш не найден." }, { status: 404 });
  if (giveaway.status === "ACTIVE") return NextResponse.json({ giveaway });
  if (giveaway.status !== "PUBLISHING") return NextResponse.json({ error: "Розыгрыш нельзя запустить в текущем состоянии." }, { status: 409 });
  return NextResponse.json({ giveaway }, { status: 202, headers: { "Cache-Control": "no-store" } });
}
