import type { NextRequest } from "next/server";
import { changeParticipation } from "@/lib/giveaways/data";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { isDiscordSnowflake } from "@/lib/giveaways/validation";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!botAuthorized(request)) return unauthorized();
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !isDiscordSnowflake(body?.discordUserId)
      || !isDiscordSnowflake(body.familyRoles?.fam) || !isDiscordSnowflake(body.familyRoles?.memphis)
      || !Array.isArray(body.roleIds) || body.roleIds.length > 256 || !body.roleIds.every(isDiscordSnowflake)) {
    return noStore({ code: "INVALID_REQUEST" }, 400);
  }
  const result = await changeParticipation(id, body.discordUserId, true, { familyRoles: body.familyRoles, roleIds: body.roleIds });
  return noStore(result, result.ok ? 200 : 409);
}
