import { assertNotLeaderboard, isLeaderboardMessage } from "./leaderboardMessage.js";
import { applicationSiteUrl } from "./applicationPanel.js";
import { discordErrorCode, findPanelMessage, panelNonce } from "./messageHistory.js";
import { mainRankCleanup, MAIN_RANK_ROLE_IDS } from "./main-ranks.js";
import { replacesHigherRank, canTakeRecruit, isRecruitRole, isPromotionRoleAllowed, assertPromotionRoleAllowed, filterPromotionRoles } from "./role-allowlist.js";
import {mkdir,readFile,rename,writeFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,ChannelType,ContainerBuilder,ComponentType,EmbedBuilder,escapeMarkdown,MessageFlags,ModalBuilder,PermissionFlagsBits,TextDisplayBuilder,TextInputBuilder,TextInputStyle,type Guild,type Interaction,type Message,type Role} from "discord.js";
import type {SiteLogConfig} from "../config/siteLogs.js";
import type {ApplicationConfig,Family,FamilyRoleIds} from "../types/family.js";
import {FAMILY_RANKS} from "../config/familyRanks.js";
import {getMemberFamilies} from "./members.js";
import {syncRosterMember} from "./memberRosterSync.js";
import {setPromotionRanks} from "./promotionRanks.js";
import {safeShopRole,ShopManager} from "./shop.js";
import {logWarning, describeDiscordError} from "../utils/logger.js";
export type PromotionRank={id:string;family:Family;name:string;description:string|null;discordRoleId:string;sortOrder:number;isActive:boolean;isPosition:boolean;deletedAt?:string|null;version:number;criteria:{text:string;isRequired:boolean;sortOrder:number}[];questions:{id:string;label:string;placeholder:string|null;type:"SHORT"|"PARAGRAPH";required:boolean;minLength:number|null;maxLength:number|null;sortOrder:number}[]};
type Settings={family:Family;title:string;description:string;discordChannelId:string|null;discordMessageId:string|null;publishedChannelId:string|null;isEnabled:boolean};
type Catalog={settings:Settings[];ranks:PromotionRank[];queue:{id:string}[]};
const PANEL_MESSAGE_STATE_FILE=resolve("data/promotion-panels.json");
function isPanelMessageState(value:unknown):value is Record<string,string>{return Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&Object.values(value).every(item=>typeof item==="string"));}
async function readPanelMessageState(path:string):Promise<Record<string,string>>{try{const state:unknown=JSON.parse(await readFile(path,"utf8"));if(!isPanelMessageState(state))throw new Error("Invalid promotion panel message state.");return state;}catch(error){if(error&&typeof error==="object"&&"code" in error&&error.code==="ENOENT")return {};throw error;}}
async function rememberPanelMessage(path:string,key:string,id:string){const state=await readPanelMessageState(path);if(state[key]===id)return;state[key]=id;await mkdir(dirname(path),{recursive:true});await writeFile(`${path}.tmp`,JSON.stringify(state));await rename(`${path}.tmp`,path);}
export type RolePlan={discordUserId:string;family:Family;targetRoleId:string;removeRoleIds:string[]};
export type RoleOperations={has:(id:string)=>Promise<boolean>;add:(id:string)=>Promise<void>;remove:(id:string)=>Promise<void>};
/** Retry the persisted intent until the target is confirmed and old main ranks are absent. */
export async function applyRolePlan(plan:RolePlan,ops:RoleOperations,cleanupRoleIds:readonly string[]=plan.removeRoleIds):Promise<"APPLIED"|"RETRY"> {
 let stage="grant",currentRoleId=plan.targetRoleId;
 try {
  if(!await ops.has(plan.targetRoleId))await ops.add(plan.targetRoleId);
  if(!await ops.has(plan.targetRoleId))throw new Error("Grant not confirmed");
  stage="cleanup";
  for(const roleId of cleanupRoleIds){currentRoleId=roleId;if(roleId!==plan.targetRoleId&&await ops.has(roleId))await ops.remove(roleId);}
  stage="verification";currentRoleId=plan.targetRoleId;
  if(!await ops.has(plan.targetRoleId))throw new Error("Target absent");
  for(const roleId of cleanupRoleIds){currentRoleId=roleId;if(roleId!==plan.targetRoleId&&await ops.has(roleId))throw new Error("Old rank remains");}
  return "APPLIED";
 }catch(error){
  logWarning(`Promotion replacement pending for member ${plan.discordUserId}, stage ${stage}, role ${currentRoleId}: ${describeDiscordError(error)}`);
  // Never undo a confirmed grant or restore obsolete ranks. APPROVING is retried by the queue.
  return "RETRY";
 }
}
export function availableRanks(ranks:PromotionRank[],family:Family){return family==="MEMPHIS"?ranks.filter(r=>r.family===family&&r.isActive&&!r.deletedAt&&isPromotionRoleAllowed(family,r.discordRoleId)).sort((a,b)=>a.sortOrder-b.sortOrder||a.id.localeCompare(b.id)):[];}
export function protectedPromotionRoles(roles:FamilyRoleIds,config:Pick<ApplicationConfig,"staffRoleIds">){return new Set([roles.fam,roles.memphis,...config.staffRoleIds.MEMPHIS,...FAMILY_RANKS.filter(r=>!MAIN_RANK_ROLE_IDS.includes(r.roleId)).map(r=>r.roleId)]);}
export function safePromotionRole(role:Pick<Role,"id"|"managed"|"editable"|"tags">,guildId:string,protectedIds:Set<string>){return safeShopRole(role,guildId,"PROMOTION")&&!protectedIds.has(role.id);}
export function previewChunks(rank:PromotionRank){const text=[`**${escapeMarkdown(rank.name)}**`,escapeMarkdown(rank.description??""),"Критерии:",...rank.criteria.slice().sort((a,b)=>a.sortOrder-b.sortOrder).map(c=>`• ${escapeMarkdown(c.text)}${c.isRequired?" (обязательно)":""}`)].join("\n");const chunks:string[]=[];for(let i=0;i<text.length;i+=1800)chunks.push(text.slice(i,i+1800));return chunks;}
export function promotionModal(rank:PromotionRank,token:string){if(rank.questions.length<1||rank.questions.length>5)throw new Error("Форма недоступна. Обратитесь к администрации.");const modal=new ModalBuilder().setCustomId(`promo:submit:${token}`).setTitle(rank.name.slice(0,45));for(const q of rank.questions.slice().sort((a,b)=>a.sortOrder-b.sortOrder)){const input=new TextInputBuilder().setCustomId(q.id).setLabel(q.label).setStyle(q.type==="SHORT"?TextInputStyle.Short:TextInputStyle.Paragraph).setRequired(q.required).setMaxLength(q.maxLength??4000);if(q.minLength)input.setMinLength(q.minLength);if(q.placeholder)input.setPlaceholder(q.placeholder);modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));}return modal;}
class PromotionSiteUrlError extends Error {
  constructor() { super("Для ссылки на форму повышений укажите публичный адрес сайта в PUBLIC_SITE_URL."); }
}
const promotionHeading = "# 📈 Продвижение в семье Londo";
const legacyHeading = "# 📈 Продвижение в семье Memphis";
function isMemphisPromotionPanel(message: Message): boolean {
  if (isLeaderboardMessage(message)) return false;
  return message.components.some(component => {
    const data = component.toJSON();
    if (data.type !== ComponentType.Container) return false;
    const first = data.components[0];
    return (first?.type === ComponentType.TextDisplay && [promotionHeading, legacyHeading].some(heading => first.content.startsWith(heading + "\n")))
      || data.components.some(part => part.type === ComponentType.TextDisplay && part.content === "-# promotion-panel:MEMPHIS");
  });
}

