import { assertNotLeaderboard } from "./leaderboardMessage.js";
import { findBotMessage } from "./messageHistory.js";
import { createHash, randomInt } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, type Guild, type Interaction, type Message, type TextBasedChannel } from "discord.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import type { FamilyRoleIds } from "../types/family.js";
import { logWarning } from "../utils/logger.js";

const POLL_MS = 45_000;
const SNOWFLAKE = /^\d{17,20}$/;
export type GiveawayFamily = "MEMPHIS" | "ALL";
export type GiveawayPayload = { id: string; startedAt?: string | null; discordPending?: boolean; discordRevision?: number; family: GiveawayFamily; prize: string; description: string; imageUrl: string | null; discordChannelId: string; discordMessageId: string | null; requiredRoleId: string | null; mentionRoleId: string | null; winnerCount: number; endsAt: string; endedAt: string | null; createdAt: string; organizerDiscordId: string; participantCount: number; participants?: Array<{ discordUserId: string }>; status: "DRAFT" | "SCHEDULED" | "PUBLISHING" | "ACTIVE" | "ENDED" | "CANCELLED"; winners: Array<{ discordUserId: string; position: number; isRerolled: boolean }> };
type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>;

function discordTimestamp(iso: string, format: "R" | "F"): string { return `<t:${Math.floor(new Date(iso).getTime() / 1000)}:${format}>`; }
function mentionRole(giveaway: GiveawayPayload, roles: FamilyRoleIds): string | null {
  if (giveaway.mentionRoleId === "FAM") return roles.fam;
  return giveaway.mentionRoleId;
}
function currentWinners(giveaway: GiveawayPayload) { return giveaway.winners.filter((winner) => !winner.isRerolled).sort((a, b) => a.position - b.position); }

function accessLabel(giveaway: GiveawayPayload): string {
  if (giveaway.requiredRoleId) return `<@&${giveaway.requiredRoleId}>`;
  if (giveaway.family === "MEMPHIS") return "Memphis";
  return "Все участники FAM";
}
function safeConditions(value: string): string { return value.replace(/@(everyone|here)/gi, "@\u200b$1"); }
function plainDate(iso: string): string { return new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" }).format(new Date(iso)); }
export function buildGiveawayMessage(giveaway: GiveawayPayload, roles: FamilyRoleIds) {
  const winners = currentWinners(giveaway);
  const status = giveaway.status;
  const statusText = status === "ACTIVE" ? `🟢 Активен • до конца ${discordTimestamp(giveaway.endsAt, "R")}` : status === "ENDED" ? "🔴 Завершён" : status === "CANCELLED" ? "⚫ Отменён" : "📝 Черновик";
  const closingAt = status === "ENDED" && giveaway.endedAt ? giveaway.endedAt : giveaway.endsAt;
  const info = [`Статус: ${statusText}`, `Победителей: ${giveaway.winnerCount}`, `Участников: ${giveaway.participantCount}`, `Доступ: ${accessLabel(giveaway)}`, `Закрытие: ${discordTimestamp(closingAt, "F")}`, `Организатор: <@${giveaway.organizerDiscordId}>`].join("\n");
  const winnersBlock = status === "ENDED" ? `\n\n────────────\n**Победители**\n${winners.length ? winners.map((winner) => `• <@${winner.discordUserId}>`).join("\n") : "Победителей нет."}` : "";
  const embed = new EmbedBuilder()
    .setColor(status === "CANCELLED" ? 0x64748b : status === "ENDED" ? 0xe6b77a : 0x22c55e)
    .setTitle(`РОЗЫГРЫШ: ${giveaway.prize}`)
    .setDescription(`${info}\n\n────────────\n**Условия участия**\n${safeConditions(giveaway.description)}${winnersBlock}`)
    .setFooter({ text: `Создано ${plainDate(giveaway.createdAt)} • LONDO` });
  if (giveaway.imageUrl) embed.setImage(giveaway.imageUrl);
  const roleId = mentionRole(giveaway, roles);
  return {
    allowedMentions: { parse: [] as [], roles: status === "ACTIVE" && roleId ? [roleId] : [], users: status === "ENDED" ? winners.map((winner) => winner.discordUserId) : [] },
    components: status === "ACTIVE" ? [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`giveaway:join:${giveaway.id}`).setLabel("Участвовать").setStyle(ButtonStyle.Success))] : [],
    content: status === "ACTIVE" && roleId ? `<@&${roleId}>` : null,
    embeds: [embed],
  };
}

