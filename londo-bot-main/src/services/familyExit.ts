import { setTimeout as wait } from "node:timers/promises";
import { AuditLogEvent, PermissionFlagsBits, Routes, type Guild, type GuildAuditLogsEntry } from "discord.js";
import type { FamilyRoleIds } from "../types/family.js";
import { describeDiscordError, logInfo, logWarning } from "../utils/logger.js";

const MAX_EVENT_AGE_MS = 120_000;
const READ_RETRY_DELAY_MS = 750;
type FamilyRoleChange = { id: string; at: number; pending?: AbortController };

function temporaryReadFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("status" in error && typeof error.status === "number") return error.status >= 500 && error.status < 600;
  return "code" in error && ["ECONNRESET", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(String(error.code));
}

/** Enabled only on servers where a moderator removing FAM explicitly records a family exit. */
export class FamilyExitHandler {
  private readonly latest = new Map<string, FamilyRoleChange>();
  private nextCleanup = 0;
  private stopped = false;

  constructor(private readonly guildId: string, private readonly roles: FamilyRoleIds) {}

  cancelPending(memberId: string): void {
    this.latest.get(memberId)?.pending?.abort();
  }

  stop(): void {
    this.stopped = true;
    for (const change of this.latest.values()) change.pending?.abort();
    this.latest.clear();
  }

  private remember(memberId: string, entry: GuildAuditLogsEntry): FamilyRoleChange | null {
    const now = Date.now();
    const at = entry.createdTimestamp;
    if (at + MAX_EVENT_AGE_MS <= now || at > now + 5_000) return null;
    if (now >= this.nextCleanup) {
      for (const [id, change] of this.latest) {
        if (change.at + MAX_EVENT_AGE_MS <= now) this.latest.delete(id);
      }
      this.nextCleanup = now + MAX_EVENT_AGE_MS;
    }
    const previous = this.latest.get(memberId);
    if (previous) {
      if (previous.at > at || previous.id === entry.id) return null;
      previous.pending?.abort();
      // Different changes in one millisecond have no reliable business ordering.
      if (previous.at === at) return null;
    }
    const change: FamilyRoleChange = { id: entry.id, at };
    this.latest.set(memberId, change);
    return change;
  }

  async handle(entry: GuildAuditLogsEntry, guild: Guild): Promise<void> {
    const { targetId, executorId } = entry;
    if (this.stopped || guild.id !== this.guildId || !guild.available || entry.action !== AuditLogEvent.MemberRoleUpdate || !targetId) return;

    const removed = entry.changes.flatMap(change => change.key === "$remove" ? change.new ?? [] : []);
    const added = entry.changes.flatMap(change => change.key === "$add" ? change.new ?? [] : []);
    const lostFam = removed.some(role => role.id === this.roles.fam);
    const gainedMembershipRole = added.some(role => role.id === this.roles.fam || role.id === this.roles.memphis);
    if (!lostFam && !gainedMembershipRole) return;
    // Bot rollbacks and grants supersede old decisions even though they never authorize a kick.
    const change = this.remember(targetId, entry);
    if (!change || gainedMembershipRole || !executorId || targetId === executorId || targetId === guild.ownerId
      || executorId === guild.client.user.id || entry.executor?.bot) return;

    const expires = change.at + MAX_EVENT_AGE_MS;
    const controller = new AbortController();
    change.pending = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(0, expires - Date.now()))]);
    try {
      const removedMemphis = removed.some(role => role.id === this.roles.memphis);
      const verify = () => this.mayKick(guild, targetId, executorId, change, removedMemphis, signal);
      let eligible: boolean;
      try {
        eligible = await verify();
      } catch (error) {
        if (!temporaryReadFailure(error) || signal.aborted || Date.now() + READ_RETRY_DELAY_MS >= expires) throw error;
        await wait(READ_RETRY_DELAY_MS, undefined, { signal });
        eligible = await verify();
      }
      if (!eligible || !guild.available || signal.aborted || Date.now() >= expires) return;
      // Use the same DELETE as GuildMember.kick, with cancellation while the shared REST queue is waiting.
      await guild.client.rest.delete(Routes.guildMember(guild.id, targetId), {
        reason: `Выход из семьи Londo на сервере Memphis. Запись журнала Discord ${entry.id}.`, signal,
      });
      logInfo(`[FAMILY EXIT] Kick completed for audit ${entry.id}.`);
    } catch (error) {
      if (signal.aborted || (typeof error === "object" && error !== null && "code" in error && error.code === 10007)) return;
      logWarning(`[FAMILY EXIT] Audit ${entry.id}: ${describeDiscordError(error)}`);
    } finally {
      delete change.pending;
    }
  }

  private async mayKick(guild: Guild, targetId: string, executorId: string, change: FamilyRoleChange, removedMemphis: boolean, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || !guild.available) return false;
    const actor = await guild.members.fetch({ user: executorId, force: true, cache: false });
    if (signal.aborted) return false;
    if (actor.user.bot || !actor.permissions.has(PermissionFlagsBits.KickMembers)) {
      logWarning(`[FAMILY EXIT] Skipped audit ${change.id}: executor cannot authorize a kick.`);
      return false;
    }
    const target = await guild.members.fetch({ user: targetId, force: true, cache: false });
    if (signal.aborted || target.partial || target.user.bot || target.id === guild.ownerId
      || target.joinedTimestamp == null || target.joinedTimestamp >= change.at
      || !guild.roles.cache.has(this.roles.fam) || !guild.roles.cache.has(this.roles.memphis)
      || target.roles.cache.has(this.roles.fam) || !(target.roles.cache.has(this.roles.memphis) || removedMemphis)) return false;
    if (!target.kickable || (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0)) {
      logWarning(`[FAMILY EXIT] Skipped audit ${change.id}: check Kick Members and role hierarchy.`);
      return false;
    }
    return true;
  }
}
