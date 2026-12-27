import type {TeamApplication} from "@prisma/client";
import {prisma} from "../db/prisma";
import {discordApi} from "../discord/client";
import {developerId,kindOf,labels,questions,reviewerId,title,type Kind} from "./rules";

export function channelConfig(kind:Kind){
  const category=(kind==="recruit"?process.env.RECRUIT_APPLICATION_CATEGORY_ID:process.env.MEDIA_APPLICATION_CATEGORY_ID)?.trim()
    || process.env.APPLICATION_CALL_CATEGORY_ID?.trim() || process.env.MEMPHIS_APPLICATION_CATEGORY_ID?.trim();
  const guild=process.env.DISCORD_GUILD_ID?.trim();
  const reviewer=reviewerId(kind);
  if(!category || !guild || ![category,guild,reviewer,developerId()].every(id=>/^\d{17,20}$/.test(id)) || reviewer===guild || developerId()===guild)
    throw Error("Не настроена категория или роль проверяющего.");
  return {category,guild,reviewer};
}
type Channel={id:string;name:string;type:number;parent_id:string;permission_overwrites?:{id:string;type:number}[]};
const post=(body:unknown)=>({method:"POST",body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
async function room(row:TeamApplication,voice:boolean){
  const kind=kindOf(row.kind);
  const {category,guild,reviewer}=channelConfig(kind);
  const bot=await discordApi<{id:string}>("/users/@me");
  const name=(voice?"call-":"")+kind+"-"+row.id;
  const endpoint="/guilds/"+guild+"/channels";
  const channels=await discordApi<Channel[]>(endpoint);
  if(!channels.some(c=>c.id===category && c.type===4)) throw Error("Invalid team category");
  const type=voice?2:0;
  const allow=String(voice?1024|1048576|2097152:1024|2048|65536);
  const permission_overwrites=[
    {id:guild,type:0,deny:"1024"},
    ...Array.from(new Set([reviewer,developerId()])).map(id=>({id,type:0,allow})),
    {id:row.discordId,type:1,allow},{id:bot.id,type:1,allow:String(Number(allow)|16|16384)}
  ];
  const existing=channels.find(c=>c.parent_id===category && c.type===type && c.name===name && c.permission_overwrites?.some(o=>o.id===bot.id && o.type===1));
  const data={name,type,parent_id:category,permission_overwrites};
  const channel=existing
    ? await discordApi<Channel>("/channels/"+existing.id,{...post({permission_overwrites}),method:"PATCH"})
    : await discordApi<Channel>(endpoint,post(data));
  await prisma.teamApplication.update({where:{id:row.id},data:voice?{voice:channel.id}:{chat:channel.id}});
  return channel.id;
}
async function cleanup(row:TeamApplication){
  const guild=process.env.DISCORD_GUILD_ID;
  const channels=await discordApi<Channel[]>("/guilds/"+guild+"/channels");
  for(const id of [row.voice,row.chat]){
    if(id && channels.some(c=>c.id===id && c.name===(id===row.voice?"call-":"")+row.kind+"-"+row.id))
      await discordApi("/channels/"+id,{method:"DELETE"});
  }
  await prisma.teamApplication.update({where:{id:row.id},data:{chat:null,voice:null}});
}
export async function dispatch(applicationId:string){
  const event=await prisma.teamEvent.findFirst({where:{applicationId,nextAttempt:{lte:new Date()}},include:{application:true},orderBy:{createdAt:"asc"}});
  if(!event) return;
  const lock=await prisma.teamEvent.updateMany({where:{id:event.id,nextAttempt:{lte:new Date()}},data:{nextAttempt:new Date(Date.now()+120000)}});
  if(!lock.count) return;
  const row=event.application;
  const kind=kindOf(row.kind);
  if(event.sent){
    await cleanup(row);
    await prisma.teamEvent.update({where:{id:event.id},data:{nextAttempt:null}});
    return;
  }
  const chat=row.chat || await room(row,false);
  const voice=event.status==="CALL" ? row.voice || await room(row,true) : null;
  const closed=["APPROVED","REJECTED"].includes(event.status);
  const embed={
    title:title[kind]+" · "+labels[event.status],color:0xe6b77a,
    description:[`Кандидат <@${row.discordId}>`,row.reviewer && `Рассматривает <@${row.reviewer}>`,
      voice && `Присоединитесь к обзвону <#${voice}>`,row.reason && "Причина: "+row.reason,
      closed && "Каналы закроются через 10 минут."].filter(Boolean).join("\n"),
    fields:(event.status==="NEW" || voice)?questions[kind].map((name,i)=>({name,value:row.answers[i]})):[],
    footer:{text:"LONDO · "+row.id},timestamp:event.createdAt.toISOString()
  };
  const send=(id:string,dm=false)=>discordApi("/channels/"+id+"/messages",post({
    embeds:[dm?{...embed,description:embed.description+"\nЧат заявки <#"+chat+">",fields:[]}:embed],
    content:!dm && voice ? `<@${row.discordId}>, привет! Заявку рассматривает <@${row.reviewer}>. Здесь можно переписываться, а для разговора открыт <#${voice}>.` : undefined,
    allowed_mentions:{parse:[],users:!dm && voice?[row.discordId]:[]},nonce:(dm?"d":"c")+event.id.slice(-23),enforce_nonce:true
  }));
  await send(chat);
  let dmFailed=false;
  try{
    const dm=await discordApi<{id:string}>("/users/@me/channels",post({recipient_id:row.discordId}));
    await send(dm.id,true);
  }catch{dmFailed=true;}
  await prisma.teamEvent.update({where:{id:event.id},data:{sent:true,dmFailed,nextAttempt:closed?new Date(Date.now()+600000):null}});
}
