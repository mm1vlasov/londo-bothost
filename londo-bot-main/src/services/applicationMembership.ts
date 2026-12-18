import {PermissionFlagsBits,type Guild,type Role} from "discord.js";
export async function applicationMembership(guild:Guild,discordId:string):Promise<{status:"MEMBER"|"NOT_MEMBER"|"UNAVAILABLE"}>{
 if(!/^\d{17,20}$/.test(process.env.DISCORD_GUILD_ID?.trim()??"")||guild.id!==process.env.DISCORD_GUILD_ID?.trim())return {status:"UNAVAILABLE"};
 try{await guild.members.fetch({user:discordId,force:true});return {status:"MEMBER"};}catch(e){return {status:e&&typeof e==="object"&&"code" in e&&e.code===10007?"NOT_MEMBER":"UNAVAILABLE"};}
}

export async function applicationMemberRoles(guild:Guild,discordId:string){
 if(!/^\d{17,20}$/.test(process.env.DISCORD_GUILD_ID?.trim()??"")||guild.id!==process.env.DISCORD_GUILD_ID?.trim())return {status:"UNAVAILABLE"};
 try{const member=await guild.members.fetch({user:discordId,force:true});const roles=[...member.roles.cache.keys()].filter(id=>id!==guild.id);
 return {status:"MEMBER",roles,...roleDetails(member.roles.cache,roles)};}
 catch(e){const error=e as {code?:unknown;status?:unknown};return {status:error?.code===10007?"NOT_MEMBER":"UNAVAILABLE",...(typeof error?.code==="number"?{code:error.code}:{}),...(typeof error?.status==="number"?{httpStatus:error.status}:{})};}
}

export function roleDetails(cache:ReadonlyMap<string,Role>, ids:string[]) {
 const roleNames:Record<string,string>={}, roleAdmins:Record<string,boolean>={};
 for(const id of ids){
  const role=cache.get(id);
  if (!role?.name) continue;
  roleNames[id]=role.name;
  roleAdmins[id]=role.permissions.has(PermissionFlagsBits.Administrator);
 }
 return Object.keys(roleNames).length ? {roleNames,roleAdmins} : {};
}
