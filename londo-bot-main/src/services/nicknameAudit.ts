import { AuditLogEvent, type Guild } from "discord.js";
import { logWarning } from "../utils/logger.js";

const AUDIT_FRESHNESS_MS = 10_000;

type AuditEntry = {
  changes: ReadonlyArray<{ key: string; new?: unknown }> | null;
  createdTimestamp: number;
  executorId: string | null;
  targetId: string | null;
};

export type NicknameActor = { guildOwner?: boolean; discordUserId: string; roleIds: ReadonlySet<string> };

/** Selects only a fresh MemberUpdate audit record for this target's nickname change. */
export function findFreshNicknameActorId(entries: Iterable<AuditEntry>, targetId: string, now = Date.now(), nickname?: string | null): string | null {
  for (const entry of entries) {
    const age = now - entry.createdTimestamp;
    if (entry.targetId !== targetId || age < -1_000 || age > AUDIT_FRESHNESS_MS) continue;
    if (!entry.changes?.some((change) => change.key === "nick" && (nickname === undefined || (change.new ?? null) === nickname))) continue;
    if (entry.executorId) return entry.executorId;
  }
  return null;
}

/** Resolves a verified nickname-change actor without exposing audit data in logs. */
export async function resolveNicknameActor(guild: Guild, targetId: string, nickname: string | null): Promise<NicknameActor | null> {
  try {
    // Discord can publish the audit entry shortly after guildMemberUpdate.
    let actorId: string | null = null;
    for (const delay of [0, 650, 1400, 2500]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      const logs = await guild.fetchAuditLogs({ limit: 30, type: AuditLogEvent.MemberUpdate });
      actorId = findFreshNicknameActorId(logs.entries.values(), targetId, Date.now(), nickname);
      if (actorId) break;
    }
    if (!actorId) return null;
    if (actorId === guild.ownerId || actorId === guild.client?.user?.id) {
      return {guildOwner: actorId === guild.ownerId, discordUserId: actorId, roleIds:new Set()};
    }
    const actor = await guild.members.fetch({ user: actorId, force: true });
    return { guildOwner: actor.id === guild.ownerId, discordUserId: actor.id, roleIds: new Set(actor.roles.cache.keys()) };
  } catch (error) {
    logWarning(`[NICKNAME_GUARD] Audit log lookup unavailable for ${targetId}: ${error instanceof Error ? error.name : "unknown error"}`);
    return null;
  }
}
