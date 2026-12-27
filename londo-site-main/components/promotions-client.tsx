"use client";
import { DeleteApplication } from "@/components/applications/delete-application";

import { useRequestLock } from "@/components/use-request-lock";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useEffect,useState} from "react";
import {ApplicationDetail} from "./promotions/application-detail";
import {PromotionSettings} from "./promotions/settings";
import {Badge,date,Empty,Field,Icon,memberName,type Data,type Family,type Options} from "./promotions/ui";

// Read existing cursor pages so statistics and filters cover the same complete dataset.
async function fetchData(api:string,signal?:AbortSignal):Promise<Data>{
 let result:Data|null=null,cursor:string|null=null;const seen=new Set<string>();
 do {const response=await fetch(api+(cursor?`?cursor=${encodeURIComponent(cursor)}`:""),{cache:"no-store",signal});const body=await response.json();if(!response.ok)throw new Error(body.error||"Не удалось загрузить заявки.");const page=body as Data;if(result){result.applications.push(...page.applications);result.nextCursor=page.nextCursor;}else result=page;cursor=page.nextCursor;if(cursor&&seen.has(cursor))throw new Error("Не удалось загрузить историю. Повторите обновление.");if(cursor)seen.add(cursor);}while(cursor);
 return result!;
}
export function PromotionsClient({family,admin,availableFamilies,canDelete}:{canDelete:boolean;family:Family;admin:boolean;availableFamilies:readonly Family[]}){
 const search=useSearchParams(),applicationId=search.get("application");
 const [data,setData]=useState<Data|null>(null),[options,setOptions]=useState<Options>({roles:[],channels:[]}),[tab,setTab]=useState("PENDING"),[message,setMessage]=useState<{text:string;error:boolean}|null>(null),[busy, beginRequest, endRequest] = useRequestLock(),[rankFilter,setRankFilter]=useState(""),[userFilter,setUserFilter]=useState(""),[loading,setLoading]=useState(true);
 const api=`/api/promotions/${family.toLowerCase()}`,base=`/${family.toLowerCase()}/promotions`;
 useEffect(()=>{const controller=new AbortController();fetchData(api,controller.signal).then(setData).catch(error=>{if(!controller.signal.aborted)setMessage({text:error.message,error:true});}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[api]);
 const [optionsFailed, setOptionsFailed] = useState(false);
 const [retry, setRetry] = useState(0);
 useEffect(() => {
   if (!admin) return;
   const controller = new AbortController();
   fetch(`${api}?mode=options`, { signal: controller.signal, cache: "no-store" })
     .then(async response => {
       if (!response.ok) throw new Error("Discord unavailable");
       const result = await response.json();
       if (!controller.signal.aborted) {
         setOptions(result);
         setOptionsFailed(false);
       }
     })
     .catch(() => { if (!controller.signal.aborted) setOptionsFailed(true); });
   return () => controller.abort();
 }, [api, admin, retry]);
 async function refresh(){if (!beginRequest()) return;setMessage(null);try{setData(await fetchData(api));if(admin){const response=await fetch(`${api}?mode=options`);if(!response.ok)throw Error("Роли и каналы недоступны. Проверьте подключение бота.");setOptions(await response.json());setOptionsFailed(false);}}catch(error){setMessage({text:error instanceof Error?error.message:"Не удалось обновить данные.",error:true});}finally{endRequest();}}
 async function run(body:object){if (!beginRequest()) return false;setMessage(null);try{const response=await fetch(api,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error||"Не удалось сохранить изменения.");setData(await fetchData(api));setMessage({text:result.warning||"Изменения сохранены.",error:false});return true;}catch(error){setMessage({text:error instanceof Error?error.message:"Ошибка соединения.",error:true});return false;}finally{endRequest();}}
 const apps=data?.applications??[],selected=apps.find(a=>a.id===applicationId);
 const visible=apps.filter(a=>(tab==="history"||(tab==="PENDING"?["PENDING","APPROVING"].includes(a.status):a.status===tab))&&(!rankFilter||a.rankId===rankFilter)&&(!userFilter||[a.discordUserId,a.identitySnapshot.displayName,a.identitySnapshot.username,a.identitySnapshot.gameNickname].join(" ").toLowerCase().includes(userFilter.toLowerCase().trim())));
 const filtered=!!rankFilter||!!userFilter;
 const tabTitles:Record<string,string>={PENDING:"Ожидают рассмотрения",APPROVED:"Одобренные заявки",REJECTED:"Отклонённые заявки",history:"История заявок"};
 return <div className={admin ? "ld-promotions-root" : "ld-promotions-root londo-ui-surface"} data-family={family} aria-busy={busy||loading}>
  {!applicationId&&<>{!admin && <Link className="ld-promotions-back londo-ui-button" href={`/${family.toLowerCase()}`}><Icon name="back"/>Панель сервера</Link>}<header className="ld-promotions-hero"><div className="ld-promotions-heroCopy"><p className={`ld-promotions-eyebrow londo-ui-eyebrow`}>{family}</p><h1 className="londo-ui-title">{admin?"Настройки повышений":"Повышения"}</h1><p className="londo-ui-description">{admin?"Ранги, критерии и формы заявок вашей семьи":"Управление заявками на повышение и должности семьи"}</p></div>{availableFamilies.length>1&&<nav className="ld-promotions-familySwitch" aria-label="Выбор сервера">{availableFamilies.map(f=><Link key={f} aria-current={f===family?"page":undefined} href={admin?`/promotions/admin?family=${f}`:`/${f.toLowerCase()}/promotions`}>{f}</Link>)}</nav>}</header></>}
  {message&&<p className="ld-promotions-notice" data-tone={message.error?"error":"info"} role={message.error?"alert":"status"}>{message.text}</p>}
  {loading?<div className="ld-promotions-loading" role="status">Загружаем {admin?"настройки":"заявки"}…</div>:!data?<Empty title="Не удалось загрузить раздел" description="Проверьте соединение и повторите загрузку."><button className="ld-promotions-button" onClick={refresh} disabled={busy}><Icon name="refresh"/>Повторить</button></Empty>:applicationId?selected?<><div className="float-right"><button className="ld-promotions-iconButton" title="Обновить заявку" aria-label="Обновить заявку" onClick={refresh} disabled={busy}><Icon name="refresh"/></button></div><ApplicationDetail key={selected.id} application={selected} family={family} backHref={base} busy={busy} run={run}/>{canDelete && selected.status!=="APPROVING" && <DeleteApplication kind="promotion" id={selected.id} version={selected.status}/>}</>:<Empty title="Заявка не найдена" description="Эта заявка недоступна в выбранной семье."><Link className="ld-promotions-button" href={base}>К заявкам</Link></Empty>:admin?<PromotionSettings data={data} family={family} options={options} optionsFailed={optionsFailed} retryOptions={() => {setOptionsFailed(false); setRetry(value => value + 1);}} busy={busy} run={run}/>:<>
   <section className="ld-promotions-stats" aria-label="Статистика заявок">{([{label:"Ожидают",count:apps.filter(a=>["PENDING","APPROVING"].includes(a.status)).length,icon:"clock"},{label:"Одобрено",count:apps.filter(a=>a.status==="APPROVED").length,icon:"check"},{label:"Отклонено",count:apps.filter(a=>a.status==="REJECTED").length,icon:"close"},{label:"Всего",count:apps.length,icon:"list"}] as const).map(stat=><div key={stat.label} className="ld-promotions-stat"><div><p>{stat.label}</p><strong>{stat.count}</strong></div><span className="ld-promotions-statIcon"><Icon name={stat.icon}/></span></div>)}</section>
   <div className="ld-promotions-toolbar"><nav className="ld-promotions-tabs" aria-label="Статусы заявок">{[["PENDING","Ожидают"],["APPROVED","Одобренные"],["REJECTED","Отклонённые"],["history","История"]].map(([key,title])=><button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{title}</button>)}</nav><div className="ld-promotions-actions"><button className="ld-promotions-iconButton" title="Обновить заявки" aria-label="Обновить заявки" disabled={busy} onClick={refresh}><Icon name="refresh"/></button></div></div>
   <section className="ld-promotions-filters" aria-label="Фильтры заявок"><Field title="Ранг"><select value={rankFilter} onChange={e=>setRankFilter(e.target.value)}><option value="">Все ранги</option>{Array.from(new Map([...data.ranks.map(r=>[r.id!,r.name] as const),...apps.map(a=>[a.rankId,a.rankName] as const)]).entries()).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></Field><Field title="Поиск участника"><span className="ld-promotions-searchInput"><Icon name="search"/><input value={userFilter} onChange={e=>setUserFilter(e.target.value)} placeholder="Discord ID, имя или nickname…"/></span></Field><button className="ld-promotions-button" disabled={!filtered} onClick={()=>{setRankFilter("");setUserFilter("");}}>Сбросить</button></section>
   <div className="ld-promotions-resultsHead"><strong>{tabTitles[tab]} <span className="text-muted">· {visible.length}</span></strong><span>Время — Москва (МСК)</span></div>
   {!visible.length?<Empty title={filtered?"Ничего не найдено":tab==="PENDING"?"Нет заявок на рассмотрение":tab==="APPROVED"?"Одобренных заявок пока нет":tab==="REJECTED"?"Отклонённых заявок пока нет":"История пока пуста"} description={filtered?"Попробуйте другой ранг, имя участника или сбросьте фильтры.":`Новые заявки на повышение ${family} появятся здесь после отправки через Discord.`}>{filtered&&<button className="ld-promotions-button" onClick={()=>{setRankFilter("");setUserFilter("");}}>Сбросить фильтры</button>}</Empty>:<div className="ld-promotions-cards">{visible.map(a=><article className="ld-promotions-card" key={a.id}><div className="ld-promotions-cardTop"><div className="ld-promotions-person"><span className="ld-promotions-avatar" aria-hidden="true">{memberName(a).slice(0,1).toUpperCase()}</span><div><h2>{memberName(a)}{a.identitySnapshot.staticId&&<> <span className="text-muted">| {a.identitySnapshot.staticId}</span></>}</h2><p>{a.identitySnapshot.username?`@${a.identitySnapshot.username}`:a.identitySnapshot.displayName}</p></div></div><Badge status={a.status}/></div><dl className="ld-promotions-facts"><div><dt>Текущий ранг</dt><dd>{a.currentRank||"Не определён"}</dd></div><div><dt>Запрашивает</dt><dd className="ld-promotions-requested">{a.rankName}</dd></div><div><dt>Подано</dt><dd>{date(a.createdAt)}</dd></div></dl><footer className="ld-promotions-cardFooter"><span className="ld-promotions-familyPill">{family}</span><Link className="ld-promotions-openLink" href={`${base}?application=${encodeURIComponent(a.id)}`}>Открыть заявку<Icon name="arrow" size={16}/></Link></footer></article>)}</div>}
  </>}
 </div>;
}
