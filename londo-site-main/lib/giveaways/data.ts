import { randomInt } from "node:crypto";
import { Prisma, type Giveaway, type GiveawayFamily } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

export const giveawayInclude = {
  createdBy: { select: { discordId: true, displayName: true, username: true } },
  participants: { orderBy: { joinedAt: "asc" as const } },
  winners: { orderBy: [{ position: "asc" as const }, { selectedAt: "asc" as const }] },
  drawEvents: { orderBy: { createdAt: "desc" as const } },
} satisfies Prisma.GiveawayInclude;

export type GiveawayWithRelations = Prisma.GiveawayGetPayload<{ include: typeof giveawayInclude }>;

export async function getGiveaway(id: string): Promise<GiveawayWithRelations | null> {
  return prisma.giveaway.findFirst({ where: { id, family: { in: ["MEMPHIS", "ALL"] } }, include: giveawayInclude });
}

export async function listGiveaways(): Promise<GiveawayWithRelations[]> {
  return prisma.giveaway.findMany({ where: { family: { in: ["MEMPHIS", "ALL"] } }, include: giveawayInclude, orderBy: { createdAt: "desc" } });
}

export function canDeleteGiveaway(status: Giveaway["status"]): boolean {
  return status === "DRAFT" || status === "CANCELLED" || status === "ENDED";
}

export function canFinishGiveaway(status: Giveaway["status"]): boolean {
  return status === "ACTIVE";
}

function giveawayCard(giveaway: Giveaway & { createdBy: { discordId: string } }, participantCount: number) {
  return {
    description: giveaway.description,
    createdAt: giveaway.createdAt.toISOString(),
    startedAt: giveaway.startedAt?.toISOString() ?? null,
    discordRevision: giveaway.discordRevision,
    discordPending: giveaway.discordPending,
    organizerDiscordId: giveaway.createdBy.discordId,
    discordChannelId: giveaway.discordChannelId,
    discordMessageId: giveaway.discordMessageId,
    endsAt: giveaway.endsAt.toISOString(),
    endedAt: giveaway.endedAt?.toISOString() ?? null,
    family: giveaway.family,
    id: giveaway.id,
    imageUrl: giveaway.imageUrl,
    mentionRoleId: giveaway.mentionRoleId,
    participantCount,
    prize: giveaway.prize,
    requiredRoleId: giveaway.requiredRoleId,
    status: giveaway.status,
    winnerCount: giveaway.winnerCount,
  };
}

export function publicGiveaway(giveaway: GiveawayWithRelations) {
  return {
    ...giveawayCard(giveaway, giveaway.participants.length),
    participants: giveaway.participants.map(({ discordUserId, joinedAt }) => ({ discordUserId, joinedAt: joinedAt.toISOString() })),
    winners: giveaway.winners.map(({ discordUserId, isRerolled, position, selectedAt }) => ({ discordUserId, isRerolled, position, selectedAt: selectedAt.toISOString() })),
  };
}

const workerInclude = {
  createdBy: { select: { discordId: true } },
  _count: { select: { participants: true } },
  winners: { where: { isRerolled: false }, select: { discordUserId: true, position: true, isRerolled: true }, orderBy: { position: "asc" } },
} satisfies Prisma.GiveawayInclude;

function workerCard(row: Prisma.GiveawayGetPayload<{ include: typeof workerInclude }>) {
  return { ...giveawayCard(row, row._count.participants), winners: row.winners };
}

export async function giveawayWorkPage(after: string | null) {
  const limit = 25;
  const rows = await prisma.giveaway.findMany({
    where: {
      family: { in: ["MEMPHIS", "ALL"] },
      ...(after && { id: { gt: after } }),
      OR: [{ discordPending: true }, { status: "PUBLISHING" }, { status: "ACTIVE", endsAt: { lte: new Date() } }],
    },
    orderBy: { id: "asc" },
    take: limit + 1,
    include: workerInclude,
  });
  const page = rows.slice(0, limit);
  return {
    giveaways: page.map(workerCard),
    nextCursor: rows.length > limit ? page[page.length - 1].id : null,
  };
}

export async function giveawayListPage(requestedPage: number) {
  const where = { family: { in: ["MEMPHIS", "ALL"] } } satisfies Prisma.GiveawayWhereInput;
  const total = await prisma.giveaway.count({ where });
  const size = 25;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(pages, Math.max(1, requestedPage));
  const giveaways = await prisma.giveaway.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: size, skip: (page - 1) * size,
    select: { id: true, prize: true, status: true, discordChannelId: true, family: true, endsAt: true, _count: { select: { participants: true } } },
  });
  return { giveaways, page, pages, total };
}

function selectWinners(ids: string[], count: number): string[] {
  const pool = [...ids];
  const selected: string[] = [];
  while (pool.length > 0 && selected.length < count) {
    selected.push(pool.splice(randomInt(pool.length), 1)[0]);
  }
  return selected;
}

export const queueDiscordUpdate = { discordPending: true, discordRevision: { increment: 1 } } as const;

type MemberRoles = { familyRoles: { fam: string; memphis: string }; roleIds: string[] };

