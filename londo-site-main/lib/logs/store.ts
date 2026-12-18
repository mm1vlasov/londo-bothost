import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { eventDefinition } from "./contract";
import type { BotLogEventInput } from "./validation";

async function insertBatch(tx: Prisma.TransactionClient, events: BotLogEventInput[]) {
  const existing = await tx.logEvent.findMany({
    where: { source: "LONDO_BOT", sourceEventId: { in: events.map(e => e.sourceEventId) } }, select: { sourceEventId: true },
  });
  const known = new Set(existing.map(e => e.sourceEventId));
  const now = new Date();
  const fresh = events.filter(event => {
    if (known.has(event.sourceEventId)) return false;
    known.add(event.sourceEventId);
    return true;
  }).map(event => ({ ...event, occurredAt: event.occurredAt ?? now })).sort((a,b) => +a.occurredAt - +b.occurredAt);
  if (!fresh.length) return;
  const joins = fresh.filter(e => e.type === "MEMBER_JOINED").map(e => e.target!.discordId);
  const prior = joins.length ? await tx.logEvent.groupBy({
    by: ["serverId", "targetDiscordId"],
    where: { source: "LONDO_BOT", type: { in: ["MEMBER_JOINED", "MEMBER_LEFT"] }, targetDiscordId: { in: joins } },
    _min: { createdAt: true },
  }) : [];
  const earliest = new Map(prior.map(e => [`${e.serverId}:${e.targetDiscordId}`, e._min.createdAt!.valueOf()]));
  const rows = fresh.map((input): Prisma.LogEventCreateManyInput => {
    const definition = eventDefinition(input.type);
    let summary = input.summary;
    let metadata = input.metadata;
    if (input.type === "MEMBER_JOINED" || input.type === "MEMBER_LEFT") {
      const member = input.target!;
      const key = `${input.serverId}:${member.discordId}`;
      const first = earliest.get(key) ?? Infinity;
      const wasOnServerBefore = first <= +input.occurredAt;
      earliest.set(key, Math.min(first, +input.occurredAt));
      const name = member.displayName ?? member.username ?? "Участник";
      if (input.type === "MEMBER_JOINED") {
        summary = `${name} ${wasOnServerBefore ? "вернулся на" : "зашёл на"} Discord-сервер.`;
        metadata = { ...metadata, wasOnServerBefore };
      } else summary = `${name} покинул Discord-сервер.`;
    }
    return {
      source: "LONDO_BOT", sourceEventId: input.sourceEventId, type: input.type, category: definition.category,
      action: definition.action, result: input.result, family: input.family, serverId: input.serverId,
      actorDiscordId: input.actor?.discordId, actorUsername: input.actor?.username, actorDisplayName: input.actor?.displayName,
      targetDiscordId: input.target?.discordId, targetUsername: input.target?.username, targetDisplayName: input.target?.displayName,
      discordChannelId: input.discordChannelId, discordMessageId: input.discordMessageId, summary,
      metadata: metadata as Prisma.InputJsonValue | undefined, createdAt: input.occurredAt,
    };
  });
  await tx.logEvent.createMany({ data: rows, skipDuplicates: true });
}

export async function recordBotLogs(events: BotLogEventInput[]): Promise<void> {
  if (!events.length) return;
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction(tx => insertBatch(tx, events), { isolationLevel: "Serializable" });
      return;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") || attempt >= 3) throw error;
    }
  }
}
