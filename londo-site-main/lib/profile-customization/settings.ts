import { validateGameCollection } from "./games";
import {normalizeFrame,type AvatarFrame} from "./frames";
import {normalizeAccent, type AccentColor} from "./colors";
import {DEFAULT_PROFILE_TOP,DEFAULT_PROFILE_BOTTOM,normalizeProfileColor} from "./surface-colors";
// Legacy options remain accepted for older clients; current presentation ignores them.
export const THEMES=["DEFAULT","RED","BLUE","TEAL","PURPLE","GOLD","DARK"] as const;
export const ACCENTS=["THEME","RED","BLUE","TEAL","PURPLE","GOLD","WHITE"] as const;
export const BANNERS=["DEFAULT","AURORA","SUNSET","GRID","MIDNIGHT","NONE"] as const;
export {FRAMES} from "./frames";
export const LAYOUTS=["CLASSIC","COMPACT","SHOWCASE"] as const;
export const CARDS=["MATTE","GLASS","SOLID"] as const;
export const LINK_TYPES=["TWITCH","TELEGRAM","YOUTUBE","TIKTOK","OTHER"] as const;
export const VISIBILITY={showDiscordUsername:"Discord username",showDiscordId:"Discord ID",showGameNickname:"Игровой ник",showStaticId:"Static ID",showBirthday:"Дата рождения",showCharacters:"Дополнительные персонажи",showFamily:"Семья",showRank:"Ранг",showCoins:"Coins",showVoiceTime:"Время в голосовых",showGames:"Коллекция игр",showSocialLinks:"Ссылки",showBadges:"Бейджи"} as const;
export type ProfileLink={type:typeof LINK_TYPES[number];label:string;url:string;enabled:boolean;sortOrder:number};
export type ProfileCharacter={name:string;staticId:string;enabled:boolean;sortOrder:number};
export type ProfileSettings={profileTopColor:string;profileBottomColor:string;customStaticId:string|null;customGameNickname:string|null;characters:ProfileCharacter[];theme:typeof THEMES[number];accentColor:AccentColor;bannerPreset:typeof BANNERS[number];customBannerUrl:string|null;avatarFrame:AvatarFrame;avatarFrameColor:`#${string}`|null;cardStyle:typeof CARDS[number];bio:string;customStatus:string;layout:typeof LAYOUTS[number];selectedBadges:string[];games:string[];favoriteGame:string|null;links:ProfileLink[]}&Record<keyof typeof VISIBILITY,boolean>;
export function defaultSettings():ProfileSettings{return {profileTopColor:DEFAULT_PROFILE_TOP,profileBottomColor:DEFAULT_PROFILE_BOTTOM,customStaticId:null,customGameNickname:null,characters:[],theme:"DEFAULT",accentColor:"THEME",bannerPreset:"DEFAULT",customBannerUrl:null,avatarFrame:"NONE",avatarFrameColor:null,cardStyle:"MATTE",bio:"",customStatus:"",layout:"CLASSIC",showDiscordUsername:true,showDiscordId:false,showGameNickname:true,showStaticId:false,showBirthday:false,showCharacters:false,showFamily:true,showRank:true,showCoins:false,showVoiceTime:false,showGames:true,showSocialLinks:true,showBadges:true,selectedBadges:[],games:[],favoriteGame:null,links:[]};}
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))throw Error("Некорректные настройки.");return v as Record<string,unknown>;}
function choice<T extends string>(v:unknown,list:readonly T[]):T{if(typeof v!=="string"||!list.includes(v as T))throw Error("Выберите значение из доступных вариантов.");return v as T;}
function text(v:unknown,max:number){if(typeof v!=="string"||v.length>max||/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))throw Error(`Допустим обычный текст до ${max} символов, без HTML.`);return v.trim();}
export function profileUrl(v:unknown,banner=false){const raw=text(v,1000);if(!raw)return "";let u:URL;try{u=new URL(raw);}catch{throw Error("Некорректная ссылка.");}if(!["http:","https:"].includes(u.protocol)||u.username||u.password)throw Error("Разрешены только http/https ссылки без пароля.");
 if(banner){const h=u.hostname.toLowerCase();if(h==="localhost"||h.endsWith(".localhost")||h.endsWith(".local")||h.includes(":")||/^\d+(\.\d+)*$/.test(h)||!h.includes(".")||! /\.(png|jpe?g|webp|gif|avif)$/i.test(u.pathname))throw Error("Баннер: публичная ссылка на PNG, JPG, WebP, GIF или AVIF.");}
 return u.href;
}
export function validateSettings(value:unknown,availableBadges:readonly string[]):ProfileSettings{const v=record(value),defaults=defaultSettings();if(Object.keys(v).some(k=>!(k in defaults)))throw Error("Неизвестное поле настроек. Чужой userId передавать нельзя.");
 const array=(x:unknown,max:number)=>{if(!Array.isArray(x)||x.length>max)throw Error("Слишком много элементов.");return x;};
 const selectedBadges=array(v.selectedBadges,12).map(x=>{if(typeof x!=="string"||!availableBadges.includes(x))throw Error("Этот бейдж вам недоступен.");return x;});
 if(new Set(selectedBadges).size!==selectedBadges.length)throw Error("Повторяющиеся элементы.");
 const {games,favoriteGame}=validateGameCollection(v.games,v.favoriteGame);
 const links=array(v.links,5).map(raw=>{const l=record(raw);if(Object.keys(l).some(k=>!["type","label","url","enabled","sortOrder"].includes(k))||typeof l.enabled!=="boolean"||!Number.isInteger(l.sortOrder)||Number(l.sortOrder)<0||Number(l.sortOrder)>100)throw Error("Проверьте ссылку и порядок.");const url=profileUrl(l.url);if(!url)throw Error("Введите адрес ссылки.");return {type:choice(l.type,LINK_TYPES),label:text(l.label,40),url,enabled:l.enabled,sortOrder:Number(l.sortOrder)};});
 const visibility={...defaults};for(const key of Object.keys(VISIBILITY) as (keyof typeof VISIBILITY)[]){if(v[key]!==undefined&&typeof v[key]!=="boolean")throw Error("Некорректная видимость.");visibility[key]=v[key]===undefined?defaults[key]:v[key];}
 const characters=array(v.characters,8).map(raw=>{const c=record(raw);if(typeof c.enabled!=="boolean"||typeof c.sortOrder!=="number"||!Number.isInteger(c.sortOrder)||c.sortOrder<0||c.sortOrder>100)throw Error("Проверьте персонажей.");return {name:text(c.name,60),staticId:text(c.staticId,30),enabled:c.enabled,sortOrder:c.sortOrder};});
 return {...visibility,profileTopColor:normalizeProfileColor(v.profileTopColor,DEFAULT_PROFILE_TOP),profileBottomColor:normalizeProfileColor(v.profileBottomColor,DEFAULT_PROFILE_BOTTOM),customStaticId:v.customStaticId?text(v.customStaticId,30):null,customGameNickname:v.customGameNickname?text(v.customGameNickname,32):null,characters,theme:choice(v.theme,THEMES),accentColor:normalizeAccent(v.accentColor),bannerPreset:choice(v.bannerPreset,BANNERS),customBannerUrl:v.customBannerUrl?profileUrl(v.customBannerUrl,true):null,...normalizeFrame(v.avatarFrame,v.avatarFrameColor),cardStyle:choice(v.cardStyle,CARDS),layout:choice(v.layout,LAYOUTS),bio:text(v.bio,300),customStatus:text(v.customStatus,60),selectedBadges,games,favoriteGame,links};
}
export function storedVisibility(row: Record<string, unknown>) {
  const settings = defaultSettings();
  for (const key of Object.keys(VISIBILITY) as (keyof typeof VISIBILITY)[]) {
    settings[key] = row[key] === true;
  }
  return settings;
}

