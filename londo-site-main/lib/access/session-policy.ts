import {resolveFamqFamilies} from "./famq";
import { rankConfigurationError } from "../rank-appearance/catalog";
import type { UserRole } from "@/lib/permissions/rbac";
import { emptyScopes, type Scopes } from "./policy";
export const STAFF_PIN_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export const STAFF_ROLES_MAX_AGE_MS = 20 * 60 * 1000;

export function sessionStaffState(session: {
  staffPinVerifiedAt: Date | null; staffPinCredentialVersion: number | null;
  user: { accessSnapshot?: {roleIds?:unknown; observedAt?:Date} | null; role: UserRole; staffAccessGrants: ({ role: UserRole } & Scopes)[]; staffAccessCredential: { pinSetAt: Date | null; credentialVersion: number } | null };
}, fullAccess: boolean, now = Date.now()) {
  const famqFamilies=resolveFamqFamilies(session.user.accessSnapshot?.roleIds);
  const grant = session.user.staffAccessGrants[0];
  const credential = session.user.staffAccessCredential;
  const approvedRole = session.user.role === "CURATOR" ? "CURATOR" : grant?.memphisRole ?? "USER";
  const pinConfigured = Boolean(credential?.pinSetAt);
  const pinAge = session.staffPinVerifiedAt ? now - session.staffPinVerifiedAt.getTime() : Infinity;
  const pinVerified = fullAccess || Boolean(grant && credential?.pinSetAt && pinAge >= 0 && pinAge < STAFF_PIN_MAX_AGE_MS && session.staffPinCredentialVersion === credential.credentialVersion);
  const observedAt = session.user.accessSnapshot?.observedAt;
  const rolesAge = observedAt ? now - observedAt.getTime() : Infinity;
  const staffAuthorized = !rankConfigurationError && pinVerified && rolesAge >= -60_000 && rolesAge < STAFF_ROLES_MAX_AGE_MS;
  return { famqFamilies: famqFamilies.filter(family => family === "MEMPHIS"), baseFamilyAccess: {MEMPHIS: famqFamilies.includes("MEMPHIS") ? "FAMQ" as const : "USER" as const, PHOENIX: "USER" as const}, approvedRole, pinConfigured, pinVerified, pinRequired: !fullAccess && approvedRole !== "USER" && !pinVerified,
    role: fullAccess ? session.user.role : staffAuthorized ? approvedRole : "USER" as UserRole,
    familyAccess: (fullAccess || staffAuthorized) && grant ? { MEMPHIS: approvedRole, PHOENIX: "USER" as const } : { MEMPHIS: emptyScopes.memphisRole, PHOENIX: "USER" as const } };
}
