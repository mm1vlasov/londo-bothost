"use server";
import {grant} from "./grant";
import {getCurrentUser} from "../auth/session";
import {prisma} from "../db/prisma";
import {getDiscordMemberRoleIds, DiscordIntegrationError} from "../discord/client";
import {actions, eligibility,kindOf,questions,type Kind} from "./rules";
import {reviewKinds} from "./access";
import {channelConfig,dispatch} from "./delivery";
import {redirect} from "next/navigation";
import {Prisma} from "@prisma/client";

async function candidate(kind:Kind,id:string){
  const error=eligibility(kind,await getDiscordMemberRoleIds(id));
  if(error) throw Error(error);
}
export async function processTeamForm(form:FormData){
  const user=await getCurrentUser();
  if(!user) redirect("/");
  const kind=kindOf(form.get("kind"));
  const next=String(form.get("action"));
  const path=next==="NEW"?"/promotions/apply":"/memphis/team";
  const url=path+"?kind="+kind;
  let result="";
  try {
    const actor=user.discordId;
    const event={status:next,actor};
    let app;
    if(next==="NEW"){
      channelConfig(kind);
      const answers=questions[kind].map((_,i)=>String(form.get("answer"+i)??"").trim());
      if(answers.some(a=>!a || a.length>600)) throw Error("Заполните все поля, до 600 символов каждое.");
      await candidate(kind,actor);
      app=await prisma.teamApplication.create({data:{discordId:actor,name:user.displayName,kind,answers,events:{create:event}}});
    } else {
      if(!(await reviewKinds(user)).includes(kind)) throw Error("Нет доступа.");
      const id=String(form.get("id"));
      const reason=String(form.get("reason")??"").trim();
      if(next==="REJECTED" && (!reason || reason.length>500)) throw Error("Укажите причину отказа до 500 символов.");
      app=await prisma.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM team_applications WHERE id=${id} FOR UPDATE`;
        const row=await tx.teamApplication.findUnique({where:{id},include:{events:true}});
        if(!row || row.kind!==kind || row.discordId===actor || (row.reviewer && row.reviewer!==actor) ||
          !actions(kind,row.status).includes(next) || row.events.some(e=>!e.sent))
          throw Error("Действие недоступно. Обновите страницу.");
        if(next==="APPROVED") await grant(kind,row.discordId);
        return tx.teamApplication.update({where:{id},data:{status:next,reviewer:actor,
          reason:next==="REJECTED"?reason:null,events:{create:event}}});
      },{timeout:25000});
    }
    await dispatch(app.id).catch(()=>console.warn("[TEAM] Delivery queued"));
  } catch(e){
    result=e instanceof Prisma.PrismaClientKnownRequestError && e.code==="P2002"?"Заявка уже отправлена.":
      e instanceof DiscordIntegrationError?"Discord недоступен. Проверьте права бота.":
      e instanceof Error && e.constructor===Error && /^[А-ЯЁ]/.test(e.message)?e.message:"Не удалось выполнить действие. Повторите позже.";
  }
  redirect(url+(result?"&error="+encodeURIComponent(result):""));
}
