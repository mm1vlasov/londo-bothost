import { EmbedBuilder, MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction, type Guild } from "discord.js";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { SiteLogConfig } from "../config/siteLogs.js";
import type { LeaderboardConfig } from "../types/family.js";
import { logInfo, logWarning } from "../utils/logger.js";
import { findPanelMessage, panelNonce } from "./messageHistory.js";
import { isLeaderboardMessage, LEADERBOARD_FOOTER } from "./leaderboardMessage.js";

const SCHEDULE_MS = 300_000;
const MIN_EDIT_MS = 60_000;
const LIMIT = 10;
const MESSAGE_STATE_FILE = resolve("data/leaderboard-panel.json");

export type LeaderboardEntry = { balance: string; discordUserId: string; totalVoiceSeconds: string };
export type LeaderboardData = { coins: LeaderboardEntry[]; generatedAt: string; voice: LeaderboardEntry[] };
type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>;

function endpointFor(siteUrl: string): string { return new URL("/api/internal/leaderboard", siteUrl).toString(); }

export function formatCoins(value: string): string {
  const [whole, fraction = ""] = value.split(".");
  const shortened = fraction.slice(0, 2).replace(/0+$/, "");
  return shortened ? `${whole}.${shortened}` : whole;
}

export function formatVoice(seconds: string): string {
  const minutes = BigInt(seconds) / 60n;
  return minutes < 60n ? `${minutes}м` : `${minutes / 60n}ч ${minutes % 60n}м`;
}

function line(index: number, entry: LeaderboardEntry, type: "coins" | "voice"): string {
  const prefix = ["🥇", "🥈", "🥉"][index] ?? `${index + 1}.`;
  const value = type === "coins" ? `${formatCoins(entry.balance)} 🪙` : formatVoice(entry.totalVoiceSeconds);
  return `${prefix} <@${entry.discordUserId}> — ${value}`;
}

export function createLeaderboardEmbed(data: LeaderboardData, now = new Date()): EmbedBuilder {
  const coins = data.coins.slice(0, LIMIT);
  const voice = data.voice.slice(0, LIMIT);
  return new EmbedBuilder()
    .setColor(0xd4af37)
    .setTitle("🏆 Рейтинг участников LONDO")
    .setDescription("В каждой таблице — топ-10 участников: по общему балансу коинов и по времени в голосовых каналах. Рейтинг обновляется автоматически.")
    .addFields(
      { name: "🪙 Топ-10 по балансу коинов", value: coins.length ? coins.map((entry, index) => line(index, entry, "coins")).join("\n") : "Пока нет данных." },
      { name: "🎙️ Топ-10 по времени в голосовых каналах", value: voice.length ? voice.map((entry, index) => line(index, entry, "voice")).join("\n") : "Пока нет данных." },
    )
    .setFooter({ text: LEADERBOARD_FOOTER })
    .setTimestamp(now);
}

function validEntry(value: unknown): value is LeaderboardEntry {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<LeaderboardEntry>;
  return typeof row.discordUserId === "string" && /^\d{17,20}$/.test(row.discordUserId)
    && typeof row.balance === "string" && /^-?\d{1,20}(?:\.\d{1,4})?$/.test(row.balance)
    && typeof row.totalVoiceSeconds === "string" && /^\d{1,19}$/.test(row.totalVoiceSeconds);
}

export async function fetchLeaderboard(config: SiteLogConfig, fetchImplementation: FetchImplementation = globalThis.fetch): Promise<LeaderboardData | null> {
  try {
    const response = await fetchImplementation(endpointFor(config.siteUrl), { headers: { "x-londo-bot-secret": config.apiSecret }, method: "GET", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) { logWarning(`[LEADERBOARD] Refresh failed: HTTP ${response.status}.`); return null; }
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "coins" in data && "voice" in data && "generatedAt" in data
      && typeof data.generatedAt === "string" && Array.isArray(data.coins) && Array.isArray(data.voice)) {
      const coins = data.coins.slice(0, LIMIT), voice = data.voice.slice(0, LIMIT);
      if (coins.every(validEntry) && voice.every(validEntry)) return { coins, voice, generatedAt: data.generatedAt };
    }
    logWarning("[LEADERBOARD] Refresh failed: invalid response.");
    return null;
  } catch {
    logWarning("[LEADERBOARD] Refresh failed: network error.");
    return null;
  }
}