export type ProfileData={rankRoleIds?:Record<string,string>;rankColors?:Record<string,string>;displayName:string;avatarUrl:string|null;username?:string;discordId?:string;birthday?:string|null;gameNickname?:string|null;staticId?:string|null;characters?:ProfileCharacter[];families?:string[];ranks?:string[];coins?:string;voiceTime?:string;availableBadges?:string[]};
export function profileProjection(profile:ProfileData,settings:ProfileSettings,ownerPreview=false){const data:ProfileData={displayName:profile.displayName,avatarUrl:profile.avatarUrl,birthday:ownerPreview||settings.showBirthday?profile.birthday??null:null};const mappings={showDiscordUsername:"username",showDiscordId:"discordId",showGameNickname:"gameNickname",showStaticId:"staticId",showFamily:"families",showRank:"ranks",showCoins:"coins",showVoiceTime:"voiceTime"} as const;for(const [flag,key] of Object.entries(mappings) as [keyof typeof mappings,typeof mappings[keyof typeof mappings]][])if(ownerPreview||settings[flag])Object.assign(data,{[key]:profile[key]});
 if(ownerPreview||settings.showRank){
   data.rankRoleIds=profile.rankRoleIds;
   const visibleRoleIds=new Set(Object.values(profile.rankRoleIds??{}));
   data.rankColors=Object.fromEntries(Object.entries(profile.rankColors??{}).filter(([id])=>visibleRoleIds.has(id)));
 }
 if(ownerPreview||settings.showCharacters){const characters=settings.characters.filter(character=>character.enabled).sort((a,b)=>a.sortOrder-b.sortOrder);if(characters.length)data.characters=characters;}
 const visible = {
   profileTopColor: settings.profileTopColor, profileBottomColor: settings.profileBottomColor,
   theme: settings.theme, accentColor: settings.accentColor, avatarFrame: settings.avatarFrame, avatarFrameColor: settings.avatarFrameColor,
   customBannerUrl: settings.customBannerUrl, bannerPreset: settings.bannerPreset,
   bio: settings.bio, customStatus: settings.customStatus, showBirthday: ownerPreview || settings.showBirthday,
   selectedBadges: ownerPreview || settings.showBadges ? settings.selectedBadges.filter(b => profile.availableBadges?.includes(b)) : [],
   links: ownerPreview || settings.showSocialLinks ? settings.links.filter(link => link.enabled) : [],
   games: ownerPreview || settings.showGames ? settings.games : [],
   favoriteGame: ownerPreview || settings.showGames ? settings.favoriteGame : null,
 };
 return {profile:data,settings:visible};}
