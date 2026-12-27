"use client";

import {useEffect,useRef,useState,useTransition,type ReactNode,type FormEvent} from "react";
import {useRouter} from "next/navigation";
import {processTeamForm} from "@/lib/team/actions";
import type {Kind} from "@/lib/team/rules";

const names:Record<string,string>={NEW:"Отправить заявку",REVIEW:"Взять на себя",CALL:"Вызвать на обзвон",APPROVED:"Принять",REJECTED:"Отклонить",DELETE:"Удалить заявку"};
const progress:Record<string,string>={NEW:"Отправляем заявку…",REVIEW:"Закрепляем заявку…",CALL:"Создаём каналы…",APPROVED:"Выдаём роль…",REJECTED:"Отправляем отказ…",DELETE:"Удаляем заявку…"};

export function TeamFeedback({waiting}:{waiting:boolean}){
  const router=useRouter();
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>;
    function show(e:Event){
      setNotice((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer=setTimeout(()=>setNotice(""),5000);
    }
    window.addEventListener("team-result",show);
    return ()=>{clearTimeout(timer);window.removeEventListener("team-result",show);};
  },[]);
  useEffect(()=>{
    if(!waiting) return;
    const timer=setInterval(()=>{if(!document.hidden) router.refresh();},12000);
    return ()=>clearInterval(timer);
  },[waiting,router]);
  return notice?<div role="status" className="fixed bottom-6 right-4 z-[100] max-w-[calc(100vw-2rem)] rounded-2xl border border-emerald-300/25 bg-[#102019] px-5 py-4 text-emerald-100 shadow-xl">{notice}</div>:null;
}

export function TeamControls({kind,id,version,options,children}:{kind:Kind;id?:string;version?:string;options:string[];children?:ReactNode}){
  const [pending,start]=useTransition();
  const [busy,setBusy]=useState("");
  const [confirm,setConfirm]=useState("");
  const [error,setError]=useState("");
  const modal=useRef<HTMLDialogElement>(null);
  const router=useRouter();
  const dialog=confirm==="DELETE"||confirm==="REJECTED";
  function submit(e:FormEvent<HTMLFormElement>,action:string){
    e.preventDefault();
    if(pending) return;
    const data=new FormData(e.currentTarget);
    data.set("action",action);
    data.set("kind",kind);
    data.set("id",id??"");
    data.set("version",version??"");
    setBusy(action);setError("");
    start(async()=>{
      try{
        const result=await processTeamForm(data);
        if(result.error){setError(result.error);return;}
        modal.current?.close();
        window.dispatchEvent(new CustomEvent("team-result",{detail:result.message}));
        if(id && ["CALL","APPROVED","REJECTED"].includes(action)){
          const tab=action==="CALL"?"call":"history";
          router.replace(`/memphis/team?kind=${kind}&tab=${tab}#team-${id}`);
        }else router.refresh();
      }catch{setError("Не удалось получить ответ. Обновите страницу и проверьте статус заявки.");}
    });
  }
  function button(action:string,ask=false){
    const tone=action==="APPROVED"?"londo-button-success":action==="REJECTED"||action==="DELETE"?"londo-button-danger":"londo-button";
    return <button key={action} type={ask?"button":"submit"} disabled={pending}
      onClick={ask?()=>{setError("");setConfirm(action);modal.current?.showModal();}:undefined}
      className={tone+" inline-flex min-h-11 items-center justify-center gap-2 px-4 py-2 text-sm transition active:scale-[.97] disabled:opacity-60 disabled:cursor-wait"}>
      {pending && busy===action?<><span aria-hidden className="size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"/>{progress[action]}</>:names[action]}
    </button>;
  }
  const alert=error?<p role="alert" className="mt-3 text-rose-300">{error}</p>:null;
  if(children) return <form onSubmit={e=>submit(e,"NEW")} aria-busy={pending} className="grid gap-5 londo-ui-surface p-6">{children}{alert}{button("NEW")}</form>;
  return <div aria-busy={pending}>
    <div className="flex flex-wrap gap-3">{options.map(action=>action==="REJECTED"||action==="DELETE"?button(action,true):
      <form key={action} onSubmit={e=>submit(e,action)}>{button(action)}</form>)}</div>
    {!dialog && alert}
    <dialog ref={modal} onCancel={e=>{if(pending)e.preventDefault();}} onClose={()=>{setConfirm("");setError("");}}
      className="m-auto w-[min(92vw,30rem)] rounded-2xl bg-[#111110] text-white backdrop:bg-black/75 backdrop:backdrop-blur-sm" aria-label={names[confirm]}>
      {dialog && <form className="grid gap-4 p-6" onSubmit={e=>submit(e,confirm)}>
        <h3 className="text-xl font-semibold">{names[confirm]}?</h3>
        {confirm==="DELETE"?<p>Анкета и история будут удалены без возможности восстановления. Выданные роли сохранятся.</p>:
          <label>Причина отказа<textarea className="londo-ui-control mt-2" name="reason" required maxLength={500} rows={4} placeholder="Кандидат получит комментарий в ЛС"/></label>}
        {alert}
        <div className="flex flex-wrap justify-end gap-3"><button disabled={pending} type="button" className="londo-ui-button" onClick={()=>modal.current?.close()}>Отмена</button>{button(confirm)}</div>
      </form>}
    </dialog>
  </div>;
}
