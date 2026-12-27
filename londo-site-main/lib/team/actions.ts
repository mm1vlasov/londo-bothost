"use server";
import {grant} from "./grant";
import {getCurrentUser} from "../auth/session";
import {prisma} from "../db/prisma";
import {getDiscordMemberRoleIds, DiscordIntegrationError} from "../discord/client";
import {actions, eligibility,kindOf,questions,type Kind} from "./rules";
import {reviewKinds} from "./access";
import {canAccessAdminPanel} from "../permissions/rbac";
import {channelConfig,dispatch,cleanup} from "./delivery";
import {revalidatePath} from "next/cache";
import {Prisma} from "@prisma/client";

async function candidate(kind:Kind,id:string){
  const error=eligibility(kind,await getDiscordMemberRoleIds(id));
  if(error) throw Error(error);
}
export async function processTeamForm(form:FormData){
  const user=await getCurrentUser();
  if(!user) return {error:"Войдите в аккаунт заново."};
  const kind=kindOf(form.get("kind"));
  const next=String(form.get("action"));
  const messages:Record<string,string>={NEW:"Заявка отправлена",REVIEW:"Заявка закреплена за вами",CALL:"Каналы обзвона созданы",APPROVED:"Заявка одобрена, роль выдана",REJECTED:"Заявка отклонена",DELETE:"Заявка удалена"};
  let message=messages[next];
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
      if(next==="DELETE"){
        if(!canAccessAdminPanel(user.effectiveAccess) || !user.pinVerified) throw Error("Нет прав на удаление.");
        const row=await prisma.teamApplication.findUnique({where:{id},include:{events:true}});
        if(!row || row.kind!==kind || row.updatedAt.toISOString()!==form.get("version") ||
           !["APPROVED","REJECTED"].includes(row.status) || row.events.some(e=>!e.sent))
          throw Error("Можно удалить только завершённую заявку. Обновите страницу.");
        await cleanup(row);
        await prisma.$transaction(async tx=>{
          await tx.teamEvent.deleteMany({where:{applicationId:id}});
          await tx.teamApplication.delete({where:{id,kind,status:row.status}});
          await tx.auditLog.create({data:{actorId:user.id,action:"APPLICATION_DELETED",targetType:"TeamApplication",targetId:id,metadata:{kind}}});
        });
        revalidatePath("/memphis/team");
        return {message};
      }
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
    await dispatch(app.id).catch(()=>{
      message="Статус сохранён. Бот повторит операцию в Discord.";
    });
    revalidatePath("/memphis/team");
    revalidatePath("/promotions/apply");
    return {message};
  } catch(e){
    const error=e instanceof Prisma.PrismaClientKnownRequestError && e.code==="P2002"?"Заявка уже отправлена.":
      e instanceof DiscordIntegrationError?"Discord недоступен. Проверьте права бота.":
      e instanceof Error && e.constructor===Error && /^[А-ЯЁ]/.test(e.message)?e.message:"Не удалось выполнить действие. Повторите позже.";
    return {error};
  }
}