function isMessageState(value: unknown): value is Record<string, string> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((item) => typeof item === "string"));
}

async function readMessageState(filePath: string): Promise<Record<string, string>> {
  try {
    const state: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (isMessageState(state)) return state;
    logWarning("[LEADERBOARD] Invalid local state. Looking up the panel in Discord.");
    return {};
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return {};
    logWarning("[LEADERBOARD] Could not read local state. Looking up the panel in Discord.");
    return {};
  }
}

async function rememberMessageId(filePath: string, key: string, messageId: string): Promise<void> {
  const state = await readMessageState(filePath);
  if (state[key] === messageId) return;
  state[key] = messageId;
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = filePath + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(state));
    await rename(temporary, filePath);
  } finally { await rm(temporary, { force: true }); }
}

export class LeaderboardManager {
  private lastEditAt = 0;
  private messageId: string | null = null;
  private inFlight: Promise<boolean> | null = null;
  private scheduled: NodeJS.Timeout | null = null;

  constructor(
    private readonly guild: Guild,
    private readonly config: LeaderboardConfig,
    private readonly site: SiteLogConfig,
    private readonly fetchImplementation: FetchImplementation = globalThis.fetch,
    private readonly scheduleMs = SCHEDULE_MS,
    private readonly messageStateFile = MESSAGE_STATE_FILE,
  ) {}

  async refresh(force = false): Promise<boolean> {
    if (!this.config.channelId) return false;
    if (!force && Date.now() - this.lastEditAt < MIN_EDIT_MS) return false;
    if (!this.inFlight) {
      this.inFlight = this.update(this.config.channelId).finally(() => { this.inFlight = null; });
    }
    return this.inFlight;
  }

  private async update(channelId: string): Promise<boolean> {
    const data = await fetchLeaderboard(this.site, this.fetchImplementation);
    if (!data) return false;
    try {
      const channel = await this.guild.channels.fetch(channelId);
      if (!channel?.isTextBased() || !channel.isSendable()) { logWarning("[LEADERBOARD] Refresh failed: channel is unavailable or not sendable."); return false; }
      const stateKey = `${this.guild.id}:${channel.id}`;
      const savedMessageId = this.messageId ?? (await readMessageState(this.messageStateFile))[stateKey] ?? null;
      const existing = await findPanelMessage(channel, this.guild.client.user.id, [this.messageId, this.config.messageId, savedMessageId],
        isLeaderboardMessage);
      const embed = createLeaderboardEmbed(data);
      let messageId: string;
      if (existing) {
        await existing.edit({ embeds: [embed] });
        messageId = existing.id;
      } else {
        const created = await channel.send({ embeds: [embed], nonce: panelNonce("leaderboard", channel.id), enforceNonce: true, allowedMentions: { parse: [] } });
        messageId = created.id;
        logInfo(`[LEADERBOARD] Created message: ${messageId}`);
      }
      this.messageId = messageId;
      this.lastEditAt = Date.now();
      await rememberMessageId(this.messageStateFile, stateKey, messageId).catch(() => logWarning("[LEADERBOARD] Could not save the confirmed message ID on disk."));
      return true;
    } catch (error) {
      logWarning(`[LEADERBOARD] Refresh failed: ${error instanceof Error ? error.name : "unknown error"}.`);
      return false;
    }
  }

  start(): void {
    if (!this.config.channelId || this.scheduled) return;
    this.scheduled = setInterval(() => { void this.refresh(); }, this.scheduleMs);
    this.scheduled.unref();
  }

  stop(): void { if (this.scheduled) clearInterval(this.scheduled); this.scheduled = null; }
}

export async function setupLeaderboard(interaction: ChatInputCommandInteraction, manager: LeaderboardManager | null): Promise<void> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) { await interaction.reply({ content: "Команда доступна только администраторам сервера.", ephemeral: true }); return; }
  if (!manager) { await interaction.reply({ content: "Лидерборд недоступен. Проверьте LEADERBOARD_CHANNEL_ID и подключение бота к сайту.", ephemeral: true }); return; }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const updated = await manager.refresh(true);
  await interaction.editReply(updated ? "Лидерборд создан или обновлён." : "Не удалось обновить лидерборд. Проверьте доступ к сайту и каналу.");
}
