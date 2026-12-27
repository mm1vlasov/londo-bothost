import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, type ChatInputCommandInteraction, type Guild, type Interaction, type Message } from "discord.js";
import { panelNonce } from "./messageHistory.js";
import { readFile, mkdir, writeFile, rename } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { logWarning } from "../utils/logger.js";

const MARKER="londo-application-panel";
const OLD_TITLE="👋 ПУТЬ В СЕМЬЮ НАЧИНАЕТСЯ ЗДЕСЬ!";
const PANEL_TITLE="Стань частью семьи LONDO";
const file=resolve("data/application-panel.json");
export function applicationSiteUrl(value=process.env.PUBLIC_SITE_URL):string|null {
 try{const u=new URL(value??"");const localHttp=process.env.NODE_ENV!=="production"&&u.protocol==="http:"&&(u.hostname==="localhost"||u.hostname==="127.0.0.1");if((u.protocol!=="https:"&&!localHttp)||u.username||u.password||(!localHttp&&(!u.hostname.includes(".")||/^(localhost|127\.|0\.|\[|10\.|192\.168\.)/.test(u.hostname)||u.hostname.endsWith(".localhost"))))return null;return new URL("/apply",u.origin).href;}catch{return null;}
}
export function createApplicationPanel(value=process.env.PUBLIC_SITE_URL){
 const url=applicationSiteUrl(value);if(!url)throw Error("PUBLIC_SITE_URL не настроен: публикация виджета заявок пропущена.");
 const container=new ContainerBuilder().setAccentColor(0xd4af37)
 .addTextDisplayComponents(new TextDisplayBuilder().setContent("# ✨ Стань частью семьи LONDO\nИщешь команду, с которой можно расти и добиваться большего? Мы будем рады познакомиться."))
 .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
 .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Как вступить\n**1. Заполни анкету** — нажми кнопку ниже и войди через Discord.\n**2. Расскажи о себе** — выбери сервер и ответь на вопросы анкеты.\n**3. Дождись ответа** — рекрутер рассмотрит заявку и напишет тебе, если понадобится собеседование.\n**4. Присоединяйся к LONDO** — после одобрения поможем освоиться в семье."))
 .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
 .addTextDisplayComponents(new TextDisplayBuilder().setContent("Перед отправкой проверь, что ответы заполнены честно и внимательно. Если возникнут вопросы — напиши рекрутерам на сервере."))
 .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Заполнить анкету").setURL(url)));
 return {flags:MessageFlags.IsComponentsV2 as const,components:[container],allowedMentions:{parse:[] as []}};
}
function missing(error:unknown){return !!error&&typeof error==="object"&&"code" in error&&error.code===10008;}
export function isApplicationPanelMessage(message:Pick<Message,"author"|"embeds"|"components">,botUserId:string):boolean{
 if(message.author.id!==botUserId)return false;
 const components=JSON.stringify(message.components);
 return message.embeds.some(embed=>embed.title===OLD_TITLE)||components.includes(MARKER)||(components.includes(PANEL_TITLE)&&components.includes("Заполнить анкету"));
}
let publishing:Promise<string|null>|null=null;
export async function ensureApplicationPanel(guild:Guild,channelId:string,stateFile=file):Promise<string|null>{
 if(!applicationSiteUrl()){logWarning("[Applications] PUBLIC_SITE_URL не настроен: публикация виджета пропущена.");return null;}
 if(publishing)return publishing;
 publishing=(async()=>{
  const channel=await guild.channels.fetch(channelId);if(!channel?.isTextBased()||!channel.isSendable())throw Error("Канал заявок недоступен.");
  if ("permissionsFor" in channel && !channel.permissionsFor(guild.client.user.id)?.has(PermissionFlagsBits.ReadMessageHistory)) {
    throw Error("Для поиска панели заявок боту нужно право читать историю канала.");
  }
  let saved:Record<string,string>={};try{saved=JSON.parse(await readFile(stateFile,"utf8"));}catch(e){if(!(e&&typeof e==="object"&&"code" in e&&e.code==="ENOENT"))throw Error("Не удалось прочитать ID виджета.");}
  const key=`${guild.id}:${channelId}`,known=saved[key]??process.env.APPLICATION_PANEL_MESSAGE_ID;
  let current=known?await channel.messages.fetch({message:known,force:true,cache:false}).catch(e=>{if(missing(e))return null;throw e;}):null;
  if(current&&!isApplicationPanelMessage(current,guild.client.user.id))current=null;
  const recent=await channel.messages.fetch({limit:100});
  let matches=[...recent.values()].filter(message=>isApplicationPanelMessage(message,guild.client.user.id));
  if(!matches.length&&!current){let before=recent.last()?.id;while(before){const older=await channel.messages.fetch({limit:100,before});matches=[...older.values()].filter(message=>isApplicationPanelMessage(message,guild.client.user.id));if(matches.length||older.size<100)break;before=older.last()?.id;}}
  if(matches.length)current=matches.reduce((latest,message)=>message.createdTimestamp>latest.createdTimestamp?message:latest);
  for(const duplicate of matches){if(duplicate.id===current?.id)continue;try{await duplicate.delete();}catch{logWarning("[Applications] Не удалось удалить повторную панель заявок.");}}
  const panel=createApplicationPanel();
  const send = () => channel.send({ ...panel, nonce: panelNonce("applications", channelId), enforceNonce: true });
  if(current){try{await current.edit({...panel,content:null,embeds:[],attachments:[]});}catch(e){if(!missing(e)&&!(e&&typeof e==="object"&&"code" in e&&e.code===50035))throw e;current=await send();}}
  else current=await send();
  saved[key]=current.id;await mkdir(dirname(stateFile),{recursive:true});await writeFile(stateFile+".tmp",JSON.stringify(saved));await rename(stateFile+".tmp",stateFile);return current.id;
 })();try{return await publishing;}finally{publishing=null;}
}
export async function publishApplicationPanel(interaction:ChatInputCommandInteraction,channelId:string | null){
 if(!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)){await interaction.reply({content:"Команда доступна только администраторам сервера.",ephemeral:true});return;}
 if(!channelId){await interaction.reply({content:"Для публикации панели укажите APPLICATION_CHANNEL_ID.",flags:MessageFlags.Ephemeral});return;}
 await interaction.deferReply({flags:MessageFlags.Ephemeral});
 try{const id=interaction.guild?await ensureApplicationPanel(interaction.guild,channelId):null;await interaction.editReply(id?"Панель подачи заявки обновлена.":"PUBLIC_SITE_URL не настроен: публикация пропущена.");}catch{await interaction.editReply("Не удалось обновить виджет. Проверьте канал и права бота.");}
}
export async function handleApplicationInteraction(interaction:Interaction):Promise<boolean>{
 if(!((interaction.isStringSelectMenu()||interaction.isButton()||interaction.isModalSubmit())&&(interaction.customId.startsWith("londo:applications:")||interaction.customId.startsWith("family-application:"))))return false;
 const url=applicationSiteUrl();
 await interaction.reply({content:"Подача заявок перенесена на сайт LONDO."+(url?"":" Публичная ссылка пока не настроена."),flags:MessageFlags.Ephemeral,components:url?[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Подать заявку на сайте").setURL(url))]:[]});return true;
}
