import { configuredPublicOrigin } from "@/lib/http/origin";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { SESSION_COOKIE, hashSessionToken } from "@/lib/auth/discord";
import { applicationGuild, createMembershipGrant, MEMBERSHIP_COOKIE, MEMBERSHIP_SCOPES } from "@/lib/applications/membership";
import { prisma } from "@/lib/db/prisma";
import { seal, unseal } from "./crypto";
import { tokenRequest, discordGet } from "./discord-api";
import { CHECK_SCOPES, RETENTION_MS } from "./policy";
import { requireConsentConfiguration } from "./oauth-config";

type Purpose = "check" | "membership";
const stateCookie = { check: "londo_discord_check_oauth", membership: "londo_apply_member_oauth" };
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 600 };
type State = { nonce: string; userId: string; discordId: string; sessionHash: string; expires: number; callback: string; guildId?: string };

export async function startCheckConsent(origin: string, purpose: Purpose = "check") {
  const user = await getCurrentUser();
  const jar = await cookies();
  const session = jar.get(SESSION_COOKIE)?.value;
  if (!user || !session) throw Error("Необходимо войти через Discord.");
  requireConsentConfiguration(process.env);
  const guildId = purpose === "membership" ? applicationGuild() : undefined;
  if (purpose === "membership" && (!guildId || process.env.FAMQ_APPLICATION_MEMBERSHIP !== "oauth")) throw Error("Проверьте настройки сервера для заявок.");
  const callback = new URL("/api/auth/discord/callback", process.env.NEXT_PUBLIC_APP_URL || origin).href;
  const state: State = { nonce: purpose + "." + randomBytes(32).toString("base64url"), userId: user.id, discordId: user.discordId,
    sessionHash: hashSessionToken(session), expires: Date.now() + 600000, callback, guildId: guildId ?? undefined };
  jar.set(stateCookie[purpose], seal(state), cookieOptions);
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID!, redirect_uri: callback, response_type: "code",
    scope: purpose === "membership" ? MEMBERSHIP_SCOPES : CHECK_SCOPES, state: state.nonce, prompt: "consent" }).toString();
  return url.href;
}

export async function finishCheckConsent(request: NextRequest, purpose: Purpose = "check") {
  const response = (status: string) => {
    const key = purpose === "membership" ? "membership" : "consent";
    const result = NextResponse.redirect(new URL(`/apply?${key}=${status}`, configuredPublicOrigin(request)));
    result.cookies.set(stateCookie[purpose], "", { ...cookieOptions, maxAge: 0 });
    return result;
  };
  try {
    const encrypted = request.cookies.get(stateCookie[purpose])?.value;
    const nonce = request.nextUrl.searchParams.get("state");
    if (!encrypted || !nonce) return response("invalid");
    const state = unseal<State>(encrypted);
    const received = Buffer.from(nonce), expected = Buffer.from(state.nonce);
    if (!state.nonce.startsWith(purpose + ".") || state.expires <= Date.now() || received.length !== expected.length || !timingSafeEqual(received, expected)) return response("invalid");
    if (purpose === "membership" && (process.env.FAMQ_APPLICATION_MEMBERSHIP !== "oauth" || !state.guildId || state.guildId !== applicationGuild())) return response("invalid");
    const user = await getCurrentUser();
    const session = request.cookies.get(SESSION_COOKIE)?.value;
    if (!user || !session || user.id !== state.userId || user.discordId !== state.discordId || hashSessionToken(session) !== state.sessionHash) return response("account_changed");
    if (request.nextUrl.searchParams.has("error")) return response("declined");
    const code = request.nextUrl.searchParams.get("code");
    if (!code) return response("invalid");
    const tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: state.callback });
    const scopes = purpose === "membership" ? MEMBERSHIP_SCOPES : CHECK_SCOPES;
    if (!scopes.split(" ").every(scope => tokens.scope.split(" ").includes(scope))) return response("missing_scopes");
    const identity = await discordGet("/users/@me", tokens.access_token) as { id?: string };
    if (identity.id !== user.discordId) return response("account_changed");

    if (purpose === "membership" && state.guildId) {
      const grant = createMembershipGrant(user.discordId, state.sessionHash, state.guildId, tokens.access_token, tokens.expires_in);
      const result = response("connected");
      result.cookies.set(MEMBERSHIP_COOKIE, grant.value, { ...cookieOptions, path: "/api/apply", maxAge: grant.maxAge });
      return result;
    }
    const now = new Date();
    const data = { discordId: user.discordId, scopes: tokens.scope, consentedAt: now, revokedAt: null, credentials: seal(tokens),
      tokenExpiresAt: new Date(now.getTime() + tokens.expires_in * 1000), expiresAt: new Date(now.getTime() + RETENTION_MS) };
    await prisma.discordOAuthConsent.upsert({ where: { userId: user.id }, create: { ...data, userId: user.id }, update: data });
    return response("granted");
  } catch { return response("unavailable"); }
}
