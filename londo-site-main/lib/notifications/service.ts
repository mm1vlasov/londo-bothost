import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { shopBot, type DiscordOptions } from "@/lib/shop/bot";
import { familyOf, object, snowflake } from "@/lib/promotions/validation";
import { notificationContent, notificationDestination, type NotificationField, type NotificationKind } from "./policy";

type Db = Prisma.TransactionClient;
type WorkEvent = { eventId: string; action: string; target_id: string; channelId: string; messageId: string | null; createdAt: Date };

export async function settings(db: Db = prisma) {
  for (const family of ["MEMPHIS"] as const) {
    await db.familyNotificationSettings.upsert({ where: { family }, update: {}, create: { family } });
  }
  return (await db.familyNotificationSettings.findMany({ where: { family: "MEMPHIS" }, orderBy: { family: "asc" } })).map(setting => ({
    family: "MEMPHIS" as const,
    channelId: setting.channelId,
    applicationPingRoleId: setting.applicationPingRoleId,
    promotionPingRoleId: setting.promotionPingRoleId,
    vacationPingRoleId: setting.vacationPingRoleId,
    vacationMaxHours: setting.vacationMaxHours,
  }));
}

export function options() {
  return shopBot<DiscordOptions>("/internal/discord/notifications/options", {});
}

export async function save(value: unknown, actorId: string) {
  const body = object(value);
  const family = familyOf(body.family);
  const available = await options();
  const channelId = body.channelId ? snowflake(body.channelId) : null;
  if (channelId && !available.channels.some((channel) => channel.id === channelId)) throw Error("Канал недоступен.");
  const role = (value: unknown) => {
    if (!value) return null;
    const id = snowflake(value);
    if (!available.roles.some((item) => item.id === id)) throw Error("Роль недоступна.");
    return id;
  };
  const data = {
    channelId,
    applicationPingRoleId: role(body.applicationPingRoleId),
    promotionPingRoleId: role(body.promotionPingRoleId),
    vacationPingRoleId: role(body.vacationPingRoleId),
    vacationMaxHours: Number.isInteger(body.vacationMaxHours) && Number(body.vacationMaxHours) >= 1 && Number(body.vacationMaxHours) <= 720 ? Number(body.vacationMaxHours) : 168,
  };
  await settings();
  await prisma.$transaction(async (tx) => {
    await tx.familyNotificationSettings.update({ where: { family }, data });
    await tx.auditLog.create({ data: { actorId, action: "NOTIFICATION_SETTINGS_UPDATED", targetType: "FamilyNotificationSettings", targetId: family, metadata: { family, ...data } } });
  });
  return settings();
}

function jsonValue(value: unknown, key: string, fallback = "Не указано") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;
  const item = (value as Record<string, unknown>)[key];
  return typeof item === "string" && item.trim() ? item : fallback;
}

