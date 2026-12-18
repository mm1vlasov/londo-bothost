"use client";
import {RankLabel} from "@/components/rank-label";
import {FamilyServerIcon} from "@/components/family-server-icon";
import { gameLabel } from "@/lib/profile-customization/games";
import Image from "next/image";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { profileUrl, type ProfileData, type ProfileSettings, type profileProjection } from "@/lib/profile-customization/settings";

import {framePresentation} from "@/lib/profile-customization/frames";
import {profileNameStyle} from "@/lib/profile-customization/name-accent";
import {profileAppearance} from "@/lib/profile-customization/surface-colors";
export {PROFILE_COLORS} from "@/lib/profile-customization/colors";
type DisplaySettings = ReturnType<typeof profileProjection>["settings"];
export type ProfileViewProps = { profile: ProfileData; settings: DisplaySettings; owner?: boolean; discordRoles?: string[] };
function profileStyle(settings: DisplaySettings): CSSProperties { return profileAppearance(settings) as CSSProperties; }
const familyArt: Record<string, string> = { MEMPHIS: "/branding/memphis-server.png" };
const gameArt: Record<string, string> = { GTA_V: "/games/gta5.png", CS2: "/games/counter_strike2.svg", VALORANT: "/games/valorant.png", DOTA_2: "/games/dota2.png", MINECRAFT: "/games/minecraft.png", RUST: "/games/rust.png", APEX: "/games/apex_legends.png", FORTNITE: "/games/fortnite.png" };
function safeUrl(value: string | null, banner = false) { try { return value ? profileUrl(value, banner) : null; } catch { return null; } }
function ProfileRank({rank,profile}:{rank:string;profile:ProfileData}) {
  const family = rank.startsWith("MEMPHIS · ") ? "MEMPHIS" : null;
  const label = family ? rank.slice(family.length + 3) : rank;
  return <span className="inline-flex items-center gap-1.5">{family && <FamilyServerIcon family={family} size="inline" />}<RankLabel roleId={profile.rankRoleIds?.[rank]} colors={profile.rankColors}>{label}</RankLabel></span>;
}
function ProfileName({profile}:{profile:ProfileData}){return <>{profile.gameNickname||profile.displayName}{profile.staticId&&<span className="ld-profile-view-staticId"> | #{profile.staticId}</span>}</>;}

export function ProfileBanner({ settings, mini = false }: { settings: DisplaySettings; mini?: boolean }) {
  const custom = safeUrl(settings.customBannerUrl, true);
  const [failed, setFailed] = useState<string | null>(null);
  return <div className="ld-profile-view-banner" data-mini={mini} data-preset={custom && custom !== failed ? "CUSTOM" : settings.bannerPreset}>
    {custom && custom !== failed ? <Image src={custom} alt="" fill unoptimized referrerPolicy="no-referrer" onError={() => setFailed(custom)} sizes="(max-width: 768px) 100vw, 1240px" /> : <>
      <div className="ld-profile-view-bannerType" aria-hidden="true">LONDO</div>
      {settings.bannerPreset !== "NONE" && <Image className="ld-profile-view-bannerArt" src="/branding/londo-logo.png" alt="" width={600} height={600} priority={!mini} />}
    </>}
    {!mini && settings.bannerPreset !== "NONE" && <div className="ld-profile-view-bannerCaption"><span>THE PEOPLE MAKE THE FAMILY.</span><span>LOS SANTOS / LONDO</span></div>}
  </div>;
}

export function ProfileAvatar({ profile, frame, frameColor, small = false }: { profile: ProfileData; frame: ProfileSettings["avatarFrame"]; frameColor?: string | null; small?: boolean }) {
  const decoration=framePresentation(frame,frameColor);
  const url = safeUrl(profile.avatarUrl);
  const [failed, setFailed] = useState<string | null>(null);
  return <span className="ld-profile-view-avatar" data-frame={decoration.style} data-small={small} style={{"--frame-color":decoration.color} as CSSProperties}>{url && url !== failed ? <Image src={url} alt="" width={144} height={144} unoptimized referrerPolicy="no-referrer" onError={() => setFailed(url)} /> : <span aria-hidden="true">{profile.displayName.slice(0, 1)}</span>}</span>;
}

export function ProfileBadges({ badges }: { badges: string[] }) {
  if (!badges.length) return null;
  return <div className="ld-profile-view-badges" aria-label="Бейджи участника">{badges.map(b => <span key={b} className="ld-profile-view-badge" tabIndex={0} data-badge={b} aria-label={`Бейдж ${b}`}>
    {familyArt[b] ? <Image src={familyArt[b]} alt="" width={22} height={22} /> : b === "LND" ? <Image src="/branding/londo-logo.png" alt="" width={22} height={22} /> : <span className="ld-profile-view-badgeSymbol" aria-hidden="true">{b === "КУРАТОР РЕКРУТОВ" ? "★" : ["MAIN","LEGEND","ELITE"].includes(b) ? "✦" : b === "OWNER" ? "♜" : "L"}</span>}
    <span>{b === "LND" ? "LONDO" : b === "КУРАТОР РЕКРУТОВ" ? "Chief Recruit" : b}</span><span className="ld-profile-view-tooltip">{b === "LND" ? "Участник семьи LONDO" : b === "MAIN" ? "Основной ранг · Main" : b}</span>
  </span>)}</div>;
}

/** Public callers must pass the server-side profileProjection, never raw private data. */
export function ProfileView({profile, settings, owner=false, discordRoles=[]}: ProfileViewProps) {
 const families=profile.families ?? [];
 const visibleDiscordRoles=discordRoles.filter(role=>role.trim().toLocaleLowerCase("ru-RU")!=="memphis");
 const hasDetails=Boolean(settings.bio || settings.links.length || settings.games.length || profile.characters?.length || families.length || profile.ranks?.length || discordRoles.length || profile.coins !== undefined || profile.voiceTime !== undefined || owner);
 return <div className="ld-profile-view-scope" data-profile-customization="true" style={profileStyle(settings)}>      <article className="ld-profile-view-profile" data-layout="CLASSIC" data-card="MATTE" aria-label="Профиль участника LONDO">
        <ProfileBanner settings={settings} />
        <div className="ld-profile-view-identity" data-ui-profile="identity">
          <div className="ld-profile-view-avatarButton"><ProfileAvatar profile={profile} frame={settings.avatarFrame} frameColor={settings.avatarFrameColor} /></div>
          <div className="ld-profile-view-identityTop"><span className="ld-profile-view-eyebrow">LONDO / ЛИЧНОЕ ПРОСТРАНСТВО</span>{owner && <Link className="ld-profile-view-editButton" href="/profile/customize">Настроить профиль ↗</Link>}</div>
          <div className="ld-profile-view-identityRow"><div><h2 className="ld-profile-view-displayName" style={profileNameStyle(settings.accentColor)}><ProfileName profile={profile}/></h2><div className="ld-profile-view-handles">{profile.username && <span>@{profile.username}</span>}{settings.showBirthday && profile.birthday && <span>День рождения: {profile.birthday}</span>}</div></div><ProfileBadges badges={settings.selectedBadges} /></div>
          {settings.customStatus && <p className="ld-profile-view-status"><span aria-hidden="true">“</span>{settings.customStatus}<small>Личный статус</small></p>}
        </div>

        {hasDetails && <div className="ld-profile-view-body" data-ui-profile="body" data-sidebar={Boolean(settings.links.length || settings.games.length)}>
          <div className="ld-profile-view-mainColumn">
            {settings.bio ? <section className="ld-profile-view-about"><h2>За ником — человек.</h2><p className="ld-profile-view-eyebrow">О СЕБЕ</p><p className="ld-profile-view-bio">{settings.bio}</p></section> : owner && <section className="ld-profile-view-about"><h2>Твоя история начинается здесь.</h2><Link className="ld-profile-view-textLink" href="/profile/customize">Добавить информацию о себе ↗</Link></section>}
            {(families.length > 0 || Boolean(profile.ranks?.length) || visibleDiscordRoles.length > 0) && <section className="ld-profile-view-familySection"><h2 className="ld-profile-view-sectionTitle">Место в семье <span>LONDO COMMUNITY</span></h2>
              {families.map(f => <div key={f} className="ld-profile-view-family" data-family={f}>{familyArt[f] && <Image src={familyArt[f]} alt="" width={52} height={52} />}<div><span className="ld-profile-view-micro">СЕРВЕР</span><h3>{f}</h3></div>{profile.ranks?.filter(r => r.startsWith(`${f} · `)).map(r => <div className="ld-profile-view-rank" key={r}><span className="ld-profile-view-micro">РАНГ</span><strong><RankLabel roleId={profile.rankRoleIds?.[r]} colors={profile.rankColors}>{r.split(" · ").slice(1).join(" · ")}</RankLabel></strong></div>)}</div>)}
              {!families.length && profile.ranks?.map(r => <p key={r}><ProfileRank rank={r} profile={profile} /></p>)}
             </section>}
            {profile.characters?.length ? (
              <section className="ld-profile-view-familySection">
                <h2 className="ld-profile-view-sectionTitle">Дополнительные персонажи <span>СТАТИКИ</span></h2>
                <div className="ld-profile-view-connections">
                  {profile.characters.map(c => (
                    <div key={`${c.name}-${c.staticId}`} className="flex items-center justify-between border-t border-edge py-3 text-sm">
                      <span>{c.name}</span><strong className="text-accent-soft">Статик #{c.staticId}</strong>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
            {profile.voiceTime !== undefined || profile.coins !== undefined ? (
              <dl className="ld-profile-view-stats">
                {profile.voiceTime !== undefined && <div><dt>В ГОЛОСОВЫХ</dt><dd>{profile.voiceTime}</dd><span>Время вместе</span></div>}
                {profile.coins !== undefined && <div><dt>LONDO COINS</dt><dd>{profile.coins}<small aria-label="монет"><svg viewBox="0 0 28 28" aria-hidden="true"><ellipse cx="14" cy="20" rx="9" ry="4.5" fill="#9d622d" /><path d="M5 16v4c0 2.5 4 4.5 9 4.5s9-2 9-4.5v-4" fill="#d99b45" stroke="#f1c477" strokeWidth="1" /><ellipse cx="14" cy="16" rx="9" ry="4.5" fill="#f1bc59" stroke="#ffe09a" strokeWidth="1" /><circle cx="14" cy="16" r="3" fill="none" stroke="#bd792d" strokeWidth="1" /></svg></small></dd><span>Баланс участника</span></div>}
              </dl>
            ) : null}
          </div>
          {(settings.links.length > 0 || settings.games.length > 0) && <aside className="ld-profile-view-sideColumn">
            {settings.links.length > 0 && <section><h2 className="ld-profile-view-sectionTitle">Социальные сети <span>СВЯЗИ</span></h2><div className="ld-profile-view-connections">{settings.links.slice().sort((a,b) => a.sortOrder-b.sortOrder).map((l,i) => { const url = safeUrl(l.url); return url && <a key={`${l.type}-${i}`} href={url} target="_blank" rel="noopener noreferrer nofollow ugc"><span className="ld-profile-view-connectionIcon" aria-hidden="true">{l.type === "TWITCH" ? "↳" : l.type === "TELEGRAM" ? "↗" : "▷"}</span><span><small>{l.type}</small><strong>{l.label || l.type}</strong></span><span aria-hidden="true">↗</span></a>; })}</div></section>}
            {settings.games.length > 0 && <section className="ld-profile-view-gamesSection"><h2 className="ld-profile-view-sectionTitle">В моей коллекции <span>ИГРЫ</span></h2><ol className="ld-profile-view-games">{settings.games.map((g,i) => <li key={g}><span className="ld-profile-view-gameNumber">{String(i+1).padStart(2,"0")}</span><span className="ld-profile-view-gameInfo">{gameArt[g] && <Image className="ld-profile-view-gameIcon" src={gameArt[g]} alt="" width={28} height={28} />}<span>{gameLabel(g)}</span></span>{g === settings.favoriteGame && <span className="ld-profile-view-favorite" title="Любимая игра" aria-label="Любимая игра">★</span>}</li>)}</ol><p className="ld-profile-view-subtle">Выбор участника, не текущая активность.</p></section>}
          </aside>}
        </div>}
      </article>
</div>;
}

/** Reusable presentation only; callers own popover behavior and authorization. */
export function ProfileCard({profile, settings, profileHref}: ProfileViewProps & {profileHref: string}) {
 const href=/^\/profile\/[a-zA-Z0-9_-]{1,64}$/.test(profileHref)?profileHref:"/profile";
 return <div className="ld-profile-view-scope" data-profile-customization="true" style={profileStyle(settings)}><article className="ld-profile-view-compact" aria-label="Карточка участника LONDO"><ProfileBanner settings={settings} mini/><div className="ld-profile-view-compactBody"><ProfileAvatar profile={profile} frame={settings.avatarFrame} frameColor={settings.avatarFrameColor}/><h2 style={profileNameStyle(settings.accentColor)}><ProfileName profile={profile}/></h2>{profile.username&&<p className="ld-profile-view-subtle">@{profile.username}</p>}<ProfileBadges badges={settings.selectedBadges}/>{profile.ranks?.map(r=><p className="ld-profile-view-compactRank" key={r}><RankLabel roleId={profile.rankRoleIds?.[r]} colors={profile.rankColors}>{r}</RankLabel></p>)}{!profile.ranks?.length&&profile.families?.map(f=><p key={f}>{f}</p>)}{settings.customStatus&&<p className="ld-profile-view-compactStatus">{settings.customStatus}</p>}{profile.characters?.map(c=><p className="ld-profile-view-subtle" key={`${c.name}-${c.staticId}`}>{c.name} · #{c.staticId}</p>)}<Link className="ld-profile-view-openProfile" href={href}>Открыть профиль ↗</Link></div></article></div>;
}
