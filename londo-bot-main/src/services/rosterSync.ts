import type { Collection, Guild, GuildMember } from "discord.js";
import type { Family } from "../types/family.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import type { RosterMember } from "./members.js";
import { logWarning } from "../utils/logger.js";

const ROSTER_TIMEOUT_MS = 40_000;

type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** A roster replacement deactivates missing members, so it needs the entire guild. */
export function completeGuildSnapshot(members: { size: number; values(): IterableIterator<{ partial: boolean }> }, expected: number): boolean {
  if (!members.size || members.size !== expected) return false;
  for (const member of members.values()) if (member.partial) return false;
  return true;
}

/** Keep at most one guild-wide request in flight. Partial lists must never replace stored roles. */
export function watchGuildRoster(
  guild: Guild,
  onComplete: (members: Collection<string, GuildMember>, observedAt: string, first: boolean) => Promise<void>,
  periodic: boolean,
): () => void {
  let stopped = false;
  let first = true;
  let timer: NodeJS.Timeout | undefined;

  async function poll() {
    const observedAt = new Date().toISOString();
    let delay = 60_000;
    try {
      const members = await guild.members.fetch();
      if (stopped) return;
      if (completeGuildSnapshot(members, guild.memberCount)) {
        await onComplete(members, observedAt, first);
        first = false;
        if (!periodic) return;
        delay = 300_000;
      } else {
        logWarning(`[ROSTER] Incomplete guild snapshot (${members.size}/${guild.memberCount}). Keeping stored roles. Retrying in 60 s.`);
      }
    } catch {
      if (!stopped) logWarning("[ROSTER] Full reconciliation unavailable. Keeping stored roles. Retrying in 60 s.");
    }
    if (!stopped) timer = setTimeout(poll, delay).unref();
  }

  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

function endpointFor(siteUrl: string): string {
  return new URL("/api/internal/roster", siteUrl).toString();
}

function rosterPayload(serverId: string, family: Family, members: RosterMember[], observedAt: string) {
  return {
    family,
    observedAt,
    members: members.map((member) => ({
      avatarUrl: member.avatarUrl,
      discordDisplayName: member.discordDisplayName,
      discordUserId: member.discordUserId,
      discordUsername: member.discordUsername,
      gameNickname: member.gameNickname,
      rankDisplayName: member.rank?.label ?? null,
      rankKey: member.rank?.key ?? null,
      rankPriority: member.rank?.priority ?? null,
      rankRoleId: member.rank?.roleId ?? null,
      staticId: member.staticId,
    })),
    serverId,
  };
}

/** Delivers one family snapshot without retries; roster reads remain non-fatal to the bot. */
export async function syncFamilyRoster(
  config: SiteLogConfig,
  serverId: string,
  family: Family,
  members: RosterMember[],
  options: { fetchImplementation?: FetchImplementation; timeoutMs?: number; observedAt?: string } = {},
): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? ROSTER_TIMEOUT_MS);

  try {
    const response = await (options.fetchImplementation ?? globalThis.fetch)(endpointFor(config.siteUrl), {
      body: JSON.stringify(rosterPayload(serverId, family, members, options.observedAt ?? new Date().toISOString())),
      headers: { "content-type": "application/json", "x-londo-bot-secret": config.apiSecret },
      method: "POST",
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 500);
      logWarning(`Roster sync failed for ${family}: HTTP ${response.status}${detail ? `: ${detail}` : "."}`);
      return false;
    }
    return true;
  } catch {
    logWarning(`Roster sync failed for ${family}: network error.`);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
