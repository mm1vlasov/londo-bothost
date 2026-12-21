import type { SessionUser } from "../auth/session";
import { canUseFeature, meetsAccess } from "../permissions/features";

export function canManageAfk(user: Pick<SessionUser, "effectiveAccess" | "pinVerified" | "familyAccess"> | null, family: string) {
  if (!user || family !== "MEMPHIS") return false;
  return user.effectiveAccess === "FULL_ACCESS" || (user.pinVerified === true &&
    canUseFeature(user.effectiveAccess, "vacationReview") && meetsAccess(user.familyAccess?.MEMPHIS ?? "USER", "RECRUIT"));
}
