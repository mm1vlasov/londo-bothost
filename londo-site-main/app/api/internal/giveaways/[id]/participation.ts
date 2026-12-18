import type { NextRequest } from "next/server";
import { changeParticipation } from "@/lib/giveaways/data";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { isDiscordSnowflake } from "@/lib/giveaways/validation";

type Context = { params: Promise<{ id: string }> };

export async function participation(request: NextRequest, { params }: Context, join: boolean) {
  if (!botAuthorized(request)) return unauthorized();
  const body = await request.json().catch(() => null);
  if (!isDiscordSnowflake(body?.discordUserId)) return noStore({ ok: false, code: "INVALID_REQUEST" }, 400);
  const result = await changeParticipation((await params).id, body.discordUserId, join);
  return noStore(result, result.ok ? 200 : 409);
}
