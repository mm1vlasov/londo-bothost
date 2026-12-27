import { FAMILY_RANKS } from "../rank-appearance/catalog";
import { canTakeRecruit } from "../promotions/role-allowlist";

export const kinds = ["recruit","media"] as const;
export type Kind = typeof kinds[number];
export function kindOf(value: unknown): Kind {
  if(value !== "recruit" && value !== "media") throw Error("Неизвестное направление.");
  return value;
}
export const title = { recruit:"Рекрут", media:"Медиа" };
export const questions = {
  recruit:["Расскажите о себе и опыте в семье","Игровой ник и статик","Почему хотите стать рекрутом?","Какой у вас опыт проведения обзвонов?","Сколько времени готовы уделять набору и когда удобно пройти обзвон (МСК)?"],
  media:["Расскажите о себе","Ссылки на YouTube, Twitch или TikTok","Подписчики и средние просмотры","Примеры работ и планы по контенту для LONDO"]
};
export const labels:Record<string,string> = {
  NEW:"Заявка получена", REVIEW:"На рассмотрении", CALL:"Приглашение на обзвон",
  INTERVIEWED:"Обзвон проведён", APPROVED:"Заявка одобрена", REJECTED:"Отказ"
};
export function actions(kind:Kind,status:string) {
  switch(status){
    case "NEW": return ["REVIEW"];
    case "REVIEW": return ["CALL",...(kind==="media"?["APPROVED"]:[]),"REJECTED"];
    case "CALL": return ["INTERVIEWED","REJECTED"];
    case "INTERVIEWED": return ["APPROVED","REJECTED"];
    default: return [];
  }
}
export const developerId=()=>FAMILY_RANKS.find(r=>r.key==="DEVELOPER")?.roleId ?? "";
export function reviewerId(kind:Kind){
  return (kind==="recruit"?process.env.MEMPHIS_CUR_RECRUIT_ROLE_ID:process.env.OWNER_ROLE_ID)?.trim() || "";
}
export function mayReview(kind:Kind,ids:readonly string[]){
  return (!!developerId() && ids.includes(developerId())) || (!!reviewerId(kind) && ids.includes(reviewerId(kind)));
}
export function targetId(kind:Kind){
  const id=(kind==="recruit"?process.env.MEMPHIS_RECRUIT_ROLE_ID:process.env.MEDIA_ROLE_ID)?.trim();
  if(!id || !/^\d{17,20}$/.test(id) || !FAMILY_RANKS.length ||
    FAMILY_RANKS.some(r=>r.roleId===id && !(kind==="recruit" && r.key==="MEMPHIS_RECRUIT")) ||
    [process.env.FAM_ROLE_ID,process.env.MEMPHIS_ROLE_ID].includes(id)) throw Error("Проверьте роль направления.");
  return id;
}
export function eligibility(kind:Kind,ids:readonly string[]){
  if(![process.env.FAM_ROLE_ID,process.env.MEMPHIS_ROLE_ID].every(id=>id && ids.includes(id.trim()))) return "Подать заявку могут только участники семьи.";
  if(kind==="recruit" && !canTakeRecruit(ids)) return "Для подачи нужен ранг Londo или выше.";
  if(ids.includes(targetId(kind))) return "У вас уже есть эта роль.";
  return null;
}
