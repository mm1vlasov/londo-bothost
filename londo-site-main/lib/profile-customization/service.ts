import {getRankColors} from "@/lib/rank-appearance/service";
import {FAMILY_RANKS} from "@/lib/rank-appearance/catalog";
import {Prisma} from "@prisma/client";
import {prisma} from "@/lib/db/prisma";
import {badgeEntitlements} from "./entitlements";
import {defaultSettings,storedVisibility,validateSettings,type ProfileSettings,type ProfileData} from "./settings";
import {safeProfileColor,DEFAULT_PROFILE_TOP,DEFAULT_PROFILE_BOTTOM} from "./surface-colors";
import {formatBirthdayLabel} from "@/lib/profile/birthday";
import {formatCoins} from "@/lib/economy/format";
import { randomUUID } from "node:crypto";
import { desiredNickname } from "./nickname";
import {applicationIdentity} from "@/lib/applications/answers";
async function acceptedApplicationIdentity(discordId:string,db:Prisma.TransactionClient|typeof prisma=prisma){
  const application = await db.familyApplication.findFirst({
    where:{discordUserId:discordId,family:"MEMPHIS",status:"ACCEPTED"},
    orderBy:[{completedAt:"desc"},{createdAt:"desc"},{id:"desc"}],select:{answers:true}
  });
  return applicationIdentity(application?.answers);
}
export async function profileData(userId:string,db:Prisma.TransactionClient=prisma){const user=await db.user.findUnique({where:{id:userId}});if(!user||user.status!=="ACTIVE")throw Error("Профиль недоступен.");const [identity,memberships,voice,applicationIdentity,rankColors]=await Promise.all([db.discordIdentity.findUnique({where:{discordUserId:user.discordId}}),db.familyMembership.findMany({where:{discordUserId:user.discordId,active:true,family:"MEMPHIS"}}),db.voiceProfile.findUnique({where:{discordUserId:user.discordId}}),acceptedApplicationIdentity(user.discordId,db),getRankColors()]);
 const availableBadges=badgeEntitlements(user.role,memberships,FAMILY_RANKS);
 const profile:ProfileData & {discordId:string;username:string}={rankColors,rankRoleIds:Object.fromEntries(memberships.filter(m=>m.rankDisplayName&&m.rankRoleId).map(m=>[`${m.family} · ${m.rankDisplayName}`,m.rankRoleId!])),displayName:user.displayName,avatarUrl:user.avatar,username:user.username,discordId:user.discordId,birthday:formatBirthdayLabel(user.birthdayMonth,user.birthdayDay,user.birthdayYear),gameNickname:applicationIdentity?.gameNickname??identity?.gameNickname??null,staticId:applicationIdentity?.staticId??identity?.staticId??null,families:memberships.map(m=>m.family),ranks:memberships.flatMap(m=>m.rankDisplayName?[`${m.family} · ${m.rankDisplayName}`]:[]),coins:voice?formatCoins(voice.balance.toString()):"0",voiceTime:voice?`${(voice.totalVoiceSeconds/BigInt(3600)).toString()} ч`:"0 ч",availableBadges};return {profile,availableBadges,hasApplicationStatic:Boolean(applicationIdentity?.staticId)};}
