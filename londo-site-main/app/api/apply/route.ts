import { londoGuildId } from "@/lib/discord-checks/policy";
import { ApplicationInputError } from "@/lib/applications/intake";
import { membership } from "@/lib/applications/membership";
import { submitOnSite, SubmissionError } from "@/lib/applications/submission";
import { configuredPublicOrigin } from "@/lib/http/origin";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { loadApplicationRoles, revokeConsent, checkView, runCheck, requireWatchlistManager, saveWatchlist } from "@/lib/discord-checks/service";
import { startCheckConsent } from "@/lib/discord-checks/oauth";

import { ConsentConfigurationError } from "@/lib/discord-checks/oauth-config";

const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:NextRequest){
 const user=await getCurrentUser();if(!user)return json({error:"Необходима авторизация."},401);
 try{
  const body=await request.json();
  switch(body.operation){
   case "MEMBERSHIP": {
     const status = await membership(user.discordId);
     if (status === "AUTHORIZE") return json({ status, url: await startCheckConsent(configuredPublicOrigin(request), "membership") });
     return json({ status });
   }
   case "SUBMIT": {
     try {
       return json(await submitOnSite(user, body.family, body.answers, body.submissionKey));
     } catch (error) {
       if (error instanceof SubmissionError) return json({ error: error.message, code: error.code }, error.status);
       if (error instanceof ApplicationInputError) return json({ error: error.message }, 400);
       console.error("[Applications] Submission unavailable", error instanceof Error ? error.name : "unknown");
       return json({ error: "Сайт временно не может подтвердить отправку. Попробуй отправить анкету ещё раз." }, 503);
     }
   }
   case "CONSENT":return json({url:await startCheckConsent(configuredPublicOrigin(request))});
   case "REVOKE":await revokeConsent(user);return json({ok:true});
   case "CHECK":return json(await runCheck(user,String(body.applicationId??"")));
   case "ROLES":return json(await loadApplicationRoles(user,String(body.applicationId??""),body.guildId));
   case "WATCHLIST_ROLES":return json(await loadApplicationRoles(user,String(body.applicationId??""),null,true));
   case "RESULT":return json(await checkView(user,String(body.applicationId??"")));
   case "WATCHLIST":requireWatchlistManager(user);return json(await prisma.discordGuildWatchlist.findMany({orderBy:{createdAt:"desc"}}));
   case "WATCHLIST_SAVE":return json(await saveWatchlist(user,body.id??null,body.value));
   case "WATCHLIST_DELETE":return json(await saveWatchlist(user,body.id,null,true));
   default:return json({error:"Неизвестная операция."},400);
  }
 }catch(e){if(e instanceof ConsentConfigurationError)return json({error:e.message,code:e.code},503);const message=e instanceof Error?e.message:"";return json({error:/prisma|constraint|invocation|connect|Invalid|Unique/i.test(message)?"Операция не выполнена. Проверьте данные; Guild ID не должен повторяться.":message||"Операция не выполнена."},400);}
}
export async function GET(){
 const user=await getCurrentUser();if(!user)return json({error:"Необходима авторизация."},401);
 const [applications,consent]=await Promise.all([
  prisma.familyApplication.findMany({where:{discordUserId:user.discordId},select:{id:true,family:true,createdAt:true,answers:true,status:true,rejectionReason:true,discordTextChannelId:true,discordVoiceChannelId:true},orderBy:{createdAt:"desc"}}),
  prisma.discordOAuthConsent.findUnique({where:{userId:user.id},select:{consentedAt:true,revokedAt:true,expiresAt:true,scopes:true}}),
 ]);
 const guildId = londoGuildId();
 const channelLink = (id: string | null) => id && /^\d{17,20}$/.test(guildId) && /^\d{17,20}$/.test(id) ? `https://discord.com/channels/${guildId}/${id}` : null;
 const own = applications.map(({ discordTextChannelId, discordVoiceChannelId, rejectionReason, ...application }) => ({
   ...application,
   ...(application.status === "CALL" && { textUrl: channelLink(discordTextChannelId), voiceUrl: channelLink(discordVoiceChannelId) }),
   ...(application.status === "REJECTED" && { rejectionReason }),
 }));
 return json({applications:own,needsRoleConsent:!!consent&&!consent.revokedAt&&consent.expiresAt>new Date()&&!consent.scopes.split(" ").includes("guilds.members.read"),consent:consent&&!consent.revokedAt&&consent.expiresAt>new Date()?"GRANTED":consent?"REVOKED":"NOT_GRANTED"});
}
