import { randomUUID } from "node:crypto";
import type { Family, FamilyApplication, Prisma, PrismaClient } from "@prisma/client";

export const ACCEPTANCE_LOCK_PREFIX = "accept:";
export const INTERVIEW_LOCK_PREFIX = "start-call:";
export const APPLICATION_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
export type ReviewDatabase = Pick<PrismaClient, "familyApplication"> & {
  $transaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
};
type Changes = Partial<Pick<FamilyApplication, "discordTextChannelId" | "discordVoiceChannelId" | "callStartedAt" | "completedAt" | "claimedAt" | "claimedByUserId">>;
type Confirmation = { status: "confirmed"; changes: Changes } | { status: "not-started" | "pending"; message: string };
export type ReviewResult =
  | { status: "completed"; application: FamilyApplication }
  | { status: "already-completed" }
  | { status: "unavailable" }
  | { status: "pending"; message?: string }
  | { status: "not-started"; message: string };
const operations = {
  accept: { from: "CALL", to: "ACCEPTED", prefix: ACCEPTANCE_LOCK_PREFIX, action: "APPLICATION_ACCEPTED" },
  interview: { from: "NEW", to: "CALL", prefix: INTERVIEW_LOCK_PREFIX, action: "APPLICATION_CALL_STARTED" },
} as const;

export async function completeReviewOperation(kind: keyof typeof operations, id: string, family: Family, reviewerId: string,
  perform: (application: FamilyApplication) => Promise<Confirmation>, db: ReviewDatabase): Promise<ReviewResult> {
  const op = operations[kind];
  const application = await db.familyApplication.findUnique({ where: { id, family } });
  if (application?.status === op.to && application.reviewedByUserId === reviewerId) return { status: "already-completed" };
  if (application?.status !== op.from || application.claimedByUserId !== reviewerId) return { status: "unavailable" };

  const previous = application.operationLock;
  const resuming = previous?.startsWith(op.prefix) ?? false;
  if (!resuming && (previous?.startsWith(INTERVIEW_LOCK_PREFIX) || previous?.startsWith(ACCEPTANCE_LOCK_PREFIX))) return { status: "unavailable" };
  const token = op.prefix + randomUUID();
  const now = new Date();
  const claimed = await db.familyApplication.updateMany({
    where: { id, family, status: op.from, claimedByUserId: reviewerId, operationLock: previous, OR: [
      { operationLock: null }, { operationLockedAt: { lt: new Date(now.getTime() - APPLICATION_LOCK_TIMEOUT_MS) } },
      ...(resuming ? [{ operationLockedAt: null }] : []),
    ] },
    data: { operationLock: token, operationLockedAt: now },
  });
  if (!claimed.count) return { status: "unavailable" };

  let preflight: string | undefined;
  let detail: string | undefined;
  try {
    const locked = await db.familyApplication.findUniqueOrThrow({ where: { id, operationLock: token } });
    const result = await perform(locked);
    if (result.status !== "confirmed") {
      detail = result.message;
      if (result.status === "not-started") preflight = result.message;
    } else {
      const values = { ...result.changes, status: op.to, reviewedByUserId: reviewerId, operationLock: null, operationLockedAt: null };
      const saved = await db.$transaction(async tx => {
        const updated = await tx.familyApplication.updateMany({
          where: { id, family, status: op.from, claimedByUserId: reviewerId, operationLock: token }, data: values,
        });
        if (!updated.count) return false;
        await tx.auditLog.create({ data: { action: op.action, actorId: reviewerId, metadata: { family }, targetId: id, targetType: "FamilyApplication" } });
        return true;
      });
      if (saved) return { status: "completed", application: { ...locked, ...values } };
    }
  } catch (error) {
    console.warn(`[Applications] ${kind} ${id} needs confirmation (${error instanceof Error ? error.name : "unknown"}).`);
  }

  // Keep intent after an uncertain Discord or database outcome. Only the lease is released for retry.
  const discard = !resuming && preflight !== undefined;
  try {
    const released = await db.familyApplication.updateMany({
      where: { id, operationLock: token }, data: { operationLockedAt: null, ...(discard && { operationLock: null }) },
    });
    if (discard && released.count && preflight !== undefined) return { status: "not-started", message: preflight };
  } catch { console.warn(`[Applications] Could not release lease for ${id}.`); }
  return { status: "pending", message: detail };
}
