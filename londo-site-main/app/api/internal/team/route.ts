import type { NextRequest } from "next/server";
import { botAuthorized, noStore, unauthorized } from "@/lib/giveaways/internal";
import { prisma } from "@/lib/db/prisma";
import { dispatch } from "@/lib/team/delivery";
export async function POST(request:NextRequest){
  if(!botAuthorized(request)) return unauthorized();
  const pending=await prisma.teamEvent.findMany({where:{nextAttempt:{lte:new Date()}},orderBy:{nextAttempt:"asc"},take:5});
  for(const event of pending) await dispatch(event.applicationId).catch(()=>console.warn("[TEAM] Discord retry pending",event.id));
  return noStore({ok:true});
}
