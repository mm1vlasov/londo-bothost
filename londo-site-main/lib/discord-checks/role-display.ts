import type {GuildResult} from "./policy";
export function roleMessage(g:GuildResult):string {
 if(g.roles!==null){
  if(!g.roles.length)return "Ролей нет.";
  const names:string[]=[];
  for(const id of g.roles){
   const name=g.roleNames?.[id];
   if(!name)continue;
   const admin=g.roleAdmins?.[id];
   names.push(name+" · Администратор: "+(admin===true?"да":admin===false?"нет":"неизвестно"));
  }
  if(names.length<g.roles.length)names.push("Названия и права недоступны для ролей: "+(g.roles.length-names.length));
  return names.join("\n");
 }
 switch(g.roleStatus){
 case "NOT_CHECKED":return "Не проверялось";
 case "MISSING_SCOPE":return "Нет необходимого OAuth-разрешения guilds.members.read. Кандидату нужно повторно разрешить проверку на /apply.";
 case "RECONSENT_REQUIRED":return "Discord-разрешение истекло или отозвано. Кандидату нужно повторно разрешить проверку на /apply.";
 case "API_ERROR":return `Discord API вернул ошибку${g.roleHttpStatus?` HTTP ${g.roleHttpStatus}`:""}${g.roleErrorCode?` (код ${g.roleErrorCode})`:""}.`;
 case "RATE_LIMITED":return "Проверка временно ограничена Discord. Повторите позже.";
 default:return "Информация недоступна. Запрос не завершён или Discord не предоставил сведения. Повторите проверку.";
 }
}
