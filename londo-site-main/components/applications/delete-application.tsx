"use client";

import { useState } from "react";
import { deleteApplication } from "@/lib/applications/delete";
import { useRequestLock } from "@/components/use-request-lock";

export function DeleteApplication({kind,id,version,name,locked,tab}:{name?:string;locked?:boolean;tab?:string;kind:"join"|"vacation"|"promotion";id:string;version:string}) {
  const [busy,begin,end] = useRequestLock();
  const [message,setMessage] = useState("");
  async function remove() {
    const subject = name ? "заявку на вступление от «"+name+"»" : "заявку";
    const warning = kind === "join"
      ? "Бот удалит карточку в Discord и каналы обзвона со всей перепиской. Выданные роли сохранятся."
      : "Выданные роли и каналы Discord останутся без изменений.";
    if (!window.confirm("Удалить "+subject+" без возможности восстановления? "+warning) || !begin(id)) return;
    try { setMessage(await deleteApplication(kind,id,version,tab)); }
    catch { setMessage("Не удалось удалить заявку. Обновите страницу и повторите попытку."); }
    finally { end(); }
  }
  return <div className={tab ? "max-w-full" : "mt-4"}>
    <button type="button" className="londo-ui-button border-rose-400/40 text-rose-300" disabled={busy || locked} onClick={remove}>
      {busy ? "Удаляем…" : "Удалить заявку"}
    </button>
    {locked && <p className="mt-1 text-xs text-muted">Удаление недоступно, пока бот обрабатывает заявку.</p>}
    {message && <p role="alert">{message}</p>}</div>;
}
