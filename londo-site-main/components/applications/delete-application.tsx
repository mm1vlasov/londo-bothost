"use client";

import { useState } from "react";
import { deleteApplication } from "@/lib/applications/delete";
import { useRequestLock } from "@/components/use-request-lock";

export function DeleteApplication({kind,id,version}:{kind:"join"|"vacation"|"promotion";id:string;version:string}) {
  const [busy,begin,end] = useRequestLock();
  const [message,setMessage] = useState("");
  async function remove() {
    if (!window.confirm("Удалить заявку без возможности восстановления? Выданные роли и каналы Discord останутся без изменений.") || !begin(id)) return;
    try { setMessage(await deleteApplication(kind,id,version)); }
    catch { setMessage("Не удалось удалить заявку. Обновите страницу и повторите попытку."); }
    finally { end(); }
  }
  return <div className="mt-4"><button type="button" className="londo-button-ghost px-4 py-2 text-rose-300" disabled={busy} onClick={remove}>Удалить заявку</button>
    {message && <p role="alert">{message}</p>}</div>;
}
