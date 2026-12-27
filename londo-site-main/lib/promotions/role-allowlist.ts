import { FAMILY_RANKS } from "../rank-appearance/catalog";

const rankIds = new Map(FAMILY_RANKS.map(rank => [rank.key, rank.roleId]));
const targets = ["BABY_LONDO", "LONDO", "MEMPHIS_RECRUIT", "MAIN"] as const;

export function promotionRoleAllowlist(family: unknown): readonly { roleId: string; order: number }[] {
  if (family !== "MEMPHIS" || !rankIds.size) return [];
  return targets.map((key,index) => {
    const roleId = rankIds.get(key);
    if (!roleId) throw new Error(`Missing configured rank role: ${key}.`);
    return {roleId, order:index+1};
  });
}

export function isRecruitRole(id: string) {
  return id === rankIds.get("MEMPHIS_RECRUIT");
}

export function canTakeRecruit(roles: readonly string[]) {
  return FAMILY_RANKS.some(rank => rank.priority >= 4 && !isRecruitRole(rank.roleId) && roles.includes(rank.roleId));
}

export function isPromotionRoleAllowed(family: unknown, roleId: unknown): boolean {
  return typeof roleId === "string" && promotionRoleAllowlist(family).some(role => role.roleId === roleId);
}

export function assertPromotionRoleAllowed(family: unknown, roleId: unknown): void {
  if (!isPromotionRoleAllowed(family, roleId)) throw new Error("Эта Discord-роль недоступна для повышений на выбранном сервере.");
}

/** Preserve Discord labels/positions and earlier safety checks; match by ID, never by name. */
export function filterPromotionRoles<T extends { id: string }>(roles: readonly T[], family: unknown): T[] {
  return promotionRoleAllowlist(family).flatMap(allowed => {
    const role = roles.find(candidate => candidate.id === allowed.roleId);
    return role ? [role] : [];
  });
}

export function promotionRequirement(roleId: string) {
  if (roleId === rankIds.get("MAIN")) return "Месяц в семье и участие в активностях семьи.";
  if (roleId === rankIds.get("LONDO")) return "Неделя в семье.";
  if (roleId === rankIds.get("BABY_LONDO")) return "Сменить фамилию на Londo.";
  if (isRecruitRole(roleId)) return "Ранг Londo или выше и успешный обзвон. Основной ранг сохраняется.";
  return "";
}

export function eligibleFrom(roleId: string, joined: Date) {
  const date = new Date(joined);
  if (roleId === rankIds.get("LONDO")) date.setUTCDate(date.getUTCDate()+7);
  if (roleId === rankIds.get("MAIN")) {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth()+1,1);
    const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    date.setUTCDate(Math.min(day,last));
  }
  return date;
}

export function replacesHigherRank(target: string, roles: readonly string[]) {
  const base = ["NEWBIE","BABY_LONDO","LONDO","MAIN","ELITE","LEGEND"];
  const rank = FAMILY_RANKS.find(r => r.roleId === target);
  return Boolean(rank && base.includes(rank.key) && FAMILY_RANKS.some(r =>
    base.includes(r.key) && r.priority > rank.priority && roles.includes(r.roleId)));
}
