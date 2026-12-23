import { assertNotLeaderboard } from "./leaderboardMessage.js";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, DiscordjsErrorCodes, EmbedBuilder, PermissionFlagsBits, type Guild, type Interaction } from "discord.js";
import { applicationSiteUrl } from "./applicationPanel.js";
import { discordErrorCode, findBotMessage } from "./messageHistory.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import { logWarning } from "../utils/logger.js";

type CleanupJob = {key:string;id:string;user:string;text:string|null;voice:string|null;channel:string|null;message:string|null};
type Item = {
  eventId: string;
  createdAt?: string;
  family: "MEMPHIS";
  channelId: string;
  roleId: string | null;
  title: string;
  path: string;
  userId: string;
  kindLabel?: string;
  participantName?: string;
  fields?: { name: string; value: string; inline?: boolean }[];
  mode?: "CREATE" | "UPDATE";
  messageId?: string;
  claim?: { reviewerName: string; reviewerId: string };
  resolution?: { status: string; reviewerName: string; reviewerId?: string | null; reason?: string | null; resolvedAt?: string | null };
};

function failureReason(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    if (typeof code === "number" || typeof code === "string") return `Discord/API error code ${code}`;
  }
  if (!(error instanceof Error)) return "unknown error";
  if (error.message.startsWith("Notification API unavailable (HTTP ")) return error.message;
  if (["Channel unavailable", "Ping role unavailable", "Notification update is incomplete", "Invalid notification"].includes(error.message)) return error.message;
  return error.name;
}

