import Link from "next/link";
import type {SessionUser} from "@/lib/auth/session";
import {prisma} from "@/lib/db/prisma";
import {processTeamForm} from "@/lib/team/actions";
import {actions,eligibility,labels,questions,type Kind} from "@/lib/team/rules";
import {getDiscordMemberRoleIds} from "@/lib/discord/client";

const gold="rounded-xl bg-[#e6b77a] px-5 py-3 font-semibold text-black";
const outline="rounded-xl border border-white/15 px-4 py-3 hover:border-[#e6b77a]";
const field="mt-2 w-full rounded-xl border border-white/15 bg-black/30 p-3 text-white";
const buttons:Record<string,string>={REVIEW:"Взять в работу",CALL:"Вызвать на обзвон",INTERVIEWED:"Подтвердить проведение обзвона",APPROVED:"Принять",REJECTED:"Отказать"};
export function ApplyTabs({kind}:{kind?:Kind}){
  return <nav className="flex flex-wrap gap-2 mb-6" aria-label="Направление повышения">
    <Link className={!kind?gold:outline} href="/promotions/apply">Повышение ранга</Link>
    <Link className={kind==="recruit"?gold:outline} href="?kind=recruit">Стать рекрутом</Link>
    <Link className={kind==="media"?gold:outline} href="?kind=media">Стать медиа</Link>
  </nav>;
}
export async function TeamApplications({user,kind,review=false,error}:{user:SessionUser;kind:Kind;review?:boolean;error?:string}){
  const rows=await prisma.teamApplication.findMany({
    where:{kind,...(review?{}:{discordId:user.discordId})},include:{events:{orderBy:{createdAt:"asc"}}},
    orderBy:{createdAt:"desc"}
  });
  const active=rows.filter(r=>!["APPROVED","REJECTED"].includes(r.status));
  const history=rows.filter(r=>!active.includes(r));
  const problem=review||active.length?null:await getDiscordMemberRoleIds(user.discordId)
    .then(ids=>eligibility(kind,ids)).catch(()=>"Не удалось проверить роли Discord. Повторите позже.");
  return <section className="grid gap-5 max-w-3xl">
    <header><p className="londo-ui-eyebrow">LONDO · MEMPHIS</p>
    <h1 className="text-3xl font-semibold mt-2">{review?(kind==="recruit"?"Заявки на рекрута":"Заявки на медиа"):kind==="recruit"?"Набор рекрутов":"Медиа LONDO"}</h1>
    {!review && <p className="mt-3 text-muted">{kind==="recruit"?"С ранга Londo. После анкеты куратор пригласит вас на обзвон в Discord. При одобрении вы сохраните свой ранг.":"Расскажите о своём канале и покажите примеры работ. Заявку рассмотрят овнеры семьи."}</p>}</header>
    {error && <p role="alert" className="text-red-300">{error.slice(0,220)}</p>}
    {problem && <p>{problem}</p>}
    {!review && !active.length && !problem && <form action={processTeamForm} className="grid gap-5 londo-ui-surface p-6">
      <input type="hidden" name="kind" value={kind}/><input type="hidden" name="action" value="NEW"/>
      {questions[kind].map((q,i)=><label key={q}>{q}<textarea className={field} required maxLength={600} rows={3} name={"answer"+i}/></label>)}
      <p className="text-muted">Откройте личные сообщения от участников сервера, чтобы получать обновления от бота.</p>
      <button className={gold}>Отправить заявку</button></form>}
    {review && !active.length && <p>Открытых заявок пока нет.</p>}
    {[...active,...history].map(row=>{
      const mine=user.discordId===row.discordId;
      const pending=row.events.some(e=>!e.sent);
      const allowed=review && !mine && !pending && (!row.reviewer || row.reviewer===user.discordId);
      return <article key={row.id} className="londo-ui-surface p-5 grid gap-4 min-w-0">
        <div><p className="text-[#e6b77a]">{labels[row.status]}</p><h2 className="text-xl font-semibold break-words">{row.name}</h2>
        <p className="text-muted">{row.createdAt.toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} МСК</p></div>
        <details><summary className="cursor-pointer">Анкета и история</summary>
        {questions[kind].map((q,i)=><div className="my-4" key={q}><strong>{q}</strong><p className="whitespace-pre-wrap break-words">{row.answers[i]}</p></div>)}
        {row.events.map(e=><p className="text-muted" key={e.id}>{e.createdAt.toLocaleString("ru-RU",{timeZone:"Europe/Moscow"})} · {labels[e.status]} {e.dmFailed?"· ЛС не доставлено":""}</p>)}</details>
        {row.reason && <p>Причина отказа — {row.reason}</p>}
        {row.reviewer && <a href={"https://discord.com/users/"+row.reviewer}>Ответственный в Discord ↗</a>}
        {pending && <p>Ожидаем отправки сообщения в Discord. Обновите страницу позже.</p>}
        <div className="flex flex-wrap gap-2">{[row.chat,row.voice].map((id,i)=>id && <a className={outline} key={id} href={`https://discord.com/channels/${process.env.DISCORD_GUILD_ID}/${id}`} target="_blank" rel="noreferrer">{i?"Обзвон":"Чат заявки"} ↗</a>)}</div>
        {allowed && actions(kind,row.status).map(action=><form key={action} action={processTeamForm} className="grid gap-2">
          <input type="hidden" name="kind" value={kind}/><input type="hidden" name="id" value={row.id}/><input type="hidden" name="action" value={action}/>
          {action==="REJECTED" && <textarea aria-label="Причина отказа" placeholder="Причина отказа" required maxLength={500} name="reason" className={field}/>}
          <button className={action==="REJECTED"?outline:gold}>{buttons[action]}</button>
        </form>)}
      </article>;
    })}
  </section>;
}
