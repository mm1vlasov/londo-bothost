import type { NextRequest } from "next/server";
import { giveawayWorkPage } from "@/lib/giveaways/data";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";

export async function GET(request: NextRequest) {
  if (!botAuthorized(request)) return unauthorized();
  const after = request.nextUrl.searchParams.get("after");
  if (after !== null && !/^[a-zA-Z0-9_-]{1,64}$/.test(after)) return noStore({ code: "INVALID_REQUEST" }, 400);
  return noStore(await giveawayWorkPage(after));
}
