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
type Channel={id:string;name:string;type:number;parent_id:string;topic?:string;permission_overwrites?:{id:string;type:number}[]};
const post=(body:unknown)=>({method:"POST",body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
export function channelName(kind:Kind,username:string,id:string){
  const slug=username.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu,"-").replace(/^-+|-+$/g,"");
  return kind+"-"+(slug || id).slice(0,80);
}
async function interview(row:TeamApplication){
  const kind=kindOf(row.kind);
  const {category,guild,reviewer}=channelConfig(kind);
  const endpoint="/guilds/"+guild+"/channels";
  const [bot,member,channels]=await Promise.all([
    discordApi<{id:string}>("/users/@me"),
    discordApi<{user:{username:string}}>("/guilds/"+guild+"/members/"+row.discordId),
    discordApi<Channel[]>(endpoint)
  ]);
  if(!channels.some(c=>c.id===category && c.type===4)) throw Error("Invalid team category");
  const name=channelName(kind,member.user.username,row.discordId);
  const topic="londo-team:"+row.id;
  async function room(voice:boolean){
  const type=voice?2:0;
  const allow=String(voice?1024|1048576|2097152:1024|2048|65536);
  const permission_overwrites=[
    {id:guild,type:0,deny:"1024"},
    ...Array.from(new Set([reviewer,developerId()])).map(id=>({id,type:0,allow})),
    {id:row.discordId,type:1,allow},{id:bot.id,type:1,allow:String(Number(allow)|16|16384)}
  ];
  const saved=voice?row.voice:row.chat;
  const existing=channels.find(c=>c.type===type && (c.id===saved ||
    (!voice && c.topic===topic && c.parent_id===category && c.permission_overwrites?.some(o=>o.id===bot.id && o.type===1))));
  const data={name,parent_id:category,permission_overwrites,...(!voice?{topic}:{})};
  const channel=existing
    ? await discordApi<Channel>("/channels/"+existing.id,{...post(data),method:"PATCH"})
    : await discordApi<Channel>(endpoint,post({...data,type}));
  await prisma.teamApplication.update({where:{id:row.id},data:voice?{voice:channel.id}:{chat:channel.id}});
  return channel.id;
  }
  const chat=await room(false);
  const voice=await room(true);
  return {chat,voice};
}

// Only IDs persisted by this application, checked against the configured guild and channel type.
export async function cleanup(row:TeamApplication){
  if(!row.chat && !row.voice) return;
  const guild=process.env.DISCORD_GUILD_ID?.trim();
  if(!guild) throw Error("Missing guild");
  const channels=await discordApi<Channel[]>("/guilds/"+guild+"/channels");
  for(const id of [row.voice,row.chat]){
    if(!id) continue;
    const channel=channels.find(c=>c.id===id);
    if(!channel) continue;
    if(channel.type!==(id===row.voice?2:0)) throw Error("Unexpected channel type");
    await discordApi("/channels/"+id,{method:"DELETE",signal:AbortSignal.timeout(8000)});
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
  const closed=["APPROVED","REJECTED"].includes(event.status);
  if(!event.sent){
    const rooms=event.status==="CALL"?await interview(row):null;
    const embed={
      title:title[kind]+" · "+labels[event.status],
      color:event.status==="REJECTED"?0xef4444:event.status==="APPROVED"?0x22c55e:0x2dd4bf,
      description:[`Кандидат <@${row.discordId}>`,row.reviewer && `Рассматривает <@${row.reviewer}>`,
        rooms && `Чат <#${rooms.chat}> · Обзвон <#${rooms.voice}>`,row.reason && "Причина: "+row.reason
      ].filter(Boolean).join("\n"),
      timestamp:event.createdAt.toISOString()
    };
    if(rooms){
      await discordApi("/channels/"+rooms.chat+"/messages",post({
        content:`<@${row.discordId}>, привет! Заявку рассматривает <@${row.reviewer}>. Здесь можно переписываться, а для разговора открыт <#${rooms.voice}>.`,
        embeds:[{...embed,title:kind==="recruit"?"Заявка на рекрута · Londo":"Заявка на медиа · Londo",
          description:`**Кандидат:** <@${row.discordId}>\n**Подана:** <t:${Math.floor(row.createdAt.getTime()/1000)}:f>\n**Статус:** На обзвоне · <@${row.reviewer}>`,
          fields:questions[kind].map((name,i)=>({name,value:row.answers[i]})),
          footer:{text:"Заявка "+row.id}}],
        allowed_mentions:{parse:[],users:[row.discordId]},nonce:"c"+event.id.slice(-23),enforce_nonce:true
      }));
    }
    let dmFailed=false;
    try{
      const dm=await discordApi<{id:string}>("/users/@me/channels",post({recipient_id:row.discordId}));
      await discordApi("/channels/"+dm.id+"/messages",post({
        embeds:[embed],allowed_mentions:{parse:[]},nonce:"d"+event.id.slice(-23),enforce_nonce:true
      }));
    }catch{dmFailed=true;}
    await prisma.teamEvent.update({where:{id:event.id},data:{sent:true,dmFailed,...(!closed?{nextAttempt:null}:{})}});
  }
  if(closed){
    await cleanup(row);
    await prisma.teamEvent.update({where:{id:event.id},data:{nextAttempt:null}});
  }
}
