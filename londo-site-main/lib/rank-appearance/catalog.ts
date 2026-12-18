import { FAMILY_RANK_ENV_NAMES, FAMILY_RANK_METADATA, type FamilyRankDefinition } from "./metadata";

export { FAMILY_RANK_ENV_NAMES };
export type { FamilyRankDefinition };

function loadRankCatalog(): { ranks: readonly FamilyRankDefinition[]; error: string | null } {
  const ranks = FAMILY_RANK_METADATA.map(({ envName, ...rank }) => ({
    ...rank,
    roleId: process.env[envName]?.trim() ?? "",
  }));
  if (ranks.every(rank => !rank.roleId)) return { ranks: [], error: null };
  const invalid = ranks.findIndex(rank => !/^\d{17,20}$/.test(rank.roleId));
  if (invalid !== -1) return { ranks: [], error: `${FAMILY_RANK_METADATA[invalid].envName} must be configured with a Discord snowflake.` };
  if (new Set(ranks.map(rank => rank.roleId)).size !== ranks.length) {
    return { ranks: [], error: "Configured family rank role IDs must be distinct." };
  }
  return { ranks, error: null };
}

export const { ranks: FAMILY_RANKS, error: rankConfigurationError } = loadRankCatalog();

// An invalid mapping must never turn a Discord observation into a grant or revocation.
export function requireValidRankConfiguration() {
  if (rankConfigurationError) throw new Error(rankConfigurationError);
}
