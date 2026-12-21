export function afkFamily(value: unknown): "MEMPHIS" { if(value!=="MEMPHIS")throw Error("INVALID_FAMILY");return value; }
export function afkReason(value:unknown) {if(typeof value!=="string"||!value.trim()||value.trim().length>1000)throw Error("REASON_REQUIRED");return value.trim();}
import { parseVacationEnd } from "./duration";
export function afkEnd(value: unknown, now = new Date(), maxHours = 168) { return parseVacationEnd(value, now, maxHours * 60 * 60 * 1000); }
export const afkErrors:Record<string,string>={INVALID_FAMILY:"Неизвестная семья.",WRONG_FAMILY:"Нет активного членства в этой семье.",REASON_REQUIRED:"Укажите причину: от 1 до 1000 символов.",INVALID_DURATION:"Неверный срок отпуска.\nПримеры: 30m, 2h, 18:30, 18:30 07.09.\nМаксимум задаётся администратором в панели отпуска.",DUPLICATE_PENDING:"У вас уже есть заявка на отпуск, ожидающая рассмотрения.",ALREADY_AFK:"Вы уже находитесь в отпуске.",EXPIRED:"Запрошенный срок отпуска уже истёк.",INVALID_STATE:"Заявка уже обработана или операция недоступна.",BOT_UNAVAILABLE:"Сайт не получил ответ от бота. Проверьте подключение к боту.",
HOLIDAY_ROLE_NOT_CONFIGURED:"Укажите ID роли отпуска в MEMPHIS_HOLIDAY_ROLE_ID или FAMILY_HOLIDAY_ROLE_ID у бота.",
HOLIDAY_ROLE_INVALID:"Проверьте ID роли отпуска. Нужна отдельная роль Memphis, не управляемая интеграцией.",
ROLE_PERMISSION:"Боту нужно право «Управлять ролями» в Discord.",
ROLE_HIERARCHY:"Переместите роль бота выше роли отпуска в Discord.",
ROLE_UNAVAILABLE:"Discord не подтвердил доступность роли отпуска. Проверьте ID роли и доступ бота к серверу.",NO_ACTIVE:"У вас нет активного отпуска."};
