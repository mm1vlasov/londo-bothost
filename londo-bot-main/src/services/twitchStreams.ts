import { createHash } from "node:crypto";
import { discordErrorCode, findBotMessage } from "./messageHistory.js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type TextBasedChannel,
  type User,
} from "discord.js";
import type { SiteLogConfig } from "../config/siteLogs.js";
import type { TwitchAnnouncementConfig, TwitchConfig } from "../types/family.js";
import { logInfo, logWarning } from "../utils/logger.js";

const TWITCH_API = "https://api.twitch.tv/helix";
const TWITCH_TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const POLL_INTERVAL_MS = 60_000;
const TWITCH_LOGIN = /^[a-z0-9][a-z0-9_]{2,24}$/;
type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type TwitchUser = { id: string; login: string; profile_image_url?: string };
export type TwitchStream = { game_name?: string; id: string; started_at?: string; thumbnail_url?: string; title?: string; user_id: string; user_login: string; viewer_count?: number };
type StreamState = { announcedStreamId: string | null; currentStreamId: string | null; isLive: boolean; lastSeenOfflineAt: string | null; lastSeenOnlineAt: string | null; startedAt: string | null; twitchUserId: string | null };
export type TwitchProfile = { discordUserId: string; state: StreamState | null; twitchLogin: string; twitchUserId: string | null };

