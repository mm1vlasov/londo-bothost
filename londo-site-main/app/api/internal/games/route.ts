import type { NextRequest } from "next/server";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { parseBet, playBet } from "@/lib/economy/games";

export async function POST(request:NextRequest) {
  if(!botAuthorized(request)) return unauthorized();
  const bet=parseBet(await request.json().catch(()=>null));
  if(!bet) return noStore({error:"Проверьте параметры ставки."},400);
  const result=await playBet(bet);
  return noStore(result,"error" in result ? 409 : 200);
}