export function promotionPanel(settings:Settings,applyUrl?:string){if(settings.family!=="MEMPHIS")throw new Error("FAMILY_UNAVAILABLE");const container=new ContainerBuilder().setAccentColor(0x2dd4bf).addTextDisplayComponents(new TextDisplayBuilder().setContent(`${promotionHeading}\n## ${escapeMarkdown(settings.title)}\n${escapeMarkdown(settings.description)}`)).addTextDisplayComponents(new TextDisplayBuilder().setContent(settings.isEnabled?"### Как подать заявку\n1. Открой форму и выбери интересующий ранг.\n2. Ознакомься с требованиями и ответь на вопросы.\n3. Отправь анкету и дождись решения рекрутера.\n\nРешение появится в личных сообщениях Discord.":"Приём заявок на повышение временно закрыт.")).addActionRowComponents(...(applyUrl&&settings.isEnabled?[new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setLabel("Подать заявку").setStyle(ButtonStyle.Link).setURL(applyUrl))]:[]));return {components:[container],flags:MessageFlags.IsComponentsV2 as const,allowedMentions:{parse:[] as []}};}
const managers=new Map<string,PromotionsManager>();
export function promotionsManager(guild:Guild,config:SiteLogConfig,roles:FamilyRoleIds,applications:ApplicationConfig){let manager=managers.get(guild.id);if(!manager){manager=new PromotionsManager(guild,config,roles,applications);managers.set(guild.id,manager);}return manager;}
export class PromotionsManager {
 private timer:NodeJS.Timeout|null=null;private polling=false;private locks=new Map<string,Promise<unknown>>();private forms=new Map<string,{userId:string;rank:PromotionRank;expires:number}>();
 constructor(private guild:Guild,private config:SiteLogConfig,private roles:FamilyRoleIds,private applications:ApplicationConfig,private panelMessageStateFile=PANEL_MESSAGE_STATE_FILE){}
 async request<T>(body:object):Promise<T>{const response=await fetch(new URL("/api/internal/promotions",this.config.siteUrl),{method:"POST",headers:{"content-type":"application/json","x-londo-bot-secret":this.config.apiSecret},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)});const data=await response.json() as T&{error?:string};if(!response.ok)throw new Error(data.error||"Система повышений временно недоступна.");return data;}
 private async serial<T>(key:string,fn:()=>Promise<T>){const next=(this.locks.get(key)??Promise.resolve()).catch(()=>undefined).then(fn);this.locks.set(key,next);try{return await next;}finally{if(this.locks.get(key)===next)this.locks.delete(key);}}
 async catalog(){const data=await this.request<Catalog>({operation:"CATALOG"});setPromotionRanks(data.ranks);return data;}
 async options(family?:Family){const result=await new ShopManager(this.guild,this.config).options("PROMOTION");return {...result,roles:filterPromotionRoles(result.roles,family)};}
 async check(userId:string,roleId:string,family:Family){assertPromotionRoleAllowed(family,roleId);if(!/^\d{17,20}$/.test(userId)||!/^\d{17,20}$/.test(roleId)||family!=="MEMPHIS")throw new Error("Недопустимые данные.");const [member,role,me]=await Promise.all([this.guild.members.fetch({user:userId,force:true}),this.guild.roles.fetch(roleId),this.guild.members.fetchMe()]);if(!role||!safePromotionRole(role,this.guild.id,new Set(Object.values(this.roles)))||!me.permissions.has(PermissionFlagsBits.ManageRoles)||role.comparePositionTo(me.roles.highest)>=0)throw new Error("Роль недоступна для выдачи.");const families=getMemberFamilies(member,this.roles);if(!families.includes(family))throw new Error("Вы не состоите в выбранной семье.");const protectedIds=protectedPromotionRoles(this.roles,this.applications);return {removableRoleIds:[...member.roles.cache.keys()].filter(id=>!protectedIds.has(id)),roleIds:[...member.roles.cache.keys()],families,owned:member.roles.cache.has(roleId),username:member.user.username,displayName:member.displayName};}
 async apply(id:string){return this.serial("application:"+id,async()=>{
 const {plan}=await this.request<{plan:RolePlan}>({operation:"PLAN",id});return this.serial("member:"+plan.discordUserId,async()=>{
 let outcome:"APPLIED"|"RETRY"="RETRY";const removedRoleIds=new Set<string>();
 try {const catalog=await this.catalog();const rank=catalog.ranks.find(r=>r.discordRoleId===plan.targetRoleId&&r.family===plan.family&&r.isActive&&!r.deletedAt);if(!rank)throw new Error("Target configuration unavailable");const live=await this.check(plan.discordUserId,plan.targetRoleId,plan.family);
 if(replacesHigherRank(plan.targetRoleId,live.roleIds)) throw new Error("У участника уже есть более высокий ранг.");
 if(isRecruitRole(plan.targetRoleId)&&!live.owned&&!canTakeRecruit(live.roleIds))throw new Error("Recruit доступен с ранга Londo.");const protectedIds=protectedPromotionRoles(this.roles,this.applications);
 const cleanupRoleIds=mainRankCleanup(plan.family,plan.targetRoleId,rank.isPosition,catalog.ranks.filter(r=>r.isPosition).map(r=>r.discordRoleId));
 const validateRemoval=async(roleId:string)=>{const role=await this.guild.roles.fetch(roleId);if(!role||!safePromotionRole(role,this.guild.id,protectedIds))throw new Error("Old rank unavailable");};
 const member=await this.guild.members.fetch({user:plan.discordUserId,force:true});outcome=await applyRolePlan(plan,{has:async roleId=>(await this.guild.members.fetch({user:plan.discordUserId,force:true})).roles.cache.has(roleId),add:async roleId=>{await member.roles.add(roleId,`Promotion ${id}`);},remove:async roleId=>{await validateRemoval(roleId);await member.roles.remove(roleId,`Promotion ${id}`);removedRoleIds.add(roleId);}},cleanupRoleIds);
 }catch(error) {logWarning(`Promotion ${id} pending: ${describeDiscordError(error)}`);}
 const settled=await this.request<{notification?:{discordUserId:string;family:Family;rankName:string;status:"APPROVED";reviewerId:string;reviewerName:string}}>({operation:"SETTLE",id,outcome,removedRoleIds:[...removedRoleIds],error:"Выдача не завершена. Проверьте роли, права bot и членство участника; bot повторит операцию."});
 if(outcome==="APPLIED"){const member=await this.guild.members.fetch({user:plan.discordUserId,force:true});await syncRosterMember(this.config,this.guild.id,member,this.roles);if(settled.notification)await this.notify(settled.notification).catch(()=>logWarning("Promotion result DM could not be delivered."));}
 return {ok:outcome==="APPLIED",outcome};
 });});}
 async notify(value:unknown){
 const v=value as Record<string,unknown>;
 if(typeof v.discordUserId!=="string"||!/^[0-9]{17,20}$/.test(v.discordUserId)||v.family!=="MEMPHIS"||typeof v.rankName!=="string"||typeof v.reviewerName!=="string"||typeof v.reviewerId!=="string"||!/^[0-9]{17,20}$/.test(v.reviewerId)||!(v.status==="APPROVED"||v.status==="REJECTED"))throw new Error("Invalid promotion notification.");
 const member=await this.guild.members.fetch({user:v.discordUserId,force:true});
 const approved=v.status==="APPROVED";
 const reviewerMention=`<@${v.reviewerId}>`;
 const embed=new EmbedBuilder()
  .setColor(approved?0x2ecc71:0xc05a5a)
  .setTitle(approved?"Заявка на повышение одобрена":"Заявка на повышение отклонена")
  .setDescription(approved?"Рекрутер рассмотрел вашу заявку и подтвердил повышение.":"Рекрутер рассмотрел вашу заявку и отказал в повышении.")
  .addFields({name:"Сервер",value:String(v.family),inline:true},{name:"Ранг",value:escapeMarkdown(v.rankName),inline:true},{name:"Решение принял",value:reviewerMention});
 if(!approved&&typeof v.reason==="string"&&v.reason.trim())embed.addFields({name:"Комментарий",value:escapeMarkdown(v.reason.slice(0,1000))});
 await member.send({embeds:[embed],allowedMentions:{parse:[],users:[v.reviewerId]}});
 return {ok:true};
 }
 private get applyUrl() {
   const base = applicationSiteUrl(process.env.PUBLIC_SITE_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim() || this.config.siteUrl);
   return base ? new URL("/promotions/apply", base).href : null;
 }
 async refresh(family: Family = "MEMPHIS") {
   if (family !== "MEMPHIS") throw new Error("Неизвестная семья.");
   return this.serial("panel:" + family, async () => {
     const settings = (await this.catalog()).settings.find(s => s.family === family);
     if (!settings?.discordChannelId) return { ok: true, published: false };
     const channel = await this.guild.channels.fetch(settings.discordChannelId);
     if (channel?.type !== ChannelType.GuildText) throw new Error("Канал недоступен.");
     const botId = this.guild.client.user.id;
     const applyUrl = this.applyUrl;
     if (settings.isEnabled && !applyUrl) throw new PromotionSiteUrlError();
     const stateKey = `${this.guild.id}:${family}:${channel.id}`;
     const localState = await readPanelMessageState(this.panelMessageStateFile).catch(() => {
       logWarning("[Promotions] Не удалось прочитать локальный файл панели. Проверьте сохранённый ID на сайте и доступ к каталогу data/.");
       return null;
     });
     const savedId = localState?.[stateKey];
     const siteId = settings.publishedChannelId === channel.id ? settings.discordMessageId : null;

     let current: Message | null = null;
     for (const id of new Set([siteId, savedId])) {
       if (!id) continue;
       try {
         const candidate = await channel.messages.fetch({ message: id, force: true, cache: false });
         assertNotLeaderboard(candidate);
         if (candidate.author.id === botId && isMemphisPromotionPanel(candidate)) { current = candidate; break; }
       } catch (error) {
         if (!discordErrorCode(error, 10008)) throw error;
       }
     }
     current ??= await findPanelMessage(channel, botId, [], isMemphisPromotionPanel);
     const panel = promotionPanel(settings, applyUrl ?? undefined);
     const posted = current ?? await channel.send({ ...panel, nonce: panelNonce("promotions:" + family, channel.id), enforceNonce: true });
     if (current) await current.edit(panel);
     try {
       await this.request({ operation: "PANEL", family, messageId: posted.id, channelId: channel.id, previousMessageId: settings.discordMessageId });
     } catch (error) {
       // The write can commit even when its response is lost.
       const latest = (await this.catalog()).settings.find(s => s.family === family);
       if (latest?.publishedChannelId !== channel.id || latest.discordMessageId !== posted.id) {
         // Leave an unconfirmed post in the intended channel so a retry can recover it by its contents.
         if (!current && latest && (latest.discordChannelId !== channel.id || (latest.publishedChannelId === channel.id &&
             latest.discordMessageId && latest.discordMessageId !== settings.discordMessageId))) {
           await posted.delete().catch(() => logWarning("[Promotions] Не удалось убрать панель после изменения настроек."));
         }
         throw error;
       }
     }
     if (localState && savedId !== posted.id) {
       await rememberPanelMessage(this.panelMessageStateFile, stateKey, posted.id)
         .catch(() => logWarning("[Promotions] ID панели подтверждён сайтом. Не удалось записать его локально."));
     }
     if (settings.discordMessageId && settings.publishedChannelId && settings.publishedChannelId !== channel.id) {
       const old = await this.guild.channels.fetch(settings.publishedChannelId).catch(() => null);
       if (old?.type === ChannelType.GuildText) {
         const previous = await old.messages.fetch({ message: settings.discordMessageId, force: true, cache: false }).catch(() => null);
         if (previous?.author.id === botId && isMemphisPromotionPanel(previous)) {
           await previous.delete().catch(() => logWarning("[Promotions] Не удалось убрать прежнюю панель повышений."));
         }
       }
     }
     return { ok: true, published: true };
   });
 }
 start(){if(this.timer)return;this.timer=setInterval(()=>void this.tick(),60000);this.timer.unref();void this.tick();}stop(){if(this.timer)clearInterval(this.timer);this.timer=null;}
 private async tick(){if(this.polling)return;this.polling=true;try{const data=await this.catalog();for(const {id} of data.queue)await this.apply(id).catch(()=>logWarning("Promotion recovery pending."));for(const [key,value] of this.forms)if(value.expires<Date.now())this.forms.delete(key);}catch{logWarning("Promotion catalog unavailable; will retry.");}finally{this.polling=false;}}
 async handleInteraction(interaction:Interaction):Promise<boolean>{
 if(interaction.isChatInputCommand()&&interaction.commandName==="setup-promotions"){
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const allowed = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
    || (await this.request<{ allowed: boolean }>({ operation: "AUTHORIZE", discordUserId: interaction.user.id })).allowed;
  if (!allowed) {
    await interaction.editReply("Команда доступна администраторам Discord и владельцам с подтверждённым доступом на сайте.");
    return true;
  }
  try {
    const result = await this.refresh();
    await interaction.editReply(result.published ? "Панель повышений обновлена." : "Укажите канал панели повышений в настройках Memphis на сайте.");
  } catch (error) {
    if (!(error instanceof PromotionSiteUrlError)) throw error;
    await interaction.editReply(error.message);
  }
  return true;
 }
 if(!( "customId" in interaction && interaction.customId.startsWith("promo:")))return false;
 if(!interaction.isRepliable())return true;
 const url = this.applyUrl;
 await interaction.reply({
   content: url ? "Подача заявок на повышение перенесена на сайт LONDO. Откройте форму: " + url
     : "Ссылка на форму повышений пока недоступна. Обратитесь к администрации.",
   flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
 });
 return true;
 }
}
