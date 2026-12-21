import { applicationIdentity } from "@/lib/applications/answers";
import {getRankColors} from "@/lib/rank-appearance/service";
import {FAMILY_RANKS} from "@/lib/rank-appearance/catalog";
import {getRankColor} from "@/lib/rank-appearance/rules";
import { canUseFeature } from "@/lib/permissions/features";
import type { EffectiveAccess } from "@/lib/permissions/rbac";
import type { Family } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { formatBirthdayLabel } from "@/lib/profile/birthday";
import { rosterIdentity } from "./profile-identity";

export type RosterEntry = { rankRoleId?:string|null; rankColor?:string; afkUntil?: string | null; balance: string | null; birthday: string | null; discordDisplayName: string; discordUserId: string; profileId: string; gameNickname: string | null; rankDisplayName: string | null; rankPriority: number | null; staticId: string | null; totalVoiceSeconds: bigint | null; username: string };
const rankPriorityByRoleId = new Map(FAMILY_RANKS.map(rank => [rank.roleId, rank.key === "ELITE" ? 6.2 : rank.key === "LEGEND" ? 6.1 : rank.priority]));

/** Reads the current bot-synchronized roster, highest configured rank first. */
export async function getFamilyRoster(family: Family, viewer?: {discordId: string; effectiveAccess: EffectiveAccess}): Promise<RosterEntry[]> {
  const rows = await prisma.familyMembership.findMany({ where: { active: true, family }, include: { identity: { select: { displayName: true, gameNickname: true, staticId: true, username: true } } } });
  const discordIds = rows.map((row) => row.discordUserId);
  const [afk, profiles, siteUsers, customizations, colors, applications] = await Promise.all([
    prisma.afkSession.findMany({ where: { family, status: "ACTIVE", endAt: { gt: new Date() } }, select: { discordUserId: true, endAt: true } }),
    prisma.voiceProfile.findMany({ where: { discordUserId: { in: discordIds } }, select: {discordUserId: true, totalVoiceSeconds: true, balance: true} }),
    prisma.user.findMany({ where: { discordId: { in: discordIds }, status: "ACTIVE" }, select: { id: true, discordId: true, birthdayMonth: true, birthdayDay: true, birthdayYear: true } }),
    prisma.profileCustomization.findMany({ where: { user: { is: { discordId: { in: discordIds }, status: "ACTIVE" } } }, select: { customGameNickname: true, customStaticId: true, showGameNickname: true, showStaticId: true, showBirthday: true, showVoiceTime: true, showCoins: true, user: { select: { discordId: true } } } }),
    getRankColors(),
    prisma.familyApplication.findMany({
      where: { family, status: "ACCEPTED", discordUserId: { in: discordIds } },
      distinct: ["discordUserId"], orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { discordUserId: true, answers: true },
    }),
  ]);
  const statics = new Map(applications.map(a => [a.discordUserId, applicationIdentity(a.answers)?.staticId]));
  const afkById = new Map(afk.map(s=>[s.discordUserId,s.endAt.toISOString()]));
  const profileById = new Map(profiles.map((profile) => [profile.discordUserId, profile]));
  const userByDiscordId = new Map(siteUsers.map((user) => [user.discordId, user]));
  const customizationByDiscordId = new Map(customizations.map((customization) => [customization.user.discordId, customization]));
  return rows.map((row) => {
    const profile = profileById.get(row.discordUserId);
    const user = userByDiscordId.get(row.discordUserId);
    const privacy = customizationByDiscordId.get(row.discordUserId);
    const own = viewer?.discordId === row.discordUserId;
    const identity = rosterIdentity({...row.identity, staticId: statics.get(row.discordUserId) ?? row.identity.staticId}, privacy);
    const visibleBalance = own || privacy?.showCoins || (viewer && canUseFeature(viewer.effectiveAccess, "economy"));
    return { rankRoleId: row.rankRoleId, rankColor: getRankColor(row.rankRoleId, colors), afkUntil: afkById.get(row.discordUserId) ?? null, balance: visibleBalance ? profile?.balance.toString() ?? "0" : null, birthday: own || privacy?.showBirthday ? formatBirthdayLabel(user?.birthdayMonth, user?.birthdayDay, user?.birthdayYear) : null, discordDisplayName: row.identity.displayName, discordUserId: row.discordUserId, profileId: user?.id ?? row.discordUserId, gameNickname: own || privacy?.showGameNickname !== false ? identity.gameNickname : null, rankDisplayName: row.rankDisplayName, rankPriority: rankPriorityByRoleId.get(row.rankRoleId ?? "") ?? row.rankPriority ?? null, staticId: own || (privacy?.showStaticId ?? Boolean(statics.get(row.discordUserId))) ? identity.staticId : null, totalVoiceSeconds: own || privacy?.showVoiceTime ? profile?.totalVoiceSeconds ?? BigInt(0) : null, username: row.identity.username };
  }).sort((left, right) => (right.rankPriority ?? -1) - (left.rankPriority ?? -1) || (left.gameNickname ?? left.discordDisplayName).localeCompare(right.gameNickname ?? right.discordDisplayName, "ru"));
}

export async function getFamilyRosterStats(family: Family) {
  const now = new Date();
  const [members, onLeave] = await Promise.all([
    prisma.familyMembership.count({ where: { family, active: true } }),
    prisma.afkSession.count({ where: { family, status: "ACTIVE", endAt: { gt: now } } }),
  ]);
  return { members, onLeave };
}
