import {discordApi,getDiscordMemberRoleIds} from "../discord/client";
import {eligibility,targetId,type Kind} from "./rules";

export async function grant(kind:Kind,id:string){
  const role=targetId(kind);
  const guild=process.env.DISCORD_GUILD_ID;
  const roles=await discordApi<{id:string;managed:boolean;permissions:string}[]>(`/guilds/${guild}/roles`);
  const selected=roles.find(r=>r.id===role);
  if(!selected || selected.managed || role===guild || (BigInt(selected.permissions)&BigInt(8))) throw Error("Недопустимая роль Discord.");
  const ids=await getDiscordMemberRoleIds(id);
  const problem=eligibility(kind,ids.filter(r=>r!==role));
  if(problem) throw Error(problem);
  if(!ids.includes(role)) await discordApi(`/guilds/${guild}/members/${id}/roles/${role}`,{method:"PUT",signal:AbortSignal.timeout(8000)});
}
