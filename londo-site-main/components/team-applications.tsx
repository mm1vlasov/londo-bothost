import {StatusBadge} from "./applications/status-badge";
import Link from "next/link";
import type {SessionUser} from "@/lib/auth/session";
import {prisma} from "@/lib/db/prisma";
import {TeamControls,TeamFeedback} from "./team-controls";
import {canAccessAdminPanel} from "@/lib/permissions/rbac";
import {actions,eligibility,labels,questions,type Kind} from "@/lib/team/rules";
import {getDiscordMemberRoleIds} from "@/lib/discord/client";

const gold="rounded-xl bg-[#e6b77a] px-5 py-3 font-semibold text-black";
const outline="rounded-xl border border-white/15 px-4 py-3 hover:border-[#e6b77a]";
const field="mt-2 w-full rounded-xl border border-white/15 bg-black/30 p-3 text-white";
export function ApplyTabs({kind}:{kind?:Kind}){
  return <nav className="flex flex-wrap gap-2 mb-6" aria-label="Направление повышения">
    <Link className={!kind?gold:outline} href="/promotions/apply">Повышение ранга</Link>
    <Link className={kind==="recruit"?gold:outline} href="?kind=recruit">Стать рекрутом</Link>
    <Link className={kind==="media"?gold:outline} href="?kind=media">Стать медиа</Link>
  </nav>;
}
export async function TeamApplications({user,kind,review=false,error,tab}:{tab?:string;user:SessionUser;kind:Kind;review?:boolean;error?:string}){
  const rows=await prisma.teamApplication.findMany({
    where:{kind,...(review?{}:{discordId:user.discordId})},include:{events:{orderBy:{createdAt:"asc"}}},
    orderBy:{createdAt:"desc"}
  });
  const active=rows.filter(r=>!["APPROVED","REJECTED"].includes(r.status));
  const history=rows.filter(r=>!active.includes(r));
  const tabs=[
    {key:"new",label:"Новые",rows:active.filter(r=>["NEW","REVIEW"].includes(r.status))},
    {key:"call",label:"На обзвоне",rows:active.filter(r=>["CALL","INTERVIEWED"].includes(r.status))},
    {key:"history",label:"История",rows:history}
  ];
  const selected=tabs.find(t=>t.key===tab) ?? tabs[0];
  const visible=review?selected.rows:[...active,...history];
  const problem=review||active.length?null:await getDiscordMemberRoleIds(user.discordId)
    .then(ids=>eligibility(kind,ids)).catch(()=>"Не удалось проверить роли Discord. Повторите позже.");
  return <section className="grid gap-5 max-w-3xl">
    <TeamFeedback waiting={rows.some(row=>row.events.some(e=>!e.sent || e.nextAttempt))}/>
    <header><p className="londo-ui-eyebrow">LONDO · MEMPHIS</p>
    <h1 className="text-3xl font-semibold mt-2">{review?(kind==="recruit"?"Заявки на рекрута":"Заявки на медиа"):kind==="recruit"?"Набор рекрутов":"Медиа LONDO"}</h1>
    {!review && <p className="mt-3 text-muted">{kind==="recruit"?"С ранга Londo. После анкеты куратор пригласит вас на обзвон в Discord. При одобрении вы сохраните свой ранг.":"Расскажите о своём канале и покажите примеры работ. Заявку рассмотрят овнеры семьи."}</p>}</header>
    {error && <p role="alert" className="text-red-300">{error.slice(0,220)}</p>}
    {problem && <p>{problem}</p>}
    {!review && !active.length && !problem && <TeamControls kind={kind} options={["NEW"]}>
      {questions[kind].map((q,i)=><label key={q}>{q}<textarea className={field} required maxLength={600} rows={3} name={"answer"+i}/></label>)}
      <p className="text-muted">Откройте личные сообщения от участников сервера, чтобы получать обновления от бота.</p>
      </TeamControls>}
    {review && <nav className="londo-ui-tabs flex-wrap" aria-label="Статусы заявок">
      {tabs.map(t=><Link key={t.key} href={`/memphis/team?kind=${kind}&tab=${t.key}`} aria-current={selected.key===t.key?"page":undefined}>{t.label} · {t.rows.length}</Link>)}
    </nav>}
    {review && !visible.length && <div className="londo-ui-empty"><strong>Заявок пока нет</strong>В разделе «{selected.label}» пока пусто.</div>}
    {visible.map(row=>{
      const mine=user.discordId===row.discordId;
      const pending=row.events.some(e=>!e.sent);
      const allowed=review && !mine && !pending && (!row.reviewer || row.reviewer===user.discordId);
      const closed=["APPROVED","REJECTED"].includes(row.status);
      const options=allowed ? actions(kind,row.status) : [];
      if(review && closed && !pending && canAccessAdminPanel(user.effectiveAccess) && user.pinVerified) options.push("DELETE");
      return <article id={"team-"+row.id} key={row.id} className="londo-ui-surface p-5 grid gap-4 min-w-0">
        <div>{row.status==="REVIEW"?<span className="londo-ui-badge" data-tone="warning">На рассмотрении</span>:
          <StatusBadge status={row.status==="APPROVED"?"ACCEPTED":row.status==="REJECTED"?"REJECTED":row.status==="NEW"?"NEW":"CALL"}/>}<h2 className="mt-2 text-xl font-semibold break-words">{row.name}</h2>
        <p className="text-muted">{row.createdAt.toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</p></div>
        <details open={review && !closed}><summary className="cursor-pointer">Анкета и история</summary>
        {questions[kind].map((q,i)=><div className="my-4" key={q}><strong>{q}</strong><p className="whitespace-pre-wrap break-words">{row.answers[i]}</p></div>)}
        {row.events.map(e=><p className="text-muted" key={e.id}>{e.createdAt.toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} · {labels[e.status]} {e.dmFailed?"· ЛС не доставлено":""}</p>)}</details>
        {row.reason && <p>Причина отказа — {row.reason}</p>}
        {row.reviewer && <a href={"https://discord.com/users/"+row.reviewer}>{row.reviewer===user.discordId?"Заявка закреплена за вами":"Ответственный в Discord ↗"}</a>}
        {pending && <p>Ожидаем отправки сообщения в Discord. Статус обновится автоматически.</p>}
        {!closed && (row.chat || row.voice) && <div className="flex flex-wrap gap-2">{[row.chat,row.voice].map((id,i)=>id && <a className={outline} key={id} href={`https://discord.com/channels/${process.env.DISCORD_GUILD_ID}/${id}`} target="_blank" rel="noreferrer">{i?"Обзвон":"Чат заявки"} ↗</a>)}</div>}
        {closed && (row.voice || row.chat) && <p role="status">Бот закрывает каналы Discord…</p>}
        {!!options.length && <TeamControls kind={kind} id={row.id} version={row.updatedAt.toISOString()} options={options}/>}
      </article>;
    })}
  </section>;
}
