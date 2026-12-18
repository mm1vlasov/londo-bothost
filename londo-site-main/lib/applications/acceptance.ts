import type { Family, FamilyApplication } from "@prisma/client";
import { prisma } from "../db/prisma";
import { ACCEPTANCE_LOCK_PREFIX, completeReviewOperation, type ReviewDatabase } from "./review-operation";

export { ACCEPTANCE_LOCK_PREFIX, APPLICATION_LOCK_TIMEOUT_MS } from "./review-operation";
export function isApplicationAcceptancePending(operationLock: string | null): boolean {
  return operationLock?.startsWith(ACCEPTANCE_LOCK_PREFIX) ?? false;
}

export async function completeApplicationAcceptance(id: string, family: Family, reviewerId: string,
  applyDiscord: (application: FamilyApplication) => Promise<{ status: "confirmed" } | { status: "not-started"; message: string }>,
  db: ReviewDatabase = prisma) {
  const result = await completeReviewOperation("accept", id, family, reviewerId, async application => {
    const response = await applyDiscord(application);
    if (response.status === "not-started") return response;
    return { status: "confirmed", changes: { completedAt: new Date(), claimedByUserId: null, claimedAt: null } };
  }, db);
  if (result.status === "completed") return { status: "accepted", application: result.application } as const;
  if (result.status === "already-completed") return { status: "already-accepted" } as const;
  return result;
}