export function normalizeTwitchLogin(value: string): string | null {
  let candidate = value.trim().toLowerCase();
  if (!candidate) return null;
  if (candidate.startsWith("@")) candidate = candidate.slice(1);
  if (candidate.includes("/")) {
    try {
      const url = new URL(/^https?:\/\//.test(candidate) ? candidate : `https://${candidate}`);
      if (url.hostname !== "twitch.tv" && url.hostname !== "www.twitch.tv") return null;
      candidate = url.pathname.split("/").filter(Boolean)[0] ?? "";
    } catch { return null; }
  }
  return TWITCH_LOGIN.test(candidate) ? candidate : null;
}

export class TwitchApi {
  #token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: TwitchConfig, private readonly fetchImplementation: FetchImplementation = globalThis.fetch) {}

  async userByLogin(login: string): Promise<TwitchUser | null> {
    return (await this.usersByLogins([login])).get(login) ?? null;
  }

  async usersByLogins(logins: string[]): Promise<Map<string, TwitchUser>> {
    const data = await this.lookup<TwitchUser>("/users", logins, "login");
    return new Map(data.map((user) => [user.login.toLowerCase(), user]));
  }

  async streamsByLogins(logins: string[]): Promise<Map<string, TwitchStream>> {
    const data = await this.lookup<TwitchStream>("/streams", logins, "user_login");
    return new Map(data.map((stream) => [stream.user_login.toLowerCase(), stream]));
  }

  private async lookup<T>(path: string, logins: string[], parameter: "login" | "user_login"): Promise<T[]> {
    const unique = [...new Set(logins)];
    const results: T[] = [];
    for (let start = 0; start < unique.length; start += 100) {
      results.push(...await this.request<T[]>(path, unique.slice(start, start + 100), parameter));
    }
    return results;
  }

  private async request<T>(path: string, values: string[], parameter: "login" | "user_login", retried = false): Promise<T> {
    const token = await this.token();
    const query = new URLSearchParams();
    if (path === "/streams") query.set("first", "100");
    values.forEach(value => query.append(parameter, value));
    const response = await this.fetchImplementation(`${TWITCH_API}${path}?${query}`, { signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${token}`, "Client-ID": this.config.clientId } });
    if (response.status === 401 && !retried) { this.#token = null; return this.request<T>(path, values, parameter, true); }
    if (!response.ok) throw new Error(`TwitchApiHttp${response.status}`);
    const body = await response.json() as { data?: T };
    return body.data ?? ([] as T);
  }

  private async token(): Promise<string> {
    if (this.#token && this.#token.expiresAt > Date.now() + 30_000) return this.#token.value;
    const body = new URLSearchParams({ client_id: this.config.clientId, client_secret: this.config.clientSecret, grant_type: "client_credentials" });
    const response = await this.fetchImplementation(TWITCH_TOKEN_URL, { signal: AbortSignal.timeout(10_000), body, headers: { "content-type": "application/x-www-form-urlencoded" }, method: "POST" });
    if (!response.ok) throw new Error(`TwitchTokenHttp${response.status}`);
    const result = await response.json() as { access_token?: string; expires_in?: number };
    const expiresIn = result.expires_in;
    if (!result.access_token || typeof expiresIn !== "number" || !Number.isFinite(expiresIn)) throw new Error("TwitchTokenInvalid");
    this.#token = { value: result.access_token, expiresAt: Date.now() + expiresIn * 1_000 };
    return result.access_token;
  }
}

export class TwitchSiteStore {
  constructor(private readonly config: SiteLogConfig, private readonly fetchImplementation: FetchImplementation = globalThis.fetch) {}

  async profiles(): Promise<TwitchProfile[]> {
    const response = await this.request("/api/internal/twitch/profiles");
    if (!response.ok) throw new Error(`TwitchStoreHttp${response.status}`);
    const body = await response.json() as { profiles?: TwitchProfile[] };
    return body.profiles ?? [];
  }

  async saveProfile(member: GuildMember, twitch: TwitchUser): Promise<boolean> {
    const response = await this.request("/api/internal/twitch/profiles", {
      body: JSON.stringify({ avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 256 }), discordDisplayName: member.displayName, discordUserId: member.id, discordUsername: member.user.username, twitchLogin: twitch.login, twitchUserId: twitch.id }),
      headers: { "content-type": "application/json" }, method: "POST",
    });
    return response.ok;
  }

  async removeProfile(discordUserId: string): Promise<boolean> {
    const response = await this.request(`/api/internal/twitch/profiles/${discordUserId}`, { method: "DELETE" });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`TwitchStoreHttp${response.status}`);
    return true;
  }

  async saveState(discordUserId: string, state: StreamState): Promise<void> {
    const response = await this.request("/api/internal/twitch/state", { body: JSON.stringify({ discordUserId, ...state, lastCheckedAt: new Date().toISOString() }), headers: { "content-type": "application/json" }, method: "POST" });
    if (!response.ok) throw new Error(`TwitchStateHttp${response.status}`);
  }

  private request(path: string, init: RequestInit = {}): Promise<Response> {
    return this.fetchImplementation(new URL(path, this.config.siteUrl), { signal: AbortSignal.timeout(10_000), ...init, cache: "no-store", headers: { ...init.headers, "x-londo-bot-secret": this.config.apiSecret } });
  }
}

function streamEmbed(stream: TwitchStream, user: TwitchUser | undefined, login: string): EmbedBuilder {
  const embed = new EmbedBuilder().setColor(0x9146ff).setTitle("🔴 Стрим начался! ヽ(´▽`)/").setURL(`https://www.twitch.tv/${login}`).addFields(
    { name: "Тайтл", value: stream.title?.trim() || "Не указано", inline: false },
    { name: "Игра", value: stream.game_name?.trim() || "Не указана", inline: true },
    { name: "Зрители", value: String(Math.max(0, Math.trunc(stream.viewer_count ?? 0))), inline: true },
  ).setFooter({ text: `Twitch • ${login}` });
  if (user?.profile_image_url) embed.setThumbnail(user.profile_image_url);
  if (stream.thumbnail_url) embed.setImage(stream.thumbnail_url.replace("{width}", "1280").replace("{height}", "720"));
  return embed;
}

export function createStreamAnnouncement(profile: TwitchProfile, stream: TwitchStream, user: TwitchUser | undefined, famMentionRoleId: string) {
  return {
    allowedMentions: { parse: [] as [], roles: [famMentionRoleId], users: [profile.discordUserId] },
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Смотреть стрим").setURL(`https://www.twitch.tv/${profile.twitchLogin}`))],
    content: `<@&${famMentionRoleId}> <@${profile.discordUserId}> начал(а) стрим!`,
    embeds: [streamEmbed(stream, user, profile.twitchLogin)],
  };
}

export class TwitchStreamWatcher {
  #timer: NodeJS.Timeout | null = null;
  #polling = false;
  readonly api: TwitchApi;
  readonly store: TwitchSiteStore;

  constructor(private readonly guild: Guild, private readonly config: TwitchConfig, siteConfig: SiteLogConfig, dependencies: { api?: TwitchApi; store?: TwitchSiteStore } = {}) {
    this.api = dependencies.api ?? new TwitchApi(config);
    this.store = dependencies.store ?? new TwitchSiteStore(siteConfig);
  }

  start(): void {
    logInfo("[TWITCH] Watcher initialized.");
    void this.poll();
    this.#timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
    this.#timer.unref();
  }

  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = null; }

  async poll(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      const profiles = await this.store.profiles();
      logInfo(`[TWITCH] Tracking ${profiles.length} profiles.`);
      if (!profiles.length) return;
      const logins = profiles.map((profile) => profile.twitchLogin);
      const [streams, users] = await Promise.all([this.api.streamsByLogins(logins), this.api.usersByLogins(logins)]);
      for (const profile of profiles) {
        try { await this.updateProfile(profile, streams.get(profile.twitchLogin), users.get(profile.twitchLogin)); }
        catch { logWarning(`[TWITCH] Will retry ${profile.twitchLogin} on the next poll.`); }
      }
    } catch (error) {
      logWarning(`[TWITCH] Poll failed: ${error instanceof Error ? error.name : "unknown error"}.`);
    } finally { this.#polling = false; }
  }

  async updateProfile(profile: TwitchProfile, stream: TwitchStream | undefined, user: TwitchUser | undefined): Promise<void> {
    const previous = profile.state;
    const now = new Date().toISOString();
    if (!stream) {
      if (previous?.isLive) logInfo(`[TWITCH] Stream offline: ${profile.discordUserId}.`);
      await this.store.saveState(profile.discordUserId, { announcedStreamId: previous?.announcedStreamId ?? null, currentStreamId: null, isLive: false, lastSeenOfflineAt: now, lastSeenOnlineAt: previous?.lastSeenOnlineAt ?? null, startedAt: previous?.startedAt ?? null, twitchUserId: user?.id ?? profile.twitchUserId });
      return;
    }
    logInfo(`[TWITCH] Stream online: ${profile.discordUserId} / ${stream.id}.`);
    const currentState: StreamState = { announcedStreamId: previous?.announcedStreamId ?? null, currentStreamId: stream.id, isLive: true, lastSeenOfflineAt: previous?.lastSeenOfflineAt ?? null, lastSeenOnlineAt: now, startedAt: stream.started_at ?? now, twitchUserId: user?.id ?? profile.twitchUserId };
    if (currentState.announcedStreamId !== stream.id && await this.announce(profile, stream, user)) {
      currentState.announcedStreamId = stream.id;
      logInfo(`[TWITCH] Announcement sent: ${stream.id}.`);
    }
    await this.store.saveState(profile.discordUserId, currentState);
  }

  private async announce(profile: TwitchProfile, stream: TwitchStream, user: TwitchUser | undefined): Promise<boolean> {
    const channel = await this.guild.channels.fetch(this.config.streamChannelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.isSendable() || !("send" in channel)) { logWarning("[TWITCH] Stream channel unavailable."); return false; }
    const key = createHash("sha256").update(`twitch:${profile.discordUserId}:${stream.id}`).digest("hex").slice(0, 24);
    const footer = `Twitch • ${profile.twitchLogin} • ${stream.id}`;
    const since = Date.parse(stream.started_at ?? profile.state?.startedAt ?? "") || 0;
    if (await findBotMessage(channel, this.guild.client.user.id, since - 60_000,
      message => message.content.includes(`<@${profile.discordUserId}>`) && message.embeds.some(embed => embed.footer?.text === footer))) return true;
    const payload = createStreamAnnouncement(profile, stream, user, this.config.famMentionRoleId);
    payload.embeds[0].setFooter({ text: footer });
    await channel.send({ ...payload, nonce: key, enforceNonce: true });
    return true;
  }
}

export async function sendTestStream(
  guild: Guild,
  user: User,
  config: TwitchAnnouncementConfig | null,
  profiles: () => Promise<TwitchProfile[]> = async () => [],
): Promise<"SENT" | "CHANNEL_MISSING" | "CHANNEL_UNAVAILABLE"> {
  if (!config) return "CHANNEL_MISSING";
  let twitchLogin = "test_streamer";
  try { twitchLogin = (await profiles()).find((profile) => profile.discordUserId === user.id)?.twitchLogin ?? twitchLogin; } catch { /* Profile lookup must not make the visual test fail. */ }
  const channel = await guild.channels.fetch(config.streamChannelId).catch(() => null);
  if (!channel?.isTextBased() || !channel.isSendable() || !("send" in channel)) return "CHANNEL_UNAVAILABLE";
  const profile: TwitchProfile = { discordUserId: user.id, state: null, twitchLogin, twitchUserId: null };
  const testStream: TwitchStream = { game_name: "Grand Theft Auto V", id: "test-stream", title: "Тестовый стрим LONDO", user_id: "test", user_login: twitchLogin, viewer_count: 25 };
  await (channel as TextBasedChannel & { send(payload: ReturnType<typeof createStreamAnnouncement>): Promise<unknown> }).send(createStreamAnnouncement(profile, testStream, undefined, config.famMentionRoleId));
  return "SENT";
}

export async function handleTwitchCommand(
  interaction: ChatInputCommandInteraction,
  options: { announcementConfig: TwitchAnnouncementConfig | null; watcher: TwitchStreamWatcher | null },
): Promise<boolean> {
  if (!["twitch-add", "twitch-remove", "twitch-list", "test-stream"].includes(interaction.commandName)) return false;
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: "Команда доступна только администраторам сервера.", flags: MessageFlags.Ephemeral });
    return true;
  }

  const watcher = options.watcher;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (interaction.commandName === "test-stream") {
    const result = await sendTestStream(interaction.guild!, interaction.user, options.announcementConfig, watcher ? () => watcher.store.profiles() : undefined);
    if (result === "CHANNEL_MISSING") await interaction.editReply("TWITCH_STREAM_CHANNEL_ID не настроен.");
    else if (result === "CHANNEL_UNAVAILABLE") await interaction.editReply("Канал стримов недоступен для бота.");
    else await interaction.editReply(`Тестовый анонс отправлен в <#${options.announcementConfig!.streamChannelId}>.`);
    return true;
  }
  if (!watcher) { await interaction.editReply("Twitch-интеграция не настроена."); return true; }
  if (interaction.commandName === "twitch-list") {
    const profiles = await watcher.store.profiles();
    const list = profiles.map(profile => `<@${profile.discordUserId}> — ${profile.twitchLogin}`).join("\n");
    if (list.length <= 2000) {
      await interaction.editReply({ content: list || "Список Twitch-каналов пуст.", allowedMentions: { parse: [] } });
    } else {
      await interaction.editReply({ content: `Twitch-каналы участников (${profiles.length}). Полный список в файле.`,
        files: [{ attachment: Buffer.from(list), name: "twitch-channels.txt" }] });
    }
    return true;
  }
  const user = interaction.options.getUser("user", true);
  if (interaction.commandName === "twitch-remove") {
    await interaction.editReply(await watcher.store.removeProfile(user.id) ? "Twitch-канал удалён." : "Twitch-канал не найден.");
    return true;
  }
  const login = normalizeTwitchLogin(interaction.options.getString("login", true));
  if (!login) { await interaction.editReply("Укажите корректный Twitch login или URL."); return true; }
  const twitch = await watcher.api.userByLogin(login);
  if (!twitch) { await interaction.editReply("Twitch-канал не найден."); return true; }
  let member: GuildMember;
  try {
    member = await interaction.guild!.members.fetch(user.id);
  } catch (error) {
    if (!discordErrorCode(error, 10007)) throw error;
    await interaction.editReply("Discord-участник не найден на сервере.");
    return true;
  }
  await interaction.editReply(await watcher.store.saveProfile(member, twitch) ? `Twitch-канал ${twitch.login} добавлен.` : "Не удалось сохранить Twitch-канал.");
  return true;
}
