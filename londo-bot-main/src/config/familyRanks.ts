import type { Family } from "../types/family.js";

export type FamilyRankDefinition = {
  key: string;
  label: string;
  priority: number;
  roleId: string;
  scopes: readonly Family[];
  roleNames?: readonly string[];
};

const BOTH_FAMILIES = ["MEMPHIS"] as const;
export const FAMILY_RANK_ENV_NAMES = [
  "OWNER_ROLE_ID",
  "MEMPHIS_DEP_OWNER_ROLE_ID",
  "MEMPHIS_HIGH_STAFF_ROLE_ID",
  "MEMPHIS_CUR_RECRUIT_ROLE_ID",
  "MEMPHIS_RECRUIT_ROLE_ID",
  "LEGEND_ROLE_ID",
  "ELITE_ROLE_ID",
  "MAIN_ROLE_ID",
  "DEVELOPER_ROLE_ID",
  "LONDO_ROLE_ID",
  "YOUNG_LONDO_ROLE_ID",
  "BABY_LONDO_ROLE_ID",
  "NEWBIE_ROLE_ID",
] as const;

function configuredRoleId(name: typeof FAMILY_RANK_ENV_NAMES[number]): string {
  const value = process.env[name]?.trim() || (name === "DEVELOPER_ROLE_ID" ? "1585096916109365388" : "");
  if (!/^\d{17,20}$/.test(value)) throw new Error(`${name} must be configured with a Discord snowflake.`);
  return value;
}

/**
 * Canonical roster rank mapping. Only roles listed here can resolve a rank;
 * Discord role position and unconfigured roles are ignored.
 */
const ranks: readonly (Omit<FamilyRankDefinition, "roleId"> & { envName: typeof FAMILY_RANK_ENV_NAMES[number] })[] = [
  { key: "OWNER", label: "Owner", priority: 13, envName: "OWNER_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["owner"] },
  { key: "DEVELOPER", label: "Developer", priority: 12, envName: "DEVELOPER_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: [] },
  { key: "MEMPHIS_CUR_RECRUIT", label: "Chief Recruit", priority: 11, envName: "MEMPHIS_CUR_RECRUIT_ROLE_ID", scopes: ["MEMPHIS"], roleNames: ["londestrecruit", "chiefrecruit", "curator", "curatorrecruit", "recruitcurator", "currecruit", "currentrecruit"] },
  { key: "MEMPHIS_DEP_OWNER", label: "Dep. Owner", priority: 10, envName: "MEMPHIS_DEP_OWNER_ROLE_ID", scopes: ["MEMPHIS"], roleNames: ["depowner", "deputyowner"] },
  { key: "MEMPHIS_HIGH_STAFF", label: "High Staff", priority: 9, envName: "MEMPHIS_HIGH_STAFF_ROLE_ID", scopes: ["MEMPHIS"], roleNames: ["highstaff"] },
  { key: "ELITE", label: "Elite", priority: 8, envName: "ELITE_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: [] },
  { key: "LEGEND", label: "Legend", priority: 7, envName: "LEGEND_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: [] },
  { key: "MEMPHIS_RECRUIT", label: "Recruit", priority: 6, envName: "MEMPHIS_RECRUIT_ROLE_ID", scopes: ["MEMPHIS"], roleNames: ["recruit"] },
  { key: "MAIN", label: "Main", priority: 5, envName: "MAIN_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["main"] },
  { key: "LONDO", label: "Londo", priority: 4, envName: "LONDO_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["londo"] },
  { key: "YOUNG_LONDO", label: "Young Londo", priority: 3, envName: "YOUNG_LONDO_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["younglondo"] },
  { key: "BABY_LONDO", label: "Baby Londo", priority: 2, envName: "BABY_LONDO_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["babylondo"] },
  { key: "NEWBIE", label: "Newbie", priority: 1, envName: "NEWBIE_ROLE_ID", scopes: BOTH_FAMILIES, roleNames: ["newbie"] },
];

export const FAMILY_RANKS: readonly FamilyRankDefinition[] = ranks.filter(r => r.key !== "YOUNG_LONDO" || process.env[r.envName]?.trim()).map(({ envName, ...rank }) => ({
  ...rank,
  roleId: configuredRoleId(envName),
}));
if (new Set(FAMILY_RANKS.map(rank => rank.roleId)).size !== FAMILY_RANKS.length) {
  throw new Error("Configured family rank role IDs must be distinct.");
}
