import type { Guild, GuildMember } from "discord.js";
import type { FamilyRoleIds, VoiceConfig } from "../types/family.js";
import { logWarning } from "../utils/logger.js";

type Delivery = Promise<boolean | void>;
export type VoicePersistence = { reconcile(ids: string[]): Delivery; start(id: string): Delivery; settle(id: string, keepActive: boolean): Delivery };
type Candidate = { channelId: string | null; deaf: boolean; member: GuildMember; mute: boolean; participantCount: number };

/** Discord.js computes channel.members by scanning all voice states on every access. */
export function voiceCandidates(guild: Guild): Candidate[] {
  const participants = new Map<string, number>();
  const connected: Array<Candidate & { channelId: string }> = [];
  for (const state of guild.voiceStates.cache.values()) {
    const member = state.member;
    if (!member || !state.channelId || !state.channel) continue;
    participants.set(state.channelId, (participants.get(state.channelId) ?? 0) + 1);
    connected.push({ channelId: state.channelId, deaf: Boolean(state.deaf), member, mute: Boolean(state.mute), participantCount: 0 });
  }
  for (const candidate of connected) candidate.participantCount = participants.get(candidate.channelId) ?? 0;
  return connected;
}

function confirmed(result: boolean | void) {
  if (result === false) throw new Error("Voice delivery was not confirmed.");
}

/** Capture eligibility at the gateway event and apply changes in order, including checkpoints. */
export class VoiceTracker {
  private active = new Set<string>();
  private desired = new Set<string>();
  private pending = Promise.resolve();
  private continuouslyActive: Set<string> | null = null;
  constructor(private readonly persistence: VoicePersistence, private readonly roles: FamilyRoleIds, private readonly config: VoiceConfig) {}

  private valid(candidate: Candidate): boolean {
    const state = candidate.member.voice;
    return candidate.member.roles.cache.has(this.roles.fam) && Boolean(candidate.channelId) && candidate.channelId !== this.config.afkChannelId && !candidate.mute && !candidate.deaf && candidate.participantCount >= 2 && !state.selfMute && !state.selfDeaf && !state.serverMute && !state.serverDeaf;
  }

  private enqueue(desired: Set<string>, operation: () => Promise<void>): Promise<void> {
    this.pending = this.pending.then(async () => {
      if (this.continuouslyActive) {
        for (const id of this.continuouslyActive) if (!desired.has(id)) this.continuouslyActive.delete(id);
      }
      try { await operation(); }
      catch {
        this.continuouslyActive ??= new Set([...this.active].filter(id => desired.has(id)));
        logWarning("[VOICE] Site confirmation unavailable. The next checkpoint will reconcile current voice sessions.");
      }
    });
    return this.pending;
  }

  private async recover(desired: Set<string>) {
    confirmed(await this.persistence.reconcile([...desired]));
    this.active = new Set(desired);
    this.continuouslyActive = null;
  }

  reconcile(candidates: Candidate[], restart = false): Promise<void> {
    const desired = new Set(candidates.filter(candidate => this.valid(candidate)).map(candidate => candidate.member.id));
    if (!restart && desired.size === this.desired.size && [...desired].every(id => this.desired.has(id))) return this.pending;
    this.desired = desired;
    return this.enqueue(desired, async () => {
      if (restart) return this.recover(desired);
      if (this.continuouslyActive) return;
      for (const id of this.active) if (!desired.has(id)) {
        confirmed(await this.persistence.settle(id, false));
        this.active.delete(id);
      }
      for (const id of desired) if (!this.active.has(id)) {
        confirmed(await this.persistence.start(id));
        this.active.add(id);
      }
    });
  }

  checkpoint(): Promise<void> {
    const desired = this.desired;
    return this.enqueue(desired, async () => {
      // A failed keep-active checkpoint cannot open or close a session. Its stored cursor is safe to retry.
      try {
        for (const id of this.continuouslyActive ?? this.active) confirmed(await this.persistence.settle(id, true));
      } catch {
        logWarning("[VOICE] Checkpoint unavailable. Confirmed sessions will retry from their saved cursor.");
        return;
      }
      if (this.continuouslyActive) await this.recover(desired);
    });
  }

  get activeCount(): number { return this.active.size; }
}
