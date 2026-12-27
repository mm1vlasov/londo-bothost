import { recruitersOnly } from "./roles";
import { applicationIdentity } from "@/lib/applications/answers";
import { prisma } from "@/lib/db/prisma";

type RecruiterStat = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  total: number;
  applications: number;
  promotions: number;
  vacations: number;
  approved: number;
  rejected: number;
};

export async function getRecruiterStats(): Promise<RecruiterStat[]> {
  const [applications, promotions, vacations] = await Promise.all([
    prisma.familyApplication.groupBy({ by: ["reviewedByUserId", "status"], where: { reviewedByUserId: { not: null }, status: { in: ["ACCEPTED", "REJECTED"] } }, _count: { _all: true } }),
    prisma.promotionApplication.groupBy({ by: ["reviewedByDiscordId", "status"], where: { reviewedByDiscordId: { not: null }, status: { in: ["APPROVED", "REJECTED"] } }, _count: { _all: true } }),
    prisma.afkApplication.groupBy({ by: ["reviewedByDiscordId", "status"], where: { reviewedByDiscordId: { not: null }, status: { in: ["APPROVED", "REJECTED", "ENDED", "CANCELLED"] } }, _count: { _all: true } }),
  ]);

  const userIds = applications.map((item) => item.reviewedByUserId).filter((id): id is string => Boolean(id));
  const discordIds = [...promotions.map((item) => item.reviewedByDiscordId), ...vacations.map((item) => item.reviewedByDiscordId)].filter((id): id is string => Boolean(id));
  const reviewers = await prisma.user.findMany({
    where: { OR: [{ id: { in: userIds } }, { discordId: { in: discordIds } }] },
    select: { id: true, discordId: true, avatar: true,
      accessSnapshot: { select: { roleIds: true, observedAt: true } },
      profileCustomization: { select: { customGameNickname: true, showGameNickname: true } } },
  });
  const users = await recruitersOnly(reviewers);
  if (!users.length) return [];
  const ids = users.map(user => user.discordId);
  const [identities, accepted] = await Promise.all([
    prisma.discordIdentity.findMany({
      where: { discordUserId: { in: ids } },
      select: { discordUserId: true, gameNickname: true, avatarUrl: true },
    }),
    prisma.familyApplication.findMany({
      where: { discordUserId: { in: ids }, family: "MEMPHIS", status: "ACCEPTED" },
      distinct: ["discordUserId"],
      orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { discordUserId: true, answers: true },
    }),
  ]);
  const profiles = new Map(identities.map(row => [row.discordUserId, row]));
  const nicknames = new Map(accepted.map(row => [row.discordUserId, applicationIdentity(row.answers)?.gameNickname]));
  const byId = new Map(users.map((user) => [user.id, user]));
  const byDiscord = new Map(users.map((user) => [user.discordId, user]));
  const stats = new Map<string, RecruiterStat>();
  const get = (user: (typeof users)[number]) => {
    const current = stats.get(user.id);
    if (current) return current;
    const profile = profiles.get(user.discordId);
    const settings = user.profileCustomization;
    const displayName = settings?.showGameNickname === false ? "Ник скрыт" :
      settings?.customGameNickname?.trim() || nicknames.get(user.discordId)?.trim() ||
      profile?.gameNickname?.trim() || "Ник не указан";
    const value = { id: user.id, displayName, avatarUrl: user.avatar || profile?.avatarUrl || null, total: 0, applications: 0, promotions: 0, vacations: 0, approved: 0, rejected: 0 };
    stats.set(user.id, value);
    return value;
  };
  for (const item of applications) { const user = item.reviewedByUserId ? byId.get(item.reviewedByUserId) : null; if (!user) continue; const stat = get(user); stat.total += item._count._all; stat.applications += item._count._all; if (item.status === "ACCEPTED") stat.approved += item._count._all; else stat.rejected += item._count._all; }
  for (const item of promotions) { const user = item.reviewedByDiscordId ? byDiscord.get(item.reviewedByDiscordId) : null; if (!user) continue; const stat = get(user); stat.total += item._count._all; stat.promotions += item._count._all; if (item.status === "APPROVED") stat.approved += item._count._all; else stat.rejected += item._count._all; }
  for (const item of vacations) { const user = item.reviewedByDiscordId ? byDiscord.get(item.reviewedByDiscordId) : null; if (!user) continue; const stat = get(user); stat.total += item._count._all; stat.vacations += item._count._all; if (item.status === "APPROVED" || item.status === "ENDED") stat.approved += item._count._all; else stat.rejected += item._count._all; }
  return [...stats.values()].sort((a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName, "ru"));
}