export async function changeParticipation(id: string, discordUserId: string, join: boolean, member?: MemberRoles) {
  return prisma.$transaction(async tx => {
    const [active] = await tx.$queryRaw<Pick<Giveaway, "family" | "requiredRoleId" | "endsAt">[]>`
      SELECT family, required_role_id AS "requiredRoleId", ends_at AS "endsAt"
      FROM giveaways WHERE id = ${id} AND status = 'ACTIVE' AND family IN ('MEMPHIS', 'ALL')
      FOR UPDATE
    `;
    if (!active || active.endsAt.getTime() <= Date.now()) return { ok: false, code: "INACTIVE_GIVEAWAY" };
    if (member) {
      const roles = new Set(member.roleIds);
      if (!isFamilyEligible(active.family, member.familyRoles, roles)) return { ok: false, code: "WRONG_FAMILY" };
      if (active.requiredRoleId && !roles.has(active.requiredRoleId)) return { ok: false, code: "MISSING_ROLE", requiredRoleId: active.requiredRoleId };
    }
    const data = { giveawayId: id, discordUserId };
    const changed = join
      ? await tx.giveawayParticipant.createMany({ data: [data], skipDuplicates: true })
      : await tx.giveawayParticipant.deleteMany({ where: data });
    if (join && !changed.count) return { ok: false, code: "ALREADY_JOINED" };
    if (changed.count) await tx.giveaway.update({ where: { id }, data: queueDiscordUpdate });
    if (member) return { ok: true, code: "OK" };
    const participantCount = await tx.giveawayParticipant.count({ where: { giveawayId: id } });
    return { ok: true, code: "OK", participantCount };
  });
}

type FinishSource = { source: "AUTO" } | { source: "MANUAL"; actorUserId: string };

async function drawGiveaway(tx: Prisma.TransactionClient, id: string, source: FinishSource) {
  const transitioned = await tx.giveaway.updateMany({
    where: { id, family: { in: ["MEMPHIS", "ALL"] }, status: "ACTIVE", ...(source.source === "AUTO" ? { endsAt: { lte: new Date() } } : {}) },
    data: { endedAt: new Date(), status: "ENDED", ...queueDiscordUpdate },
  });
  if (!transitioned.count) return false;
  const { participants, winnerCount } = await tx.giveaway.findUniqueOrThrow({
    where: { id }, select: { winnerCount: true, participants: { select: { discordUserId: true } } },
  });
  const winners = selectWinners(participants.map(row => row.discordUserId), winnerCount);
  if (winners.length) await tx.giveawayWinner.createMany({ data: winners.map((discordUserId, index) => ({ giveawayId: id, discordUserId, position: index + 1 })) });
  await tx.giveawayDrawEvent.create({ data: { action: "FINISHED", giveawayId: id } });
  await tx.auditLog.create({ data: { action: source.source === "MANUAL" ? "GIVEAWAY_FINISHED_MANUALLY" : "GIVEAWAY_ENDED", ...(source.source === "MANUAL" ? { actorId: source.actorUserId } : {}), targetId: id, targetType: "Giveaway", metadata: { giveawayId: id, participantCount: participants.length, source: source.source, winnerCount: winners.length } } });
  return true;
}

export async function finishGiveaway(id: string, source: FinishSource = { source: "AUTO" }) {
  return prisma.$transaction(async tx => {
    const finished = await drawGiveaway(tx, id, source);
    const giveaway = await tx.giveaway.findFirst({ where: { id, family: { in: ["MEMPHIS", "ALL"] } }, include: giveawayInclude });
    if (!giveaway) throw new Error("NOT_FOUND");
    return { finished, giveaway };
  });
}

export async function finishGiveawayForBot(id: string) {
  return prisma.$transaction(async tx => {
    const finished = await drawGiveaway(tx, id, { source: "AUTO" });
    const row = await tx.giveaway.findFirst({ where: { id, family: { in: ["MEMPHIS", "ALL"] } }, include: workerInclude });
    if (!row) throw new Error("NOT_FOUND");
    return { finished, giveaway: workerCard(row) };
  });
}

export async function rerollGiveaway(id: string, position: number, actorUserId: string, expectedWinnerId?: string): Promise<GiveawayWithRelations> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM giveaways WHERE id = ${id} FOR UPDATE`;
    const giveaway = await tx.giveaway.findFirst({ where: { id, family: { in: ["MEMPHIS", "ALL"] } }, include: giveawayInclude });
    if (!giveaway) throw new Error("NOT_FOUND");
    if (giveaway.status !== "ENDED") throw new Error("INVALID_STATE");
    const previous = giveaway.winners.find((winner) => winner.position === position && !winner.isRerolled);
    if (!previous || (expectedWinnerId && previous.discordUserId !== expectedWinnerId)) throw new Error("WINNER_CHANGED");
    const allWon = new Set(giveaway.winners.map((winner) => winner.discordUserId));
    const candidate = selectWinners(giveaway.participants.map((entry) => entry.discordUserId).filter((discordUserId) => !allWon.has(discordUserId)), 1)[0];
    if (!candidate) throw new Error("NO_REROLL_CANDIDATE");
    await tx.giveaway.update({ where: { id }, data: queueDiscordUpdate });
    await tx.giveawayWinner.update({ where: { id: previous.id }, data: { isRerolled: true, rerolledAt: new Date() } });
    await tx.giveawayWinner.create({ data: { giveawayId: id, discordUserId: candidate, position } });
    await tx.giveawayDrawEvent.create({ data: { action: "REROLLED", actorUserId, giveawayId: id, position, previousWinnerId: previous.discordUserId, winnerId: candidate } });
    await tx.auditLog.create({ data: { action: "GIVEAWAY_REROLLED", actorId: actorUserId, targetId: id, targetType: "Giveaway", metadata: { position } } });
    return tx.giveaway.findUniqueOrThrow({ where: { id }, include: giveawayInclude });
  });
}

export function isFamilyEligible(family: GiveawayFamily, roles: { fam: string; memphis: string }, roleIds: Set<string>): boolean {
  if (!roleIds.has(roles.fam)) return false;
  if (family === "MEMPHIS") return roleIds.has(roles.memphis);
  if (family === "PHOENIX") return false;
  return true;
}
