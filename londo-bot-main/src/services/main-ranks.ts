import { FAMILY_RANKS } from "../config/familyRanks.js";
import { isRecruitRole, promotionRoleAllowlist } from "./role-allowlist.js";

/** Newbie is removable but is deliberately absent from the promotion picker. */
export const MAIN_RANK_ROLE_IDS = [...new Set([
  ...FAMILY_RANKS.filter(rank => rank.key === "NEWBIE").map(rank => rank.roleId),
  ...promotionRoleAllowlist("MEMPHIS").map(r => r.roleId),
])];

export function mainRankCleanup(family: unknown, target: string, isPosition: boolean, positionRoleIds: readonly string[] = []): string[] {
  if (isRecruitRole(target) || isPosition || !promotionRoleAllowlist(family).some(r => r.roleId === target)) return [];
  // Recruit is an additional position. Retain the underlying rank and vice versa.
  return MAIN_RANK_ROLE_IDS.filter(id => id !== target && !isRecruitRole(id) && !positionRoleIds.includes(id));
}
