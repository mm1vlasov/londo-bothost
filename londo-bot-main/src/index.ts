import "dotenv/config";
import { startDiscordCheckRetention } from "./services/discordCheckRetention.js";
import { BirthdayManager } from "./services/birthdays.js";
import { GatewayAccessSync, accessRolesChanged, observeAccess, reconcileAccess, sendAccessObservations } from "./services/accessSync.js";
import { ApplicationNotifications } from "./services/notifications.js";
import { factionRolesManager, type FactionRolesManager } from "./services/factionRoles.js";
import { promotionsManager, type PromotionsManager } from "./services/promotions.js";
import { Events, MessageFlags, PermissionFlagsBits, type Client, type Guild, type GuildMember, type PartialGuildMember } from "discord.js";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { loadApplicationConfig, loadBirthdayConfig, loadDiscordConfig, loadGuideConfig, loadInternalApiSecret, loadLeaderboardConfig, loadLeaveConfig, loadTemporaryVoiceConfig, loadTwitchAnnouncementConfig, loadTwitchConfig, loadVoiceConfig, loadWelcomeConfig, optionalFeature } from "./config/discord.js";
import { loadSiteLogConfig } from "./config/siteLogs.js";
import { createDiscordClient } from "./discord.js";
import { FamilyRoleNotFoundError, getConfiguredGuild, GuildNotFoundError } from "./services/guild.js";
import { getFamilyRoster } from "./services/members.js";
import { FamilyExitHandler } from "./services/familyExit.js";
import { ensureApplicationPanel, handleApplicationInteraction, publishApplicationPanel } from "./services/applicationPanel.js";
import { registerMainCommands } from "./services/mainCommands.js";
import { playGame } from "./services/games.js";
import { bootstrapInternalApi } from "./services/internalApiBootstrap.js";
import { sendLogBatch } from "./services/siteLogs.js";
import { DiscordEventJournal } from "./services/eventJournal.js";
import { membershipEvent, roleHistoryEvent, voiceChannelEvent } from "./services/gatewayLogs.js";
import { syncFamilyRoster, watchGuildRoster } from "./services/rosterSync.js";
import { verifyMainIdentity } from "./services/botIdentity.js";
import { syncRosterMember } from "./services/memberRosterSync.js";
import { MemberSyncScheduler } from "./services/memberSyncScheduler.js";
import { nicknameGuard } from "./services/nicknameGuard.js";
import { resolveNicknameActor } from "./services/nicknameAudit.js";
import { sendVoiceOperation } from "./services/voiceClient.js";
import { VoiceTracker, voiceCandidates } from "./services/voiceTracker.js";
import { TemporaryVoiceManager } from "./services/temporaryVoice.js";
import { publishMedia, startTeamDelivery } from "./services/team.js";
import { LeaderboardManager, setupLeaderboard } from "./services/leaderboard.js";
import { checkWelcomeChannel, deliverMemberNotice, testWelcome } from "./services/welcome.js";
import { ensureRoulettePanel } from "./services/roulettePanel.js";
import { publishGuide } from "./services/guide.js";
import { handleTwitchCommand, TwitchStreamWatcher } from "./services/twitchStreams.js";
import { AfkManager } from "./services/afk.js";
import { ProfileNicknameSync } from "./services/profileNicknames.js";
import { ShopManager } from "./services/shop.js";
import { GiveawayManager } from "./services/giveaways.js";
import { describeDiscordError, logError, logInfo, logWarning } from "./utils/logger.js";

function safeLifecycleError(error: unknown): string {
  if (error instanceof Error) return error.name;
  return "unknown error";
}

