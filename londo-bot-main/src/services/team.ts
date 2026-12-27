import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type Guild } from "discord.js";
import type {SiteLogConfig} from "../config/siteLogs.js";
import {findPanelMessage,panelNonce} from "./messageHistory.js";
import {logWarning} from "../utils/logger.js";

export function mediaPanel(origin:string){
  const url=new URL("/promotions/apply?kind=media",origin);
  if(url.protocol!=="https:" || url.username || url.password) throw Error("Invalid PUBLIC_SITE_URL");
  return {
    embeds:[new EmbedBuilder().setTitle("Медиа Londo").setColor(0xe6b77a)
      .setDescription("Хочешь снимать контент про Londo и развивать медиа семьи? Подай заявку на сайте.")
      .addFields({name:"В заявке расскажи",value:"1. Немного о себе\n2. Ссылки на YouTube / Twitch / TikTok\n3. Количество подписчиков и средние просмотры\n4. Примеры работ и планы по контенту для семьи"})],
    components:[new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setLabel("Хочу стать медиа").setStyle(ButtonStyle.Link).setURL(url.href))]
  };
}
export async function publishMedia(guild:Guild){
  const id=process.env.MEDIA_PANEL_CHANNEL_ID?.trim();
  if(!id) return;
  const panel=mediaPanel(process.env.PUBLIC_SITE_URL?.trim() || "");
  const channel=await guild.channels.fetch(id);
  if(!channel?.isTextBased() || !channel.isSendable()) throw Error("Invalid media channel");
  const existing=await findPanelMessage(channel,guild.client.user.id,[],m=>m.embeds[0]?.title==="Медиа Londo");
  if(existing) await existing.edit(panel);
  else await channel.send({...panel,nonce:panelNonce("media",id),enforceNonce:true});
}
export function startTeamDelivery(config:SiteLogConfig){
  let running=false;
  async function poll(){
    if(running) return;
    running=true;
    try{
      const response=await fetch(new URL("/api/internal/team",config.siteUrl),{
        method:"POST",headers:{"x-londo-bot-secret":config.apiSecret},redirect:"error",signal:AbortSignal.timeout(30000)});
      if(!response.ok) throw Error();
    }catch{logWarning("[TEAM] Could not process pending messages.");}
    finally{running=false;}
  }
  void poll();
  const timer=setInterval(()=>void poll(),60000);
  timer.unref();
  return ()=>clearInterval(timer);
}
