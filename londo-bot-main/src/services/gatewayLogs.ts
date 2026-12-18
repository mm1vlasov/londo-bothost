import { randomUUID } from "node:crypto";
import type { GuildMember, PartialGuildMember, VoiceState } from "discord.js";
import type { WelcomeConfig } from "../types/family.js";
import type { SystemLogEvent } from "./siteLogs.js";
import type { MemberNotice } from "./welcome.js";

// Discord always includes @everyone, whose ID equals the guild ID.
function roleSnapshot(member: GuildMember | PartialGuildMember): string[] | null {
  if (member.partial || !member.roles?.cache) return null;
  return [...member.roles.cache.keys()].filter(id => id !== member.guild.id).sort();
}

export function roleHistoryEvent(before: GuildMember | PartialGuildMember, after: GuildMember): SystemLogEvent | null {
  const current = roleSnapshot(after);
  if (!current) return null;
  const previous = roleSnapshot(before);
  if (previous && previous.length === current.length && previous.every((id, index) => id === current[index])) return null;
  return {
    type: "SYSTEM_EVENT", sourceEventId: `member-roles:${randomUUID()}`, serverId: after.guild.id,
    occurredAt: new Date().toISOString(), target: { discordId: after.id, username: after.user.username, displayName: after.displayName },
    metadata: { event: "DISCORD_MEMBER_ROLES", discordRoleIds: current },
    summary: `Сохранены роли участника ${after.displayName}.`,
  };
}

export function membershipEvent(kind: "join" | "leave", member: GuildMember | PartialGuildMember, config: WelcomeConfig, observedAt = Date.now()) {
  const joined = member.joinedTimestamp;
  const occurredAt = new Date(kind === "join" && joined != null ? joined : observedAt).toISOString();
  const sourceEventId = kind === "join" ? `member-joined:${member.id}:${joined ?? observedAt}` : `member-left:${member.id}:${joined ?? randomUUID()}`;
  const username = member.user.username || member.id;
  const displayName = member.displayName || username;
  const roleIds = roleSnapshot(member);
  const event: SystemLogEvent = {
    sourceEventId, type: kind === "join" ? "MEMBER_JOINED" : "MEMBER_LEFT", serverId: member.guild.id, occurredAt,
    target: { discordId: member.id, username, displayName }, metadata: { serverName: member.guild.name, ...(roleIds ? { discordRoleIds: roleIds } : { roleSnapshotUnavailable: true }) },
    summary: `${displayName} ${kind === "join" ? "вошёл на сервер Discord" : "покинул сервер Discord"}.`,
  };
  const notice: MemberNotice | undefined = !member.user.bot && config.channelId ? {
    kind, eventId: sourceEventId, occurredAt, channelId: config.channelId, applicationChannelId: config.applicationChannelId,
    member: { id: member.id, displayName, user: { username } }, memberCount: member.guild.memberCount,
  } : undefined;
  return { event, notice };
}

export function voiceChannelEvent(before: VoiceState, after: VoiceState): SystemLogEvent | null {
  if (before.channelId === after.channelId) return null;
  const member = after.member ?? before.member;
  const name = member?.displayName ?? after.id;
  const move = before.channelId && after.channelId;
  const action = move ? "VOICE_MOVED" : after.channelId ? "VOICE_JOINED" : "VOICE_LEFT";
  const detail = move ? "сменил голосовой канал" : after.channelId ? "вошёл в голосовой канал" : "вышел из голосового канала";
  return {
    type: "SYSTEM_EVENT", sourceEventId: `voice:${randomUUID()}`, serverId: after.guild.id, occurredAt: new Date().toISOString(),
    discordChannelId: after.channelId ?? before.channelId ?? undefined,
    target: { discordId: after.id, username: member?.user.username ?? after.id, displayName: name },
    metadata: { event: action, ...(before.channelId ? { fromChannelId: before.channelId } : {}), ...(after.channelId ? { toChannelId: after.channelId } : {}) },
    summary: `${name} ${detail}.`,
  };
}