function installLifecycleDiagnostics(getState: () => { discordReady: boolean; internalApiListening: boolean }): void {
  process.on("beforeExit", (code) => {
    const state = getState();
    const resources = typeof process.getActiveResourcesInfo === "function" ? process.getActiveResourcesInfo().join(", ") || "none" : "unavailable";
    logWarning(`Lifecycle beforeExit: code ${code}; Discord ready: ${state.discordReady}; Internal API listening: ${state.internalApiListening}; active resources: ${resources}.`);
  });
  process.on("exit", (code) => {
    const state = getState();
    logWarning(`Lifecycle exit: code ${code}; Discord ready: ${state.discordReady}; Internal API listening: ${state.internalApiListening}.`);
  });
  process.on("uncaughtException", (error) => {
    logError(`Lifecycle uncaughtException: ${safeLifecycleError(error)}.`);
    process.exitCode = 1;
  });
  process.on("unhandledRejection", (reason) => {
    logError(`Lifecycle unhandledRejection: ${safeLifecycleError(reason)}.`);
    process.exitCode = 1;
  });
}

function installGracefulShutdown(client: Client, getServer: () => Server | null, stopServices: () => Promise<void>, closeJournal: () => Promise<void>): void {
  let shuttingDown = false;

  const shutdown = (signal: "SIGINT" | "SIGTERM") => {
    if (shuttingDown) return;
    shuttingDown = true;
    void (async () => {
      logInfo(`Graceful shutdown started: ${signal}.`);
      try {
        await stopServices();
        const server = getServer();
        if (server?.listening) {
          await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        }
        await client.destroy();
        await closeJournal();
        logInfo("Graceful shutdown completed.");
      } catch (error) {
        logError(`Graceful shutdown failed: ${safeLifecycleError(error)}.`);
        process.exitCode = 1;
      }
    })();
  };

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

function hasRosterRelevantChange(oldMember: GuildMember | PartialGuildMember, newMember: GuildMember | PartialGuildMember): boolean {
  const oldRoles = [...oldMember.roles.cache.keys()].sort().join(",");
  const newRoles = [...newMember.roles.cache.keys()].sort().join(",");
  return oldRoles !== newRoles || oldMember.nickname !== newMember.nickname || oldMember.displayName !== newMember.displayName;
}

function logStartupError(error: unknown): void {
  if (error instanceof GuildNotFoundError) {
    logError("Guild not found.");
    return;
  }

  if (error instanceof FamilyRoleNotFoundError) {
    logError(`${error.roleName} role not found.`);
    return;
  }

  logError(describeDiscordError(error));
}

async function start(): Promise<void> {
  const config = loadDiscordConfig();
  const familyExit = process.env.FAMILY_EXIT_SOURCE?.trim() === "moderator-fam-removal"
    ? new FamilyExitHandler(config.guildId, config.roles) : null;
  await verifyMainIdentity(config.botToken, process.env);
  const birthdayConfig = optionalFeature("BIRTHDAY", loadBirthdayConfig);
  const siteLogConfig = loadSiteLogConfig();
  const voiceConfig = optionalFeature("VOICE", loadVoiceConfig);
  const leaderboardConfig = optionalFeature("LEADERBOARD", loadLeaderboardConfig);
  const welcomeConfig = optionalFeature("WELCOME", loadWelcomeConfig) ?? { channelId: null, applicationChannelId: null };
  const leaveConfig = loadLeaveConfig(welcomeConfig);
  const guideConfig = optionalFeature("GUIDE", loadGuideConfig);
  let twitchConfig = null;
  let twitchAnnouncementConfig = null;
  try { twitchConfig = loadTwitchConfig(config.roles.fam); } catch { logWarning("[TWITCH] Configuration is incomplete; watcher disabled."); }
  try { twitchAnnouncementConfig = loadTwitchAnnouncementConfig(config.roles.fam); } catch { logWarning("[TWITCH] Announcement configuration is invalid; test command disabled."); }
  const client = createDiscordClient();
  const startupId = randomUUID();
  let noticeGuild: Guild | null = null;
  const accessUpdates = siteLogConfig ? new GatewayAccessSync(items => sendAccessObservations(siteLogConfig, items)) : null;
  const deliveries = {
    site: siteLogConfig ? (events: Parameters<typeof sendLogBatch>[1]) => sendLogBatch(siteLogConfig, events) : undefined,
    notice: (welcomeConfig.channelId || leaveConfig.channelId) ? (notice: Parameters<typeof deliverMemberNotice>[1], previousAttempt: number | null, beforeSend: () => void) => {
      if (!noticeGuild) throw new Error("Guild not ready.");
      return deliverMemberNotice(noticeGuild, notice, previousAttempt, beforeSend);
    } : undefined,
  };
  let journal: DiscordEventJournal | null = null;
  if (deliveries.site || deliveries.notice) {
    try { journal = new DiscordEventJournal(`data/discord-events-${config.guildId}.sqlite`, deliveries); }
    catch {
      logError("[JOURNAL] Persistent storage unavailable. Using memory until restart; check write access to data/.");
      journal = new DiscordEventJournal(":memory:", deliveries);
    }
  }
  let internalApiServer: Server | null = null;
  let voiceTracker: VoiceTracker | null = null;
  let voiceCheckpoint: NodeJS.Timeout | null = null;
  let stopRoster: (() => void) | undefined;
  let stopping = false;
  let memberSyncScheduler: MemberSyncScheduler | null = null;
  let stopTeamDelivery: (()=>void) | undefined;
  let leaderboardManager: LeaderboardManager | null = null;
  let twitchWatcher: TwitchStreamWatcher | null = null;
  let promotions: PromotionsManager | null = null;
  let factionRoles: FactionRolesManager | null = null;
  let notifications: ApplicationNotifications | null = null;
  let afkManager: AfkManager | null = null;
  let profileNicknames: ProfileNicknameSync | null = null;
  let shopManager: ShopManager | null = null;
  let giveawayManager: GiveawayManager | null = null;
  let birthdayManager: BirthdayManager | null = null;
  let temporaryVoiceManager: TemporaryVoiceManager | null = null;
  installLifecycleDiagnostics(() => ({ discordReady: client.isReady(), internalApiListening: internalApiServer?.listening ?? false }));
  installGracefulShutdown(client, () => internalApiServer, async () => {
    stopping = true;
    familyExit?.stop();
    stopRoster?.();
    if (voiceCheckpoint) clearInterval(voiceCheckpoint);
    memberSyncScheduler?.dispose();
    accessUpdates?.stop();
    stopTeamDelivery?.();
    leaderboardManager?.stop();
    twitchWatcher?.stop();
    birthdayManager?.stop();
    temporaryVoiceManager?.stop();
    giveawayManager?.stop();
    shopManager?.stop();
    profileNicknames?.stop();
    afkManager?.stop();
    promotions?.stop();
    notifications?.stop();
    await voiceTracker?.checkpoint();
  }, async () => { await journal?.close(); });

  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    if (newMember.guild.id !== config.guildId) return;
    if (familyExit && (newMember.partial || [config.roles.fam, config.roles.memphis].some(role =>
      newMember.roles.cache.has(role) && (oldMember.partial || !oldMember.roles.cache.has(role))))) {
      familyExit.cancelPending(newMember.id);
    }
    if (journal && !newMember.partial) {
      const event = roleHistoryEvent(oldMember, newMember);
      if (event) journal.record(event);
    }
    if (accessUpdates && (oldMember.partial || newMember.partial || accessRolesChanged(oldMember.roles.cache.keys(), newMember.roles.cache.keys()))) {
      const observedAt = new Date().toISOString();
      if (newMember.partial) {
        void newMember.fetch().then(member => accessUpdates.add(observeAccess(member, "ROLE_UPDATE", observedAt))).catch(() => logWarning("[ACCESS] Partial member unavailable; no access change applied."));
      } else {
        accessUpdates.add(observeAccess(newMember, "ROLE_UPDATE", observedAt));
      }
    }
    if (!oldMember.partial && !newMember.partial) {
      void nicknameGuard.handleUpdate(oldMember, newMember, config.roles, () => resolveNicknameActor(newMember.guild, newMember.id, newMember.nickname), client.user?.id ?? null);
    }
    if (voiceTracker && newMember.voice.channelId && (oldMember.partial || newMember.partial || oldMember.roles.cache.has(config.roles.fam) !== newMember.roles.cache.has(config.roles.fam))) {
      void voiceTracker.reconcile(voiceCandidates(newMember.guild));
    }
    if (memberSyncScheduler && hasRosterRelevantChange(oldMember, newMember)) {
      memberSyncScheduler.schedule(newMember);
    }
  });
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (newState.guild.id !== config.guildId) return;
    if (siteLogConfig && journal) {
      const event = voiceChannelEvent(oldState, newState);
      if (event) journal.record(event);
    }
    if (voiceTracker) void voiceTracker.reconcile(voiceCandidates(newState.guild));
    if (temporaryVoiceManager) void temporaryVoiceManager.handleVoiceStateUpdate(oldState, newState).catch((error: unknown) => {
      logWarning(`[TEMP VOICE] Voice-state handling failed: ${error instanceof Error ? error.name : "unknown error"}.`);
    });
  });
  client.on(Events.GuildMemberAdd, (member) => {
    if (member.guild.id !== config.guildId) return;
    familyExit?.cancelPending(member.id);
    accessUpdates?.add(observeAccess(member, "ROLE_UPDATE"));
    if (journal) {
      const { event, notice } = membershipEvent("join", member, welcomeConfig);
      journal.record(event, notice);
    }
  });

  client.on(Events.GuildMemberRemove, member => {
    if (member.guild.id !== config.guildId) return;
    familyExit?.cancelPending(member.id);
    memberSyncScheduler?.cancel(member.id);
    const now = Date.now();
    accessUpdates?.add({ discordId: member.id, roleIds: [], observedAt: new Date(now).toISOString(), trigger: "ROLE_UPDATE" });
    if (journal) {
      const { event, notice } = membershipEvent("leave", member, leaveConfig, now);
      journal.record(event, notice);
    }
  });

  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    if (guild.id !== config.guildId) return;
    if (!stopping) void familyExit?.handle(entry, guild);
    if (!siteLogConfig) return;
    const executor = entry.executor;
    const targetData = entry.target && typeof entry.target === "object" ? entry.target as { username?: string; globalName?: string | null; displayName?: string; name?: string } : null;
    const executorName = executor?.globalName ?? executor?.username ?? "Discord";
    const targetName = (targetData?.displayName ?? targetData?.globalName ?? targetData?.username ?? targetData?.name)?.slice(0, 100) ?? null;
    journal?.record({
      type: "SYSTEM_EVENT",
      sourceEventId: `discord-audit:${entry.id}`,
      serverId: guild.id,
      summary: `${executorName}: действие Discord ${entry.actionType.toLocaleLowerCase("ru-RU")} · ${entry.targetType}${targetName ? ` · ${targetName}` : ""}`,
      ...(executor ? { actor: { discordId: executor.id, username: executor.username ?? executorName, displayName: executorName } } : {}),
      ...(entry.targetId && /^\d{16,22}$/.test(entry.targetId) ? { target: { discordId: entry.targetId, username: targetName ?? entry.targetType, displayName: targetName ?? entry.targetType } } : {}),
      metadata: {
        event: "DISCORD_AUDIT_LOG_ENTRY",
        action: String(entry.action),
        actionType: entry.actionType,
        targetType: entry.targetType,
        reason: (entry.reason ?? "").slice(0, 500),
        changedFields: entry.changes.map((change) => change.key).join(", ").slice(0, 500),
      },
      occurredAt: entry.createdAt.toISOString(),
    });
  });

  client.once(Events.ClientReady, async (readyClient) => {
    try {
      const guild = await getConfiguredGuild(readyClient, config);
      if (stopping) return;
      noticeGuild = guild;
      if (siteLogConfig) stopTeamDelivery=startTeamDelivery(siteLogConfig);
      void publishMedia(guild).catch(()=>logError("[TEAM] Check MEDIA_PANEL_CHANNEL_ID, PUBLIC_SITE_URL and channel permissions."));
      journal?.startNotices();
      if (leaderboardConfig?.channelId && siteLogConfig) {
        leaderboardManager = new LeaderboardManager(guild, leaderboardConfig, siteLogConfig);
        leaderboardManager.start();
        void leaderboardManager.refresh();
      } else if (!leaderboardConfig?.channelId) {
        logWarning("[LEADERBOARD] Set LEADERBOARD_CHANNEL_ID to publish the ranking.");
      } else {
        logWarning("[LEADERBOARD] Site connection is unconfigured. Check LONDO_SITE_URL and the bot-to-site secret.");
      }
      logInfo("Connected successfully.");
      logInfo(`Guild: ${guild.name}`);
      logInfo("MEMPHIS role: found.");
      logInfo("FAM role: found.");
      if (familyExit) {
        const permissions = guild.members.me?.permissions;
        if (!permissions?.has([PermissionFlagsBits.ViewAuditLog, PermissionFlagsBits.KickMembers])) {
          logWarning("[FAMILY EXIT] Check View Audit Log and Kick Members on the main bot.");
        } else {
          logInfo("[FAMILY EXIT] Listening for moderator removal of FAM.");
        }
      }

      let applicationConfig = null;
      try {
        applicationConfig = loadApplicationConfig();
        if (applicationConfig.staffRoleIds.MEMPHIS.length === 0) logWarning("MEMPHIS staff roles are not configured.");
        const internalApiSecret = loadInternalApiSecret();
        afkManager = siteLogConfig ? new AfkManager(guild, siteLogConfig, config.roles) : null;
        if (siteLogConfig) startDiscordCheckRetention(siteLogConfig);
        notifications = siteLogConfig ? new ApplicationNotifications(guild, siteLogConfig, applicationConfig.callCategoryId) : null;
        factionRoles = siteLogConfig ? factionRolesManager(guild, siteLogConfig) : null;
        promotions = siteLogConfig ? promotionsManager(guild, siteLogConfig, config.roles, applicationConfig) : null;
        profileNicknames = siteLogConfig ? new ProfileNicknameSync(guild, siteLogConfig) : null;
        shopManager = siteLogConfig ? new ShopManager(guild, siteLogConfig) : null;
        giveawayManager = siteLogConfig ? new GiveawayManager(guild, config.roles, siteLogConfig) : null;
        internalApiServer = bootstrapInternalApi(guild, applicationConfig, config.roles, internalApiSecret, (event) => {
          if (!siteLogConfig) return;
          journal?.record({
            sourceEventId: `application:${event.type.toLowerCase()}:${event.application.id}`,
            type: event.type,
            family: event.application.family,
            serverId: guild.id,
            discordChannelId: event.channelId,
            summary: `Application ${event.type.toLowerCase().replaceAll("_", " ")}.`,
            target: { discordId: event.application.discordUserId, username: event.application.discordUsername, displayName: event.application.discordDisplayName },
            metadata: { applicationId: event.application.id },
          });
        }, undefined, giveawayManager);
      } catch (error) {
        logError(error instanceof Error ? `Internal API failed to start: ${error.message}` : "Internal API failed to start: configuration error.");
      }

      if (twitchConfig && siteLogConfig) twitchWatcher = new TwitchStreamWatcher(guild, twitchConfig, siteLogConfig);
      readyClient.on(Events.InteractionCreate, async (interaction) => {
        if (interaction.guildId !== guild.id) return;
        try {
          if (temporaryVoiceManager && await temporaryVoiceManager.handleInteraction(interaction)) return;
          if (notifications && await notifications.handleInteraction(interaction)) return;
          if (interaction.isChatInputCommand()) {
            switch (interaction.commandName) {
              case "монетка":
              case "кости":
                return await playGame(interaction,siteLogConfig);
              case "setup-applications":
                return await publishApplicationPanel(interaction, applicationConfig?.applicationChannelId ?? null);
              case "setup-leaderboard":
                return await setupLeaderboard(interaction, leaderboardManager);
              case "test-welcome":
                return await testWelcome(interaction, welcomeConfig);
              case "setup-guide":
                return await publishGuide(interaction, guideConfig);
              case "setup-promotions":
                if (promotions) await promotions.handleInteraction(interaction);
                else await interaction.reply({ content: "Панель повышений временно недоступна. Проверьте подключение бота к сайту.", flags: MessageFlags.Ephemeral });
                return;
              case "setup-afk":
                if (afkManager) await afkManager.handleInteraction(interaction);
                else await interaction.reply({ content: interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
                  ? "Панель отпусков временно недоступна. Проверьте подключение бота к сайту." : "Команда доступна только администраторам сервера.", flags: MessageFlags.Ephemeral });
                return;
              default:
                await handleTwitchCommand(interaction, { announcementConfig: twitchAnnouncementConfig, watcher: twitchWatcher });
                return;
            }
          }
          if ("customId" in interaction && interaction.isRepliable() &&
              ((!afkManager && interaction.customId.startsWith("afk:")) || (!promotions && interaction.customId.startsWith("promo:")))) {
            await interaction.reply({ content: "Эта панель временно недоступна. Обратитесь к администрации.", flags: MessageFlags.Ephemeral });
            return;
          }
          if (factionRoles && await factionRoles.handleInteraction(interaction)) return;
          if (promotions && await promotions.handleInteraction(interaction)) return;
          if (afkManager && await afkManager.handleInteraction(interaction)) return;
          if (shopManager && await shopManager.handleInteraction(interaction)) return;
          if (giveawayManager && await giveawayManager.handleInteraction(interaction)) return;
          await handleApplicationInteraction(interaction);
        } catch (error) {
          const action = interaction.isChatInputCommand() ? interaction.commandName : interaction.type;
          logWarning(`[Discord] Interaction ${action} failed: ${safeLifecycleError(error)}.`);
          if (!interaction.isRepliable() || interaction.replied) return;
          const content = "Не удалось обработать действие. Попробуйте ещё раз позже.";
          try {
            if (!interaction.deferred) await interaction.reply({ content, flags: MessageFlags.Ephemeral });
            else if (interaction.isChatInputCommand()) await interaction.editReply(content);
          } catch { logWarning("[Discord] Discord не подтвердил ответ на взаимодействие."); }
        }
      });

      void registerMainCommands(guild).catch(error => {
        logWarning(`Application command registration failed: ${safeLifecycleError(error)}.`);
      });

      await checkWelcomeChannel(guild, welcomeConfig);
      if (applicationConfig?.applicationChannelId) {
        await ensureApplicationPanel(guild, applicationConfig.applicationChannelId).catch(() => logWarning("[Applications] Не удалось обновить виджет заявок."));
      }
      await promotions?.catalog().catch(() => logWarning("Promotion rank catalog unavailable at startup."));
      if (stopping) return;
      try {
        const temporaryVoiceConfig = loadTemporaryVoiceConfig();
        if (temporaryVoiceConfig) {
          temporaryVoiceManager = new TemporaryVoiceManager(guild, temporaryVoiceConfig);
          await temporaryVoiceManager.start();
        } else {
          logWarning("[TEMP VOICE] Channel IDs are not configured; temporary voice rooms are disabled.");
        }
      } catch (error) {
        logWarning(`[TEMP VOICE] Initialization failed: ${error instanceof Error ? error.message : "unknown error"}.`);
      }

      if (stopping) return;
      stopRoster = watchGuildRoster(guild, async (members, observedAt, first) => {
        const roster = getFamilyRoster(members.values(), "MEMPHIS", config.roles);
        if (first) {
          logInfo(`MEMPHIS roster count: ${roster.length}.`);
          const unranked = roster.filter(member => !member.rank).length;
          if (unranked) logInfo(`MEMPHIS roster includes ${unranked} member(s) without a configured rank; they will appear unranked.`);
          if (siteLogConfig) journal?.record({
            sourceEventId: `startup:${startupId}:roster-snapshot`,
            summary: "LONDO Bot read a family roster snapshot.",
            serverId: guild.id,
            metadata: { event: "ROSTER_SNAPSHOT_READ", memphisCount: roster.length, totalReadableMembers: members.size },
          });
        }
        if (!siteLogConfig) return;

        if (voiceConfig && !voiceTracker) {
          const tracker = new VoiceTracker({
            reconcile: ids => sendVoiceOperation(siteLogConfig, { operation: "RECONCILE", activeDiscordUserIds: ids }),
            start: discordUserId => sendVoiceOperation(siteLogConfig, { operation: "START", discordUserId }),
            settle: (discordUserId, keepActive) => sendVoiceOperation(siteLogConfig, { operation: "SETTLE", discordUserId, keepActive }),
          }, config.roles, voiceConfig);
          voiceTracker = tracker;
          void tracker.reconcile(voiceCandidates(guild), true).then(() => logInfo(`[VOICE] Active sessions: ${tracker.activeCount}.`));
          let checkpointRunning = false;
          voiceCheckpoint = setInterval(() => {
            if (checkpointRunning) return;
            checkpointRunning = true;
            void tracker.reconcile(voiceCandidates(guild)).then(() => tracker.checkpoint()).finally(() => { checkpointRunning = false; });
          }, 60_000);
          voiceCheckpoint.unref();
        }

        const trigger = first ? "STARTUP_RECONCILIATION" : "PERIODIC_RECONCILIATION";
        const access = [...members.values()].map(member => observeAccess(member, trigger, observedAt));
        await Promise.all([
          reconcileAccess(siteLogConfig, access, members.size, observedAt, trigger),
          syncFamilyRoster(siteLogConfig, guild.id, "MEMPHIS", roster, { observedAt }),
        ]);
      }, Boolean(siteLogConfig));

      if (!siteLogConfig) {
        logWarning("Site log delivery is not configured; Discord bot will continue without it.");
        return;
      }

      if (birthdayConfig) {
        birthdayManager = new BirthdayManager(guild, siteLogConfig, birthdayConfig);
        birthdayManager.start();
      } else {
        logWarning("[BIRTHDAY] Role and channel IDs are not configured; birthday feature disabled.");
      }

      twitchWatcher?.start();
      giveawayManager?.start();
      void ensureRoulettePanel(guild, process.env.ROULETTE_MESSAGE).catch(error =>
        logWarning("[ROULETTE] Cannot publish panel: " + describeDiscordError(error)));
      shopManager?.start();
      profileNicknames?.start();
      afkManager?.start();
      promotions?.start();
      notifications?.start();

      memberSyncScheduler = new MemberSyncScheduler(async (member, observedAt) => {
        await syncRosterMember(siteLogConfig, guild.id, member, config.roles, { observedAt });
      });

      journal?.record({
        sourceEventId: `startup:${startupId}:bot-started`,
        summary: "LONDO Bot started and completed guild validation.",
        serverId: guild.id,
        metadata: { event: "BOT_STARTED", guildName: guild.name, readableMemberCount: guild.members.cache.size, roleCount: guild.roles.cache.size },
      });
    } catch (error) {
      logStartupError(error);
      process.exitCode = 1;
      logWarning("Discord client is being destroyed after failed startup.");
      client.destroy();
    }
  });

  client.on(Events.Error, (error) => {
    logError(describeDiscordError(error));
  });
  client.on(Events.ShardDisconnect, () => {
    logWarning("Discord gateway disconnected.");
  });

  try {
    await client.login(config.botToken);
  } catch (error) {
    logError(describeDiscordError(error));
    process.exitCode = 1;
  }
}

void start().catch((error) => {
  if (error instanceof Error && error.message.startsWith("Missing required environment variable:")) {
    logError(error.message);
    process.exitCode = 1;
    return;
  }

  logStartupError(error);
  process.exitCode = 1;
});
