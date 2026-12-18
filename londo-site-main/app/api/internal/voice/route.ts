import { botToSiteSecret } from "@/lib/env/internal";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

const DISCORD_ID = /^\d{17,20}$/;
const MIN_SEGMENT_SECONDS = 15;

function authorized(request: NextRequest): boolean {
  const expected = botToSiteSecret();
  const value = request.headers.get("x-londo-bot-secret");
  if (!expected || !value) return false;
  const a = Buffer.from(expected); const b = Buffer.from(value);
  return a.length === b.length && timingSafeEqual(a, b);
}
function isDiscordId(value: unknown): value is string {
  return typeof value === "string" && DISCORD_ID.test(value);
}
function coinAmount(minutes: number): string { const units = BigInt(minutes) * BigInt(333); const scale = BigInt(10_000); return `${units / scale}.${(units % scale).toString().padStart(4, "0")}`; }

// Every individual operation takes these locks in this order. Different members can
// settle concurrently; a complete restart takes the exclusive form of the first lock.
async function lockMember(tx: Prisma.TransactionClient, discordUserId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('famq:voice:snapshot', 0))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('famq:voice:member'), hashtext(${discordUserId}))`;
}

async function startSession(discordUserId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockMember(tx, discordUserId);
    const now = new Date();
    await tx.voiceProfile.upsert({ where: { discordUserId }, create: { discordUserId }, update: {} });
    const existing = await tx.voiceActiveSession.findUnique({ where: { discordUserId } });
    if (!existing) await tx.voiceActiveSession.create({ data: { discordUserId, segmentStartedAt: now, lastCheckpointAt: now } });
    else if (!existing.active) await tx.voiceActiveSession.update({ where: { discordUserId }, data: { active: true, segmentStartedAt: now, lastCheckpointAt: now } });
  });
}

async function settleSession(discordUserId: string, keepActive: boolean): Promise<{ paidMinutes: number }> {
  return prisma.$transaction(async (tx) => {
    await lockMember(tx, discordUserId);
    const now = new Date();
    const session = await tx.voiceActiveSession.findUnique({ where: { discordUserId } });
    if (!session?.active) return { paidMinutes: 0 };
    const segmentSeconds = Math.floor((now.getTime() - session.segmentStartedAt.getTime()) / 1000);
    if (segmentSeconds < MIN_SEGMENT_SECONDS) {
      if (!keepActive) await tx.voiceActiveSession.update({ where: { discordUserId }, data: { active: false } });
      return { paidMinutes: 0 };
    }
    const delta = Math.floor((now.getTime() - session.lastCheckpointAt.getTime()) / 1000);
    if (delta <= 0) { if (!keepActive) await tx.voiceActiveSession.update({ where: { discordUserId }, data: { active: false } }); return { paidMinutes: 0 }; }
    const profile = await tx.voiceProfile.findUniqueOrThrow({ where: { discordUserId } });
    const combined = profile.voiceSecondsRemainder + delta;
    const paidMinutes = Math.floor(combined / 60);
    const remainder = combined % 60;
    const nextCheckpoint = new Date(session.lastCheckpointAt.getTime() + delta * 1000);
    await tx.voiceProfile.update({ where: { discordUserId }, data: { totalVoiceSeconds: { increment: BigInt(delta) }, voiceSecondsRemainder: remainder, xp: { increment: paidMinutes * 2 }, ...(paidMinutes ? { balance: { increment: coinAmount(paidMinutes) } } : {}) } });
    await tx.voiceActiveSession.update({ where: { discordUserId }, data: { active: keepActive, lastCheckpointAt: nextCheckpoint } });
    if (paidMinutes) await tx.economyTransaction.create({ data: { discordUserId, amount: coinAmount(paidMinutes), type: "CREDIT", reason: "VOICE", source: "VOICE_TRACKER", sourceId: `voice:${session.id}:${nextCheckpoint.toISOString()}` } });
    return { paidMinutes };
  });
}

async function reconcileSessions(ids: string[]): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('famq:voice:snapshot', 0))`;
    const now = new Date();
    await tx.voiceActiveSession.updateMany({
      where: { active: true, discordUserId: { notIn: ids } }, data: { active: false },
    });
    if (!ids.length) return;
    const segment = { active: true, segmentStartedAt: now, lastCheckpointAt: now };
    await tx.voiceProfile.createMany({ data: ids.map(discordUserId => ({ discordUserId })), skipDuplicates: true });
    await tx.voiceActiveSession.updateMany({ where: { discordUserId: { in: ids } }, data: segment });
    await tx.voiceActiveSession.createMany({ data: ids.map(discordUserId => ({ discordUserId, ...segment })), skipDuplicates: true });
  }, { timeout: 15_000 });
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return badRequest("Invalid body.");
  try {
    if (body.operation === "RECONCILE") {
      const ids: unknown = body.activeDiscordUserIds;
      if (!Array.isArray(ids) || !ids.every(isDiscordId)) return badRequest("activeDiscordUserIds is invalid.");
      const members = [...new Set(ids)];
      await reconcileSessions(members);
      return NextResponse.json({ ok: true, activeSessions: members.length });
    }
    if (!isDiscordId(body.discordUserId)) return badRequest("discordUserId is invalid.");
    if (body.operation === "START") {
      await startSession(body.discordUserId);
      return NextResponse.json({ ok: true });
    }
    if (body.operation === "SETTLE") {
      if (body.keepActive !== undefined && typeof body.keepActive !== "boolean") return badRequest("keepActive is invalid.");
      const result = await settleSession(body.discordUserId, body.keepActive ?? false);
      return NextResponse.json({ ok: true, ...result });
    }
    return badRequest("Unsupported operation.");
  } catch (error) {
    console.warn("[Voice] Persistence unavailable", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Voice operation temporarily unavailable." }, { status: 503 });
  }
}