export class GiveawaySiteStore {
  constructor(private readonly config: SiteLogConfig, private readonly fetchImplementation: FetchImplementation = globalThis.fetch) {}
  async workPage(after: string | null): Promise<{ giveaways: GiveawayPayload[]; nextCursor: string | null }> {
    const query = after ? "?" + new URLSearchParams({ after }) : "";
    const response = await this.request("/api/internal/giveaways/queue" + query);
    if (!response.ok) throw new Error(`GiveawayQueueHttp${response.status}`);
    return response.json();
  }

  async enter(id: string, discordUserId: string, familyRoles: FamilyRoleIds, roleIds: string[]): Promise<{ code: string; requiredRoleId?: string }> {
    const response = await this.request(`/api/internal/giveaways/${id}/enter`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ discordUserId, familyRoles, roleIds }),
    });
    if (!response.ok && response.status !== 409) throw new Error(`GiveawayEnterHttp${response.status}`);
    return response.json();
  }
  async finish(id: string): Promise<{ finished: boolean; giveaway: GiveawayPayload }> { const response = await this.request(`/api/internal/giveaways/${id}/finish?view=card`, { method: "POST" }); if (!response.ok) throw new Error(`GiveawayFinishHttp${response.status}`); return await response.json() as { finished: boolean; giveaway: GiveawayPayload }; }
  async receipt(id: string, body: object): Promise<void> {
    const response = await this.request(`/api/internal/giveaways/${id}/message`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GiveawayReceiptHttp${response.status}`);
  }
  private request(path: string, init: RequestInit = {}): Promise<Response> { return this.fetchImplementation(new URL(path, this.config.siteUrl), { signal: AbortSignal.timeout(10_000), ...init, cache: "no-store", headers: { ...init.headers, "x-londo-bot-secret": this.config.apiSecret } }); }
}

export class GiveawayManager {
  #timer: NodeJS.Timeout | null = null;
  #polling = false;
  #cursor: string | null = null;
  private publishing = new Map<string, Promise<string | null>>();
  readonly store: GiveawaySiteStore;
  constructor(private readonly guild: Guild, private readonly roles: FamilyRoleIds, siteConfig: SiteLogConfig, dependencies: { store?: GiveawaySiteStore } = {}) { this.store = dependencies.store ?? new GiveawaySiteStore(siteConfig); }
  start(): void { void this.poll(); this.#timer = setInterval(() => void this.poll(), POLL_MS); this.#timer.unref(); }
  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = null; }
  private async channelFor(giveaway: GiveawayPayload) {
    const channel = await this.guild.channels.fetch(giveaway.discordChannelId);
    if (!channel?.isTextBased() || !channel.isSendable()) throw new Error("CHANNEL_UNAVAILABLE");
    return channel;
  }

  private async findPublication(channel: TextBasedChannel, giveaway: GiveawayPayload): Promise<string | null> {
    const since = Date.parse(giveaway.startedAt ?? giveaway.createdAt) - 60_000;
    return findBotMessage(channel, this.guild.client.user.id, since, message =>
      message.components.some(row => "components" in row && row.components.some(
        button => "customId" in button && button.customId === `giveaway:join:${giveaway.id}`)));
  }

  private async reconcilePublication(giveaway: GiveawayPayload): Promise<string | null> {
    if (!this.valid(giveaway)) throw new Error("INVALID_REQUEST");
    const channel = await this.channelFor(giveaway);
    const me = this.guild.members.me;
    if (!me || !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) throw new Error("MISSING_PERMISSIONS");
    const existing = await this.findPublication(channel, giveaway);
    if (existing || giveaway.status === "CANCELLED" || Date.parse(giveaway.endsAt) <= Date.now()) return existing;
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new Error("MISSING_PERMISSIONS");
    const nonce = createHash("sha256").update(`giveaway:${giveaway.id}`).digest("hex").slice(0, 24);
    const payload = buildGiveawayMessage({ ...giveaway, status: "ACTIVE" }, this.roles);
    const message = await channel.send({ ...payload, content: payload.content ?? undefined, nonce, enforceNonce: true });
    return message.id;
  }

  async publish(giveaway: GiveawayPayload): Promise<string | null> {
    const existing = this.publishing.get(giveaway.id);
    if (existing) return existing;
    const pending = this.reconcilePublication(giveaway).finally(() => this.publishing.delete(giveaway.id));
    this.publishing.set(giveaway.id, pending);
    return pending;
  }

  private async messageFor(giveaway: GiveawayPayload): Promise<Message | null> {
    if (!giveaway.discordMessageId) return null;
    try {
      const channel = await this.channelFor(giveaway);
      const message = await channel.messages.fetch(giveaway.discordMessageId);
      assertNotLeaderboard(message);
      if (message.author.id !== this.guild.client.user.id) throw new Error("Saved giveaway message belongs to a different Discord account.");
      return message;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && (error.code === 10008 || error.code === 10003)) return null;
      throw error;
    }
  }

  async refresh(giveaway: GiveawayPayload): Promise<void> {
    const message = await this.messageFor(giveaway);
    if (message) await message.edit(buildGiveawayMessage(giveaway, this.roles));
  }

  async deleteMessage(giveaway: GiveawayPayload): Promise<void> {
    const message = await this.messageFor(giveaway);
    if (message) await message.delete();
  }

  async handleInteraction(interaction: Interaction): Promise<boolean> {
    if (!interaction.isButton() || !interaction.customId.startsWith("giveaway:join:")) return false;
    const id = interaction.customId.slice("giveaway:join:".length);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || interaction.guildId !== this.guild.id || !interaction.member) {
      await interaction.editReply("Розыгрыш недоступен.");
      return true;
    }
    const memberRoles = interaction.member.roles;
    const roleIds = Array.isArray(memberRoles) ? memberRoles : [...memberRoles.cache.keys()];
    let content = "Не удалось подтвердить участие. Попробуйте ещё раз.";
    try {
      const result = await this.store.enter(id, interaction.user.id, this.roles, roleIds);
      if (result.code === "OK") content = "Вы участвуете в розыгрыше.";
      if (result.code === "ALREADY_JOINED") content = "Вы уже участвуете в этом розыгрыше.";
      if (result.code === "INACTIVE_GIVEAWAY") content = "Этот розыгрыш уже завершён или недоступен.";
      if (result.code === "WRONG_FAMILY") content = "Вы не соответствуете условиям этого розыгрыша.";
      if (result.code === "MISSING_ROLE" && result.requiredRoleId && SNOWFLAKE.test(result.requiredRoleId)) {
        content = `Для участия требуется роль <@&${result.requiredRoleId}>.`;
      }
    } catch { logWarning("[GIVEAWAY] Unable to confirm participation."); }
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
    return true;
  }
  private async process(giveaway: GiveawayPayload) {
    if (giveaway.status === "PUBLISHING" || (giveaway.status === "CANCELLED" && giveaway.startedAt && !giveaway.discordMessageId)) {
      const discordMessageId = await this.publish(giveaway);
      if (discordMessageId) { await this.store.receipt(giveaway.id, { discordMessageId }); return; }
      if (giveaway.status === "PUBLISHING") { await this.store.receipt(giveaway.id, { operation: "EXPIRED" }); return; }
    }
    if (giveaway.status === "ACTIVE" && Date.parse(giveaway.endsAt) <= Date.now()) {
      giveaway = (await this.store.finish(giveaway.id)).giveaway;
    }
    if (giveaway.discordPending) {
      await this.refresh(giveaway);
      await this.store.receipt(giveaway.id, { operation: "SYNCED", revision: giveaway.discordRevision });
    }
  }

  async poll(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      const page = await this.store.workPage(this.#cursor);
      for (const giveaway of page.giveaways) {
        try { await this.process(giveaway); }
        catch { logWarning(`[GIVEAWAY] Will retry synchronization for ${giveaway.id}.`); }
      }
      this.#cursor = page.nextCursor;
    } catch { logWarning("[GIVEAWAY] Unable to load giveaways."); }
    finally { this.#polling = false; }
  }

  private valid(value: GiveawayPayload): boolean { return /^[a-zA-Z0-9_-]{1,64}$/.test(value.id) && ["MEMPHIS", "ALL"].includes(value.family) && SNOWFLAKE.test(value.discordChannelId) && SNOWFLAKE.test(value.organizerDiscordId) && typeof value.prize === "string" && typeof value.description === "string" && Number.isInteger(value.winnerCount) && value.winnerCount >= 1 && value.winnerCount <= 20; }
}

// Kept exported for deterministic test coverage of the crypto selection requirement.
export function selectGiveawayWinners(ids: string[], count: number): string[] { const pool = [...new Set(ids)]; const winners: string[] = []; while (pool.length && winners.length < count) winners.push(pool.splice(randomInt(pool.length), 1)[0]); return winners; }