export async function readCustomization(userId:string,db:Prisma.TransactionClient=prisma){const [data,row]=await Promise.all([profileData(userId,db),db.profileCustomization.findUnique({where:{userId}})]);let settings=defaultSettings();if(!row && data.hasApplicationStatic) settings.showStaticId=true;if(row){const values=Object.fromEntries(Object.keys(settings).map(key=>[key,row[key as keyof typeof row]]));values.profileTopColor=safeProfileColor(values.profileTopColor,DEFAULT_PROFILE_TOP);values.profileBottomColor=safeProfileColor(values.profileBottomColor,DEFAULT_PROFILE_BOTTOM);values.selectedBadges=Array.isArray(row.selectedBadges)?row.selectedBadges.filter(b=>typeof b==="string"&&data.availableBadges.includes(b)):[];try{settings=validateSettings(values,data.availableBadges);}catch{settings=storedVisibility(values);}}data.profile.gameNickname=settings.customGameNickname??data.profile.gameNickname;data.profile.staticId=settings.customStaticId??data.profile.staticId;data.profile.characters=settings.characters;return {...data,settings};}
export async function readPublicDiscordProfile(discordId:string){
 const user=await prisma.user.findUnique({where:{discordId},select:{id:true,status:true}});
 if(user){if(user.status!=="ACTIVE")throw Error("Профиль недоступен.");return readCustomization(user.id);}
 const identity=await prisma.discordIdentity.findUnique({where:{discordUserId:discordId}});
 if(!identity)throw Error("Профиль недоступен.");
 const [memberships,voice,applicationIdentity,rankColors]=await Promise.all([prisma.familyMembership.findMany({where:{discordUserId:discordId,active:true,family:"MEMPHIS"}}),prisma.voiceProfile.findUnique({where:{discordUserId:discordId}}),acceptedApplicationIdentity(discordId),getRankColors()]);
 const availableBadges=badgeEntitlements("USER",memberships,FAMILY_RANKS);
 const profile:ProfileData={rankColors,rankRoleIds:Object.fromEntries(memberships.filter(m=>m.rankDisplayName&&m.rankRoleId).map(m=>[`${m.family} · ${m.rankDisplayName}`,m.rankRoleId!])),displayName:identity.displayName,avatarUrl:identity.avatarUrl,username:identity.username,discordId,birthday:null,gameNickname:applicationIdentity?.gameNickname??identity.gameNickname??null,staticId:applicationIdentity?.staticId??identity.staticId??null,families:memberships.map(m=>m.family),ranks:memberships.flatMap(m=>m.rankDisplayName?[`${m.family} · ${m.rankDisplayName}`]:[]),coins:voice?formatCoins(voice.balance.toString()):"0",voiceTime:voice?`${(voice.totalVoiceSeconds/BigInt(3600)).toString()} ч`:"0 ч",availableBadges};
 return {profile,availableBadges,settings:{...defaultSettings(),showStaticId:Boolean(applicationIdentity?.staticId)}};
}
export async function readOwnProfile(userId:string) {
  const data = await readCustomization(userId);
  if (!data.profile.staticId) {
    const pending = await prisma.familyApplication.findFirst({
      where:{discordUserId:data.profile.discordId,family:"MEMPHIS",status:{in:["NEW","CALL"]}},
      orderBy:{createdAt:"desc"},select:{answers:true}
    });
    data.profile.staticId = applicationIdentity(pending?.answers)?.staticId ?? null;
  }
  return data;
}

export async function saveCustomization(userId:string,value:unknown,reset=false){
 const settings=await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  const {availableBadges,profile}=await profileData(userId,tx);const prior=await tx.profileCustomization.findUnique({where:{userId}});
  const input=value&&typeof value==="object"&&!Array.isArray(value)?{avatarFrameColor:prior?.avatarFrameColor??null,profileTopColor:safeProfileColor(prior?.profileTopColor,DEFAULT_PROFILE_TOP),profileBottomColor:safeProfileColor(prior?.profileBottomColor,DEFAULT_PROFILE_BOTTOM),...value}:value;
  const next=reset?defaultSettings():validateSettings(input,availableBadges);
  if ((prior?.customGameNickname ?? null) !== next.customGameNickname || (prior?.customStaticId ?? null) !== next.customStaticId) {
    const identity = await acceptedApplicationIdentity(profile.discordId, tx);
    const nickname = desiredNickname({ gameNickname: next.customGameNickname, staticId: next.customStaticId }, identity, profile.username);
    const job = { nickname, version: randomUUID(), pending: true };
    await tx.profileNicknameJob.upsert({ where: { userId }, create: { userId, ...job }, update: job });
  }
  const data={...next,customGameNickname:next.customGameNickname,links:next.links as unknown as Prisma.InputJsonValue,characters:next.characters as unknown as Prisma.InputJsonValue};
  await tx.profileCustomization.upsert({where:{userId},create:{userId,...data},update:data});
  const changedFields=Object.keys(next).filter(key=>JSON.stringify(prior?.[key as keyof typeof prior])!==JSON.stringify(next[key as keyof ProfileSettings]));
  await tx.auditLog.create({data:{actorId:userId,action:reset?"PROFILE_CUSTOMIZATION_RESET":"PROFILE_CUSTOMIZATION_UPDATED",targetType:"ProfileCustomization",targetId:userId,metadata:{userId,changedFields}}});
  return next;
 });
 return settings;
}

export async function readNicknameSync(userId: string) {
  const job = await prisma.profileNicknameJob.findUnique({
    where: { userId }, select: { version: true, pending: true },
  });
  return job ? { version: job.version, pending: job.pending } : null;
}
