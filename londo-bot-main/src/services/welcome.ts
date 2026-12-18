import { AttachmentBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction, type Guild, type GuildMember, type PartialGuildMember } from "discord.js";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { WelcomeConfig } from "../types/family.js";
import { logInfo, logWarning } from "../utils/logger.js";
import { findBotMessage, panelNonce } from "./messageHistory.js";

const WELCOME_IMAGE_PATH = fileURLToPath(new URL("../../assets/londo-guide-logo.png", import.meta.url));
const WELCOME_IMAGE_NAME = "londo-guide-logo.png";

type SendableChannel = { isSendable(): boolean; isTextBased(): boolean; send(payload: unknown): Promise<unknown> };
type NoticeMember = GuildMember | PartialGuildMember;
type NoticeIdentity = { id: string; displayName: string; user: { username: string } };
export type MemberNotice = {
  kind: "join" | "leave"; eventId: string; member: NoticeIdentity; memberCount: number;
  channelId: string; applicationChannelId: string | null; occurredAt: string;
};

function safeReason(error: unknown): string { return error instanceof Error ? error.name : "unknown error"; }

export function createWelcomeMessage(member: NoticeIdentity, memberCount: number, applicationChannelId: string | null, includeImage = existsSync(WELCOME_IMAGE_PATH), at = Date.now()) {
  const applicationText = applicationChannelId ? `Подавай заявку <#${applicationChannelId}>` : "Подавай заявку в разделе заявок";
  const timestamp = Math.floor(at / 1_000);
  const embed = new EmbedBuilder()
    .setDescription(`<@${member.id}>\n\n**${member.displayName || member.user.username}**\n† присоединился к серверу\n\n${applicationText}\n\n────────────\nВсего участников — ${memberCount} | <t:${timestamp}:f>`);
  if (includeImage) embed.setImage(`attachment://${WELCOME_IMAGE_NAME}`);
  return { embeds: [embed], files: includeImage ? [new AttachmentBuilder(WELCOME_IMAGE_PATH, { name: WELCOME_IMAGE_NAME })] : [] };
}

export function createLeaveMessage(member: NoticeIdentity, memberCount: number, includeImage = existsSync(WELCOME_IMAGE_PATH), at = Date.now()) {
  const timestamp = Math.floor(at / 1_000);
  const embed = new EmbedBuilder()
    .setColor(0x5c1823)
    .setDescription(`<@${member.id}>\n\n**${member.displayName || member.user.username}**\nпокинул сервер LONDO\n\n────────────\nВсего участников — ${memberCount} • <t:${timestamp}:t>`);
  if (includeImage) embed.setImage(`attachment://${WELCOME_IMAGE_NAME}`);
  return { embeds: [embed], files: includeImage ? [new AttachmentBuilder(WELCOME_IMAGE_PATH, { name: WELCOME_IMAGE_NAME })] : [] };
}

async function sendMemberNotice(
  member: NoticeMember,
  config: WelcomeConfig,
  type: "join" | "leave",
  options: { assetExists?: boolean; channel?: SendableChannel | null } = {},
): Promise<boolean> {
  if (member.user.bot) return false;
  if (!config.channelId) { logWarning("[WELCOME] Channel unavailable."); return false; }
  try {
    const fetched = options.channel === undefined ? await member.guild.channels.fetch(config.channelId) : options.channel;
    if (!fetched?.isTextBased() || !fetched.isSendable()) { logWarning("[WELCOME] Channel unavailable."); return false; }
    const payload = type === "join"
      ? createWelcomeMessage(member, member.guild.memberCount, config.applicationChannelId, options.assetExists)
      : createLeaveMessage(member, member.guild.memberCount, options.assetExists);
    await (fetched as SendableChannel).send(payload);
    logInfo(`[WELCOME] ${type === "join" ? "Join" : "Leave"} notice sent for ${member.id}.`);
    return true;
  } catch (error) {
    logWarning(`[WELCOME] Failed for ${member.id}: ${safeReason(error)}.`);
    return false;
  }
}

/** Sends exactly one welcome embed for a human member; all failures stay non-fatal. */
export function sendWelcome(member: GuildMember, config: WelcomeConfig, options: { assetExists?: boolean; channel?: SendableChannel | null } = {}): Promise<boolean> {
  return sendMemberNotice(member, config, "join", options);
}

/** Sends a leave notice for a human member; all failures stay non-fatal. */
export function sendLeave(member: NoticeMember, config: WelcomeConfig, options: { assetExists?: boolean; channel?: SendableChannel | null } = {}): Promise<boolean> {
  return sendMemberNotice(member, config, "leave", options);
}

export async function checkWelcomeChannel(guild: Guild, config: WelcomeConfig): Promise<void> {
  if (!config.channelId) { logWarning("[WELCOME] Channel: not configured."); return; }
  try {
    const channel = await guild.channels.fetch(config.channelId);
    if (!channel?.isTextBased() || !channel.isSendable()) throw new Error("ChannelUnavailable");
    logInfo("[WELCOME] Channel: found.");
  } catch { logWarning("[WELCOME] Channel unavailable."); }
}

export async function testWelcome(interaction: ChatInputCommandInteraction, config: WelcomeConfig): Promise<void> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) { await interaction.reply({ content: "Команда доступна только администраторам сервера.", ephemeral: true }); return; }
  if (!interaction.guild) { await interaction.reply({ content: "Команда доступна только на сервере.", flags: MessageFlags.Ephemeral }); return; }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = interaction.member && "guild" in interaction.member ? interaction.member : await interaction.guild.members.fetch(interaction.user.id);
  const sent = await sendWelcome(member, config);
  await interaction.editReply(sent ? "Welcome-сообщение отправлено." : "Не удалось отправить welcome-сообщение. Проверьте канал.");
}

export async function deliverMemberNotice(guild: Guild, notice: MemberNotice, previousAttempt: number | null, beforeSend: () => void): Promise<void> {
  const channel = await guild.channels.fetch(notice.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) throw new Error("Welcome channel unavailable.");
  const at = Date.parse(notice.occurredAt);
  const payload = notice.kind === "join"
    ? createWelcomeMessage(notice.member, notice.memberCount, notice.applicationChannelId, undefined, at)
    : createLeaveMessage(notice.member, notice.memberCount, undefined, at);
  const embed = payload.embeds[0].setTimestamp(at);
  if (previousAttempt !== null) {
    // The first POST may have succeeded before its receipt reached the bot, even across restarts.
    if (!channel.permissionsFor(guild.client.user.id)?.has(PermissionFlagsBits.ReadMessageHistory)) throw new Error("Welcome history unavailable.");
    const found = await findBotMessage(channel, guild.client.user.id, previousAttempt - 10_000, message =>
      message.embeds.some(e => e.timestamp !== null && Date.parse(e.timestamp) === at && e.description === embed.data.description));
    if (found) return;
  }
  beforeSend();
  await channel.send({ ...payload, nonce: panelNonce(notice.eventId, notice.channelId), enforceNonce: true, allowedMentions: { parse: [] } });
}
