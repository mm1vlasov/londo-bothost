import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";

export async function GET(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  const after = request.nextUrl.searchParams.get("after");
  const jobs = await prisma.profileNicknameJob.findMany({
    where: { pending: true, user: { status: "ACTIVE" }, ...(after ? { userId: { gt: after } } : {}) },
    take: 25, orderBy: { userId: "asc" },
    select: { userId: true, nickname: true, version: true, user: { select: { discordId: true } } },
  });
  return noStore({ jobs: jobs.map(({ user, ...job }) => ({ ...job, discordId: user.discordId })) });
}

export async function POST(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  const body = await request.json().catch(() => null);
  if (typeof body?.userId !== "string" || typeof body.version !== "string") return noStore({ ok: false }, 400);
  // An older worker may have finished last. Requeue the latest desired nickname in that case.
  await prisma.$executeRaw`UPDATE profile_nickname_jobs SET pending = (version <> ${body.version}) WHERE user_id = ${body.userId}`;
  return noStore({ ok: true });
}
