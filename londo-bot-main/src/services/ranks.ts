import { resolvePromotionRank } from "./promotionRanks.js";
import type { GuildMember } from "discord.js";
import { FAMILY_RANKS, type FamilyRankDefinition } from "../config/familyRanks.js";
import type { Family } from "../types/family.js";

export type ResolvedFamilyRank = Pick<FamilyRankDefinition, "key" | "label" | "priority" | "roleId">;

function normalizedRoleName(value: string): string {
  return value.toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g, "");
}

/** Resolves a member's highest configured rank in one family scope. */
export function resolveFamilyRank(member: GuildMember, family: Family): ResolvedFamilyRank | null {
  if (family !== "MEMPHIS") return null;
  const scopedRanks = FAMILY_RANKS.filter((rank) => rank.scopes.includes(family));
  const roles = [...member.roles.cache.entries()];
  const matching = roles.flatMap(([roleId, role]) => {
    const named = scopedRanks.filter((rank) =>
      typeof role?.name === "string" && rank.roleNames?.includes(normalizedRoleName(role.name))
    );
    return named.length ? named : scopedRanks.filter((rank) => rank.roleId === roleId);
  });
  const rank = matching.sort((left, right) => right.priority - left.priority || scopedRanks.indexOf(left) - scopedRanks.indexOf(right))[0];

  if (!rank || (rank.priority < 7 && rank.key !== "LEGEND" && rank.key !== "ELITE")) { const promotion = resolvePromotionRank(id => member.roles.cache.has(id), family); if (promotion) return promotion; }
  if (!rank) return null;
  const chief = matching.find(item => item.key === "MEMPHIS_CUR_RECRUIT");
  const label = chief && rank !== chief ? rank.label + " · " + chief.label : rank.label;
  return { key: rank.key, label, priority: rank.priority, roleId: rank.roleId };
}
