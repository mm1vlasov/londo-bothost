import { createHash } from "node:crypto";
import { ChannelType, EmbedBuilder, PermissionFlagsBits, type Guild, type TextChannel, type VoiceChannel } from "discord.js";
import type { ActiveFamily, ApplicationConfig } from "../types/family.js";
import { discordErrorCode, findBotMessage } from "./messageHistory.js";

export type Application = { id: string; family: ActiveFamily; discordUserId: string; discordUsername: string; discordDisplayName: string; discordTextChannelId: string | null; discordVoiceChannelId: string | null; gameNicknameStatic?: string | null; gameNickname?: string | null; staticId?: string | null; rejectionReason?: string; answers?: { gameNicknameStatic?: string; gameNickname?: string; staticId?: string; oocAge: string; joinReason: string; discoverySource: string; charactersScreenshotUrl: string } | null; submittedAt?: string; reviewer?: { discordId: string; displayName: string } };

export function applicationCallOverwrites(guildId: string, botId: string, applicantId: string, staffRoleIds: readonly string[]) {
  const sharedPermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];
  return [
    { id: guildId, deny: [PermissionFlagsBits.ViewChannel] },
    { id: botId, allow: [...sharedPermissions, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory] },
    { id: applicantId, allow: sharedPermissions },
    ...staffRoleIds.map((id) => ({ id, allow: sharedPermissions })),
  ];
}

export class InterviewPreflightError extends Error {}

function privateForReview(channel: TextChannel | VoiceChannel, guildId: string, readers: Set<string>) {
  const overwrites = channel.permissionOverwrites.cache;
  return overwrites.get(guildId)?.deny.has(PermissionFlagsBits.ViewChannel)
    && [...readers].every(id => overwrites.get(id)?.allow.has(PermissionFlagsBits.ViewChannel))
    && !overwrites.some(rule => rule.allow.has(PermissionFlagsBits.ViewChannel) && !readers.has(rule.id));
}

function invitation(app: Application, voiceId: string, nonce: string) {
  const answers = app.answers;
  const reviewer = app.reviewer ? `<@${app.reviewer.discordId}>` : "рекрутер";
  const raw = answers?.charactersScreenshotUrl;
  const url = raw && URL.canParse(raw) ? new URL(raw) : null;
  const screenshot = url?.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password
    ? url.href : null;
  const description = [
    `**Кандидат:** <@${app.discordUserId}> (${app.discordUsername})`,
    `**Подана:** ${app.submittedAt ? `<t:${Math.floor(Date.parse(app.submittedAt) / 1000)}:f>` : "Не указана"}`,
    `**Игровой никнейм | Статик**\n${answers?.gameNicknameStatic ?? app.gameNicknameStatic ?? "Не указан"}`,
    `**Возраст (OOC)**\n${answers?.oocAge ?? "Не указан"}`,
    `**Как узнали о семье**\n${answers?.discoverySource ?? "Не указано"}`,
    `**Цель вступления в семью**\n${answers?.joinReason ?? "Не указана"}`,
    `**Скрин персонажей**\n${screenshot ? `[Открыть скриншот](${screenshot})` : "Не приложен"}`,
    `**Статус**\nНа обзвоне · ${reviewer}`,
  ].join("\n\n");
  const embed = new EmbedBuilder().setColor(0x2dd4bf).setTitle("Заявка в семью Londo · Сервер Memphis")
    .setDescription(description.slice(0, 4096)).setFooter({ text: `Заявка ${app.id}` });

  return {
    content: `<@${app.discordUserId}>, привет! Заявку рассматривает ${reviewer}. Здесь можно переписываться, а для разговора открыт <#${voiceId}>.`,
    embeds: [embed], nonce, enforceNonce: true,
    allowedMentions: { parse: [] as [], users: [app.discordUserId, ...(app.reviewer ? [app.reviewer.discordId] : [])] },
  };
}

export async function prepareInterview(guild: Guild, config: ApplicationConfig, app: Application) {
  const staff = config.staffRoleIds[app.family];
  const bot = guild.members.me;
  if (!config.callCategoryId || !staff.length || !bot?.permissions.has(PermissionFlagsBits.ManageChannels)) throw new InterviewPreflightError("CALL_CONFIGURATION_UNAVAILABLE");
  const [member, category, roles, channels] = await Promise.all([
    guild.members.fetch(app.discordUserId), guild.channels.fetch(config.callCategoryId),
    Promise.all(staff.map(id => guild.roles.fetch(id))), guild.channels.fetch(),
  ]).catch(() => { throw new InterviewPreflightError("CALL_CONFIGURATION_UNAVAILABLE"); });
  if (category?.type !== ChannelType.GuildCategory || roles.some(role => !role)) throw new InterviewPreflightError("CALL_CONFIGURATION_UNAVAILABLE");

  const readers = new Set([bot.id, member.id, ...staff]);
  const permissionOverwrites = applicationCallOverwrites(guild.roles.everyone.id, bot.id, member.id, staff);
  const tag = createHash("sha256").update("interview:" + app.id).digest("hex").slice(0, 24);
  const name = app.discordUsername.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 35) || "member";
  const voiceName = `Заявка ${app.discordUsername}`;
  const textName = `заявка-${app.discordUsername.toLowerCase()}`;
  const topic = `londo-application:${app.id}`;
  const texts = [...channels.values()].filter((c): c is TextChannel => c?.type === ChannelType.GuildText && c.topic === topic);
  // Older releases used the last five ID characters in the voice name. Only recover those alongside the exact text marker.
  const legacyName = `call-${name}-${app.id.slice(-5)}`;
  const voices = [...channels.values()].filter((c): c is VoiceChannel => c?.type === ChannelType.GuildVoice &&
    ((c.name.startsWith("call-") && c.name.endsWith("-" + tag)) ||
     (texts.length === 1 && c.parentId === category.id && (c.name === legacyName || ((c.name === voiceName || c.name === `Обзвон · ${name}`) && c.createdTimestamp >= texts[0].createdTimestamp)) && c.permissionOverwrites.cache.has(member.id))));
  if (texts.length > 1 || voices.length > 1 ||
      [...texts, ...voices].some(c => c.parentId !== category.id || !privateForReview(c, guild.roles.everyone.id, readers))) {
    throw new Error("CALL_CHANNEL_MISMATCH");
  }
  const text = texts[0] ?? await guild.channels.create({
    name: textName, type: ChannelType.GuildText, parent: category.id, topic, permissionOverwrites,
  });
  const voice = voices[0] ?? await guild.channels.create({
    name: voiceName, type: ChannelType.GuildVoice, parent: category.id, permissionOverwrites,
  });
  const marker = `Заявка ${app.id}`;
  const sent = texts.length && await findBotMessage(text, bot.id, text.createdTimestamp, message =>
    message.embeds.some(embed => embed.footer?.text === marker) || message.content.endsWith("\n" + marker));
  if (!sent) {
    const payload = invitation(app, voice.id, tag);
    try {
      await text.send(payload);
    } catch (error) {
      // Only retry a definitive rejection. A timeout may already have delivered the invitation.
      if (!discordErrorCode(error, 50035) && !discordErrorCode(error, 50013)) throw error;
      const { embeds, ...plain } = payload;
      const content = [payload.content, embeds[0].data.description].join("\n\n").slice(0, 1999 - marker.length);
      await text.send({ ...plain, content: content + "\n" + marker });
    }
  }
  if (texts.length && text.name !== textName) await text.setName(textName);
  if (voices.length && voice.name !== voiceName) await voice.setName(voiceName);
  return { textChannelId: text.id, voiceChannelId: voice.id };
}