export function notificationMessage(item: Item, siteUrl: string | null) {
  // Even without a published address the staff channel still receives the notification.
  const origin = siteUrl ?? "https://unpublished.invalid";
  const url = new URL(item.path, origin);
  const resolved = Boolean(item.resolution);
  const claimed = Boolean(item.claim);
  const claimUrl = item.kindLabel === "Заявка" ? `${url.href}${url.search ? "&" : "?"}claim=1` : url.href;
  if (item.family !== "MEMPHIS" || !/^\d{17,20}$/.test(item.channelId) || (item.roleId && !/^\d{17,20}$/.test(item.roleId)) || !/^\d{17,20}$/.test(item.userId) || url.origin !== new URL(origin).origin) throw Error("Invalid notification");
  const fields = (item.fields ?? []).slice(0, 18).map(field => ({ name: field.name.slice(0, 256), value: field.value.slice(0, 1024), inline: field.inline }));
  const rejected = item.resolution?.status === "REJECTED";
  const embed = new EmbedBuilder()
    .setColor(resolved ? (rejected ? 0xb85c65 : 0x75b98a) : 0xd4af37)
    .setTitle(resolved ? `${item.title} · Рассмотрено` : claimed ? `${item.title} · В работе` : item.title)
    .setDescription(resolved ? `Заявка рассмотрена. Решение: **${rejected ? "отклонена" : "одобрена"}**.` : claimed ? `Заявка закреплена за рекрутом и находится на рассмотрении.` : `${item.roleId ? `<@&${item.roleId}>\n\n` : ""}В поступившей заявке требуется рассмотрение рекрута.`)
    .addFields(
      { name: "Тип уведомления", value: item.kindLabel ?? "Заявка", inline: true },
      { name: "Сервер", value: item.family, inline: true },
      { name: "Участник", value: `<@${item.userId}>\n${item.participantName ?? "Участник"}` },
      ...fields,
      ...(claimed ? [{ name: "Рассматривает", value: `<@${item.claim?.reviewerId}>\n${item.claim?.reviewerName}`, inline: true }] : []),
      ...(resolved ? [
        { name: "Рассмотрел", value: `${item.resolution?.reviewerId ? `<@${item.resolution.reviewerId}>\n` : ""}${item.resolution?.reviewerName ?? "Рекрут не указан"}`, inline: true },
        { name: "Дата решения", value: item.resolution?.resolvedAt ? new Date(item.resolution.resolvedAt).toLocaleString("ru-RU") : "Не указана", inline: true },
        { name: rejected ? "Причина отклонения" : "Комментарий к решению", value: item.resolution?.reason ?? (rejected ? "Причина не указана." : "Одобрено без дополнительного комментария.") },
      ] : []),
    )
    .setFooter({ text: resolved ? "LONDO · Решение по заявке" : "LONDO · Уведомление для рекрутов" })
    .setTimestamp();
  if (siteUrl && item.kindLabel === "Заявка") embed.setURL(url.href);
  return {
    content: resolved ? `${item.resolution?.reviewerId ? `<@${item.resolution.reviewerId}> · ` : ""}${item.family}` : claimed ? `<@${item.claim?.reviewerId}> · ${item.family}` : `${item.roleId ? `<@&${item.roleId}> · ` : ""}${item.family}`,
    embeds: [embed],
    components: resolved || claimed || !siteUrl ? [] : [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Открыть заявку").setURL(claimUrl))],
    allowedMentions: { parse: [] as [], roles: resolved || claimed || !item.roleId ? [] : [item.roleId], users: resolved && item.resolution?.reviewerId ? [item.resolution.reviewerId] : claimed && item.claim?.reviewerId ? [item.claim.reviewerId] : [] },
    nonce: item.eventId.slice(0, 25),
    enforceNonce: true,
  };
}

export class ApplicationNotifications {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private cursor: string | null = null;
  private get publicUrl() {
    return applicationSiteUrl(process.env.PUBLIC_SITE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || this.config.siteUrl);
  }
  private cleanupCursor: string | null = null;
  constructor(private guild: Guild, private config: SiteLogConfig, private category:string|null=null) {}

  private async cleanup(job:CleanupJob) {
    if(job.key.startsWith("c_")) {
      const {cleanupDiscordApplicationChannels}=await import("./applicationServer.js");
      await cleanupDiscordApplicationChannels(this.guild,{callCategoryId:this.category},{
        id:job.id,discordUserId:job.user,discordTextChannelId:job.text,discordVoiceChannelId:job.voice
      });
    } else {
      if(!job.channel || !job.message) throw Error("Missing card receipt");
      try {
        const channel=await this.guild.channels.fetch(job.channel);
        if(channel?.type!==ChannelType.GuildText) throw Error("Notification channel unavailable");
        const message=await channel.messages.fetch({message:job.message,force:true});
        assertNotLeaderboard(message);
        const card=message.embeds.find(embed=>embed.fields.some(field=>field.name==="Участник" && field.value.startsWith("<@"+job.user+">")));
        if(message.author.id!==this.guild.client.user.id || !card ||
           (card.url && new URL(card.url).pathname!=="/applications/memphis/"+job.id)) throw Error("Notification ownership mismatch");
        await message.delete();
      } catch(error) {
        if (error instanceof Error && "code" in error && error.code === DiscordjsErrorCodes.GuildChannelUnowned) {
          await this.request({operation:"CLEANUP_FOREIGN_CARD", key:job.key});
          return;
        }
        if(!discordErrorCode(error,10003) && !discordErrorCode(error,10008)) throw error;
      }
    }
    await this.request({operation:"CLEANUP_ACK",key:job.key});
  }
  async request<T>(body: object): Promise<T> {
    const response = await fetch(new URL("/api/internal/notifications", this.config.siteUrl), { method: "POST", headers: { "content-type": "application/json", "x-londo-bot-secret": this.config.apiSecret }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`Notification API unavailable (HTTP ${response.status})`);
    return response.json() as Promise<T>;
  }
  async options() {
    await Promise.all([this.guild.channels.fetch(), this.guild.roles.fetch()]);
    const me = await this.guild.members.fetchMe();
    return {
      channels: this.guild.channels.cache.filter(channel => channel.type === ChannelType.GuildText && !!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory])).map(channel => ({ id: channel.id, name: channel.name })),
      roles: this.guild.roles.cache.filter(role => role.id !== this.guild.id && !role.managed && !role.tags?.botId && !role.tags?.integrationId && (role.mentionable || me.permissions.has(PermissionFlagsBits.MentionEveryone))).map(role => ({ id: role.id, name: role.name, position: role.position })),
    };
  }
  async handleInteraction(interaction: Interaction) {
    if (!interaction.isButton()) return false;
    const match = /^londo:notification:claim:([a-zA-Z0-9_-]{1,64})$/.exec(interaction.customId);
    if (!match) return false;
    await interaction.deferReply({ ephemeral: true });
    try {
      const result = await this.request<{ path: string; reviewer: string }>({ operation: "CLAIM", eventId: match[1], discordId: interaction.user.id });
      const origin = this.publicUrl;
      const url = origin ? new URL(result.path, origin) : null;
      if (interaction.message.editable) await interaction.message.edit({ content: `<@${interaction.user.id}> · заявка закреплена`, components: [], allowedMentions: { parse: [], roles: [], users: [interaction.user.id] } }).catch(() => logWarning("Claimed notification will be updated on the next poll."));
      await interaction.editReply({ content: `Заявка закреплена за вами, ${result.reviewer}.`, components: url && origin && url.origin === new URL(origin).origin ? [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Открыть заявку").setURL(url.href))] : [] });
    } catch {
      await interaction.editReply({ content: "Не удалось взять заявку. Возможно, её уже забрал другой рекрут." });
    }
    return true;
  }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const { items, nextCursor, cleanup=[], cleanupCursor=null } = await this.request<{
        items:Item[]; nextCursor:string|null; cleanup?:CleanupJob[]; cleanupCursor?:string|null
      }>({ operation:"QUEUE_PAGE", after:this.cursor, ...(this.cleanupCursor && {cleanupAfter:this.cleanupCursor}) });
      for(const job of cleanup) {
        try { await this.cleanup(job); }
        catch(error) { logWarning("Discord cleanup pending for "+job.id+" ("+failureReason(error)+")."); }
      }
      this.cleanupCursor=cleanupCursor;
      for (const item of items) {
        try {
          const channel = await this.guild.channels.fetch(item.channelId);
          const me = await this.guild.members.fetchMe();
          if (channel?.type !== ChannelType.GuildText || !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory])) throw Error("Channel unavailable");
          if (!item.resolution && !item.claim && item.roleId) { const role = await this.guild.roles.fetch(item.roleId); if (!role || role.managed || role.tags?.botId || role.tags?.integrationId || (!role.mentionable && !channel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone))) throw Error("Ping role unavailable"); }
          if (item.mode === "UPDATE") {
            if (!item.messageId || (!item.resolution && !item.claim)) throw Error("Notification update is incomplete");
            const message = await channel.messages.fetch(item.messageId);
            assertNotLeaderboard(message);
            await message.edit(notificationMessage(item, this.publicUrl));
            await this.request(item.claim ? { operation: "CLAIM_RECEIPT", eventId: item.eventId, family: item.family, channelId: channel.id, messageId: message.id, state: item.claim.reviewerId } : { operation: "RESOLUTION_RECEIPT", eventId: item.eventId, family: item.family, channelId: channel.id, messageId: message.id, state: item.resolution?.status });
            continue;
          }
          const nonce = item.eventId.slice(0, 25);
          const since = item.createdAt ? Date.parse(item.createdAt) - 60_000 : Date.now();
          const existing = await findBotMessage(channel, this.guild.client.user.id, since, message => {
            if (message.nonce === nonce) return true;
            // The family application link identifies its card even after Discord drops the send nonce.
            if (item.kindLabel !== "Заявка") return false;
            const isCardLink = (value: string | null) => {
              try { return !!value && new URL(value).pathname === item.path; } catch { return false; }
            };
            return message.embeds.some(embed => isCardLink(embed.url)) || message.components.some(row => "components" in row && row.components.some(button => {
              if (!("url" in button) || !button.url) return false;
              return isCardLink(button.url);
            }));
          });
          const messageId = existing ?? (await channel.send(notificationMessage(item, this.publicUrl))).id;
          await this.request({ operation: "RECEIPT", eventId: item.eventId, family: item.family, channelId: channel.id, messageId });
        } catch (error) { logWarning(`Notification delivery pending: ${item.family}, event ${item.eventId} (${failureReason(error)}).`); }
      }
      this.cursor = nextCursor;
    } catch (error) { logWarning(`Application notifications unavailable; will retry (${failureReason(error)}).`); } finally { this.running = false; }
  }
  start() { if (this.timer) return; this.timer = setInterval(() => void this.tick(), 15000); this.timer.unref(); void this.tick(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