function date(value: Date | null | undefined) {
  return value ? `${value.toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} (МСК)` : "Не указано";
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function kindFor(action: string): NotificationKind {
  return action === "APPLICATION_CREATED" ? "APPLICATION" : action === "PROMOTION_APPLICATION_CREATED" ? "PROMOTION" : "VACATION";
}

async function applicationFor(kind: NotificationKind, id: string, db: Db) {
  if (kind === "APPLICATION") return db.familyApplication.findUnique({ where: { id }, include: { reviewedBy: { select: { discordId: true, displayName: true, username: true } } } });
  if (kind === "PROMOTION") return db.promotionApplication.findUnique({ where: { id }, include: { identity: true } });
  return db.afkApplication.findUnique({ where: { id }, include: { identity: true, reviewer: { select: { discordId: true, displayName: true, username: true } } } });
}

async function details(kind: NotificationKind, app: unknown, db: Db) {
  const data = app as Record<string, unknown>;
  let participantName = "Участник";
  let fields: NotificationField[] = [];
  let reviewerName: string | null = null;
  let reviewerId: string | null = null;

  if (kind === "APPLICATION") {
    participantName = String(data.discordDisplayName ?? participantName);
    const reviewer = record(data.reviewedBy);
    reviewerId = typeof reviewer.discordId === "string" ? reviewer.discordId : null;
    reviewerName = typeof reviewer.displayName === "string" ? reviewer.displayName : typeof reviewer.username === "string" ? reviewer.username : null;
    fields = [
      { name: "Discord", value: `${String(data.discordUsername ?? "Не указан")} · ${String(data.discordUserId ?? "Не указан")}` },
      { name: "Подано", value: date(data.createdAt as Date), inline: true },
      { name: "Игровой никнейм / статик", value: jsonValue(data.answers, "gameNicknameStatic") },
      { name: "Возраст OOC", value: jsonValue(data.answers, "oocAge"), inline: true },
    ];
  } else if (kind === "PROMOTION") {
    const snapshot = data.identitySnapshot as Record<string, unknown> | undefined;
    participantName = typeof snapshot?.displayName === "string" ? snapshot.displayName : participantName;
    if (data.reviewedByDiscordId) {
      const reviewer = await db.user.findUnique({ where: { discordId: String(data.reviewedByDiscordId) }, select: { displayName: true, username: true } });
      reviewerId = String(data.reviewedByDiscordId);
      reviewerName = reviewer?.displayName ?? reviewer?.username ?? String(data.reviewedByDiscordId);
    }
    fields = [
      { name: "Текущий ранг", value: String(data.currentRank ?? "Не указан"), inline: true },
      { name: "Запрашиваемый ранг", value: String(data.rankName ?? "Не указан"), inline: true },
      { name: "Подано", value: date(data.createdAt as Date), inline: true },
      { name: "Причина", value: jsonValue(data.answers, "reason") },
    ];
  } else {
    const identity = record(data.identity);
    const reviewer = record(data.reviewer);
    participantName = typeof identity.displayName === "string" ? identity.displayName : participantName;
    reviewerName = typeof reviewer.displayName === "string" ? reviewer.displayName : typeof reviewer.username === "string" ? reviewer.username : typeof data.reviewedByDiscordId === "string" ? data.reviewedByDiscordId : null;
    reviewerId = typeof reviewer.discordId === "string" ? reviewer.discordId : typeof data.reviewedByDiscordId === "string" ? data.reviewedByDiscordId : null;
    const start = data.requestedStartAt as Date;
    const end = data.requestedEndAt as Date;
    fields = [
      { name: "Период отпуска", value: `${date(start)} — ${date(end)}` },
      { name: "Длительность", value: (() => { const minutes = Math.max(0, Math.round((+end - +start) / 60000)); const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60; return [days ? `${days} дн.` : "", hours ? `${hours} ч.` : "", rest ? `${rest} мин.` : ""].filter(Boolean).join(" ") || "меньше минуты"; })(), inline: true },
      { name: "Причина", value: String(data.reason ?? "Не указана") },
    ];
  }

  return { participantName, fields, reviewerName, reviewerId };
}

function isResolved(kind: NotificationKind, status: string) {
  return kind === "APPLICATION" ? ["ACCEPTED", "REJECTED"].includes(status) : ["APPROVED", "REJECTED"].includes(status);
}

async function claimInfo(kind: NotificationKind, app: unknown, db: Db) {
  const data = app as Record<string, unknown>;
  const discordId = kind === "APPLICATION" ? null : typeof data.claimedByDiscordId === "string" ? data.claimedByDiscordId : null;
  const user = kind === "APPLICATION" && typeof data.claimedByUserId === "string"
    ? await db.user.findUnique({ where: { id: data.claimedByUserId }, select: { displayName: true, username: true, discordId: true } })
    : discordId ? await db.user.findUnique({ where: { discordId }, select: { displayName: true, username: true, discordId: true } }) : null;
  if (!user) return null;
  return { reviewerName: user.displayName || user.username, reviewerId: user.discordId };
}

async function makeItem(event: WorkEvent, configs: Awaited<ReturnType<typeof settings>>, db: Db) {
  const kind = kindFor(event.action);
  const app = await applicationFor(kind, event.target_id, db);
  if (!app || app.family !== "MEMPHIS") return null;
  const destination = notificationDestination(configs, app.family, kind);
  if (!destination) return null;
  const info = await details(kind, app, db);
  const resolved = isResolved(kind, app.status);
  const claim = resolved ? null : await claimInfo(kind, app, db);
  if (event.messageId && !resolved && !claim) return null;
  return {
    eventId: event.eventId,
    family: app.family,
    kind,
    ...destination,
    ...notificationContent(app.family, kind, app.id, app.discordUserId, info.participantName, info.fields),
    createdAt: event.createdAt.toISOString(),
    channelId: event.messageId ? event.channelId : destination.channelId,
    mode: event.messageId ? "UPDATE" as const : "CREATE" as const,
    ...(event.messageId && { messageId: event.messageId }),
    ...(claim && { claim }),
    ...(resolved && { resolution: {
      status: app.status, reviewerName: info.reviewerName ?? "Рекрут не указан", reviewerId: info.reviewerId,
      reason: "rejectionReason" in app ? (app.rejectionReason ?? null) : null,
      resolvedAt: "reviewedAt" in app ? app.reviewedAt : ("completedAt" in app ? app.completedAt : null),
    } }),
  };
}

export async function notificationPage(after: string | null, limit = 25, db: Db = prisma) {
  const configs = await settings(db);
  if (!configs.some(config => config.channelId)) return { items: [], nextCursor: null };
  const rows = await db.$queryRaw<WorkEvent[]>`
    WITH candidates AS (
      SELECT a.id AS "eventId", a.action, a.target_id, a.created_at AS "createdAt", r."messageId",
             COALESCE(r."channelId", s."channelId") AS "channelId", r.resolved_state, r.claimed_state,
             s."createdAt" AS enabled_at, COALESCE(f.status::text, p.status::text, v.status::text) AS status,
             COALESCE(f.claimed_by_user_id, p."claimedByDiscordId", v.claimed_by_discord_id) AS claimant
      FROM audit_logs a
      JOIN family_notification_settings s ON s.family = 'MEMPHIS' AND s."channelId" IS NOT NULL AND a.metadata->>'family' = 'MEMPHIS'
      LEFT JOIN application_notification_receipts r ON r."eventId" = a.id AND r.family = s.family
      LEFT JOIN family_applications f ON a.action = 'APPLICATION_CREATED' AND f.id = a.target_id AND f.family = s.family
      LEFT JOIN promotion_applications p ON a.action = 'PROMOTION_APPLICATION_CREATED' AND p.id = a.target_id AND p.family = s.family
      LEFT JOIN afk_applications v ON a.action = 'AFK_APPLICATION_CREATED' AND v.id = a.target_id AND v.family = s.family
      WHERE a.action IN ('APPLICATION_CREATED','PROMOTION_APPLICATION_CREATED','AFK_APPLICATION_CREATED')
        ${after ? Prisma.sql`AND a.id > ${after}` : Prisma.empty}
    )
    SELECT "eventId", action, target_id, "createdAt", "channelId", "messageId" FROM candidates
    WHERE status IS NOT NULL AND (
      ("messageId" IS NULL AND "createdAt" >= enabled_at) OR
      ("messageId" IS NOT NULL AND resolved_state IS NULL AND (
        status IN ('ACCEPTED','APPROVED','REJECTED') OR (claimant IS NOT NULL AND claimed_state IS NULL)
      ))
    )
    ORDER BY "eventId" LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  const items = [];
  for (const row of page) {
    const item = await makeItem(row, configs, db);
    if (item) items.push(item);
  }
  return { items, nextCursor: rows.length > limit ? page[page.length - 1].eventId : null };
}

export async function queue(db: Db = prisma) {
  return (await notificationPage(null, 100, db)).items;
}

export async function receipt(value: unknown, db: Db = prisma) {
  const body = object(value);
  const family = familyOf(body.family);
  const channelId = snowflake(body.channelId);
  const messageId = snowflake(body.messageId);
  if (typeof body.eventId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(body.eventId)) throw Error("Неизвестное событие.");
  const existing = await db.applicationNotificationReceipt.findUnique({ where: { eventId: body.eventId } });
  if (existing) {
    if (existing.family === family && existing.channelId === channelId && existing.messageId === messageId) return existing;
    throw Error("У события уже есть другое сообщение.");
  }
  const [event, config] = await Promise.all([
    db.auditLog.findUnique({ where: { id: body.eventId } }), db.familyNotificationSettings.findUnique({ where: { family } }),
  ]);
  if (!event?.targetId || !config || config.channelId !== channelId || event.createdAt < config.createdAt ||
      !["APPLICATION_CREATED", "PROMOTION_APPLICATION_CREATED", "AFK_APPLICATION_CREATED"].includes(event.action) ||
      !event.metadata || typeof event.metadata !== "object" || Array.isArray(event.metadata) || event.metadata.family !== family ||
      ((await applicationFor(kindFor(event.action), event.targetId, db))?.family !== family &&
       !(event.action === "APPLICATION_CREATED" && await db.auditLog.findFirst({where:{action:"APPLICATION_DELETED",targetId:event.targetId,metadata:{path:["kind"],equals:"join"}}})))) throw Error("Настройки уведомлений изменились.");
  const saved = await db.applicationNotificationReceipt.upsert({ where: { eventId: body.eventId }, create: { eventId: body.eventId, family, channelId, messageId }, update: {} });
  if (saved.channelId !== channelId || saved.messageId !== messageId || saved.family !== family) throw Error("У события уже есть другое сообщение.");
  return saved;
}

export async function resolutionReceipt(value: unknown, db: Db = prisma) {
  const body = object(value);
  const family = familyOf(body.family);
  const channelId = snowflake(body.channelId);
  const messageId = snowflake(body.messageId);
  const state = typeof body.state === "string" ? body.state : null;
  if (!state || typeof body.eventId !== "string") throw Error("Некорректное состояние уведомления.");
  return db.applicationNotificationReceipt.updateMany({ where: { eventId: body.eventId, family, channelId, messageId, resolvedState: null }, data: { resolvedState: state } });
}

export async function claimReceipt(value: unknown, db: Db = prisma) {
  const body = object(value);
  const family = familyOf(body.family);
  const channelId = snowflake(body.channelId);
  const messageId = snowflake(body.messageId);
  const state = typeof body.state === "string" ? body.state : null;
  if (!state || typeof body.eventId !== "string") throw Error("Некорректное состояние закрепления.");
  return db.applicationNotificationReceipt.updateMany({ where: { eventId: body.eventId, family, channelId, messageId, claimedState: null }, data: { claimedState: state } });
}
