import { cookies } from "next/headers";
import { hashSessionToken, SESSION_COOKIE } from "@/lib/auth/discord";
import { CheckError, discordGet } from "@/lib/discord-checks/discord-api";
import { seal, unseal } from "@/lib/discord-checks/crypto";
import { londoGuildId } from "@/lib/discord-checks/policy";
import { shopBot } from "@/lib/shop/bot";

export const MEMBERSHIP_COOKIE = "londo_apply_member";
export const MEMBERSHIP_SCOPES = "identify guilds.members.read";
type Grant = { purpose: "apply-membership"; discordId: string; sessionHash: string; guildId: string; expires: number; token: string };
export type Membership = "MEMBER" | "NOT_MEMBER" | "UNAVAILABLE" | "AUTHORIZE" | "GUILD_NOT_CONFIGURED" | "GUILD_UNREACHABLE";

export function applicationGuild() {
  const guild = londoGuildId();
  return /^\d{17,20}$/.test(guild) ? guild : null;
}

export function createMembershipGrant(discordId: string, sessionHash: string, guildId: string, token: string, expiresIn: number) {
  const maxAge = Math.min(3600, Math.floor(expiresIn));
  const value = seal({ purpose: "apply-membership", discordId, sessionHash, guildId, token, expires: Date.now() + maxAge * 1000 } satisfies Grant);
  return { value, maxAge };
}

export function readMembershipGrant(value: string | undefined, sessionHash: string, discordId: string, guildId: string) {
  if (!value) return null;
  try {
    const grant = unseal<Grant>(value);
    if (grant.purpose === "apply-membership" && grant.sessionHash === sessionHash && grant.discordId === discordId &&
        grant.guildId === guildId && grant.expires > Date.now() && typeof grant.token === "string") return grant.token;
  } catch { /* The applicant can authorize again after a key rotation. */ }
  return null;
}

export async function currentDiscordMembership(token: string, guildId: string, discordId: string, transport: typeof fetch = fetch): Promise<Membership> {
  try {
    const member = await discordGet(`/users/@me/guilds/${guildId}/member`, token, transport) as { user?: { id?: string }; roles?: unknown };
    return Array.isArray(member?.roles) && (!member.user || member.user.id === discordId) ? "MEMBER" : "UNAVAILABLE";
  } catch (e) {
    if (e instanceof CheckError) {
      if (e.httpStatus === 401) return "AUTHORIZE";
      if (e.httpStatus === 404 && e.discordCode === 10007) return "NOT_MEMBER";
      if ((e.httpStatus === 404 && e.discordCode === 10004) || (e.httpStatus === 403 && e.discordCode === 50001)) return "GUILD_UNREACHABLE";
    }
    return "UNAVAILABLE";
  }
}

export async function membership(discordId: string): Promise<Membership> {
  if (process.env.FAMQ_APPLICATION_MEMBERSHIP === "oauth") {
    const guild = applicationGuild();
    if (!guild) return "GUILD_NOT_CONFIGURED";
    const jar = await cookies();
    const session = jar.get(SESSION_COOKIE)?.value;
    const token = session && readMembershipGrant(jar.get(MEMBERSHIP_COOKIE)?.value, hashSessionToken(session), discordId, guild);
    return token ? currentDiscordMembership(token, guild, discordId) : "AUTHORIZE";
  }
  try {
    const result = await shopBot<{ status: string }>("/internal/discord/applications/member", { discordId });
    return result.status === "MEMBER" || result.status === "NOT_MEMBER" ? result.status : "UNAVAILABLE";
  } catch { return "UNAVAILABLE"; }
}
