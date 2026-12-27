import type {SessionUser} from "../auth/session";
import {getDiscordMemberRoleIds} from "../discord/client";
import {kinds,mayReview} from "./rules";

export async function reviewKinds(user:SessionUser){
  if(user.status!=="ACTIVE" || user.pinRequired) return [];
  const roles=await getDiscordMemberRoleIds(user.discordId);
  return kinds.filter(kind=>mayReview(kind,roles));
}
