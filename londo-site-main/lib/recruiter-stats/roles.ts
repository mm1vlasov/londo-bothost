import { STAFF_ROLES_MAX_AGE_MS } from "../access/session-policy";
import { getDiscordMemberRoleIds } from "../discord/client";
import { parseFullAccessDiscordIds } from "../permissions/full-access";
import { FAMILY_RANKS } from "../rank-appearance/catalog";

type Reviewer = {
  discordId: string;
  accessSnapshot: { roleIds: unknown; observedAt: Date } | null;
};

export async function recruitersOnly<T extends Reviewer>(
  reviewers: T[],
  fetchRoles = getDiscordMemberRoleIds,
): Promise<T[]> {
  const roles = new Set(FAMILY_RANKS.filter(rank =>
    rank.key === "MEMPHIS_RECRUIT" || rank.key === "MEMPHIS_CUR_RECRUIT"
  ).map(rank => rank.roleId));
  // Full-access accounts are skipped by the normal role synchronization.
  const unsynced = parseFullAccessDiscordIds(process.env.FULL_ACCESS_DISCORD_IDS);
  const result: T[] = [];
  for (const user of reviewers) {
    const snapshot = user.accessSnapshot;
    const age = snapshot ? Date.now() - snapshot.observedAt.getTime() : Infinity;
    const ids = !unsynced.has(user.discordId) && age >= -60000 && age < STAFF_ROLES_MAX_AGE_MS && Array.isArray(snapshot?.roleIds)
      ? snapshot.roleIds
      : await fetchRoles(user.discordId).catch(() => []);
    if (ids.some(id => roles.has(id))) result.push(user);
  }
  return result;
}
