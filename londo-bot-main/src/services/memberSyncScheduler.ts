import type { GuildMember, PartialGuildMember } from "discord.js";
import { logWarning } from "../utils/logger.js";

type MemberSync = (member: GuildMember, observedAt: string) => Promise<void>;

/** Coalesces bursty member updates so Discord role edits yield one final site sync. */
export class MemberSyncScheduler {
  private readonly pending = new Map<string, NodeJS.Timeout>();

  constructor(private readonly sync: MemberSync, private readonly delayMs = 1_000) {}

  schedule(member: GuildMember | PartialGuildMember): void {
    this.cancel(member.id);
    const observedAt = new Date().toISOString();
    const timer = setTimeout(async () => {
      try {
        const current = member.partial ? await member.fetch() : member;
        if (this.pending.get(member.id) === timer) await this.sync(current, observedAt);
      } catch {
        logWarning("[ROSTER] Member update unavailable; the next full snapshot will reconcile it.");
      } finally {
        if (this.pending.get(member.id) === timer) this.pending.delete(member.id);
      }
    }, this.delayMs);
    timer.unref();
    this.pending.set(member.id, timer);
  }

  cancel(id: string): void {
    clearTimeout(this.pending.get(id));
    this.pending.delete(id);
  }

  dispose(): void {
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }
}
