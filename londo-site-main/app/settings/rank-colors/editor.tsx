"use client";
import { useRequestLock } from "@/components/use-request-lock";
import {useState} from "react";
import {defaultRankColors,type RankColors} from "@/lib/rank-appearance/rules";
import {AccentColorPicker} from "@/components/profile/accent-color-picker";
import {RankLabel} from "@/components/rank-label";
import {normalizeHex} from "@/lib/profile-customization/colors";

type RankColorOption={roleId:string;label:string;scopes:readonly string[]};
export function RankColorsEditor({initial,ranks}:{initial:RankColors;ranks:readonly RankColorOption[]}){
 const [saved,setSaved]=useState(initial),[draft,setDraft]=useState(initial),[busy, beginRequest, endRequest] = useRequestLock(),[error,setError]=useState(""),[notice,setNotice]=useState("");
 async function save(){if (!beginRequest("save")) return;setError("");setNotice("");try{const response=await fetch("/api/rank-colors",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(draft)}),data=await response.json();if(!response.ok)throw Error(data.error||"Не удалось сохранить.");setSaved(data.colors);setDraft(data.colors);setNotice("Цвета рангов сохранены.");}catch(e){setError(e instanceof Error?e.message:"Ошибка сохранения.");}finally{endRequest();}}
 return <form onSubmit={e=>{e.preventDefault();void save();}}>{error&&<p role="alert" className="mb-4 text-rose-300">{error}</p>}{notice&&<p role="status" className="mb-4 text-teal-200">{notice}</p>}<fieldset disabled={busy} className="ld-editor-list">{ranks.map(rank=><div className="ld-editor-row" key={rank.roleId}><div className="ld-editor-identity"><strong>{rank.label}</strong><small>{rank.scopes.length===2?"Общий ранг":rank.scopes[0]}</small></div><div className="ld-editor-preview" aria-label={"Предпросмотр "+rank.label}><RankLabel roleId={rank.roleId} colors={draft}>{rank.label}</RankLabel></div><div className="grid min-w-0 gap-3">
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft[rank.roleId].includes(",")} onChange={event=>{
    const start=draft[rank.roleId].split(",")[0];
    setDraft({...draft,[rank.roleId]:event.target.checked?start+",#E6B77A":start});
    setNotice("");
  }}/>Градиент</label>
  {draft[rank.roleId].split(",").map((color,index)=><AccentColorPicker key={index}
    aria-label={rank.label+" · "+(index?"Конец":draft[rank.roleId].includes(",")?"Начало":"Цвет")}
    value={normalizeHex(color)} theme="DEFAULT" allowTheme={false} disabled={busy}
    onChange={value=>{
      setDraft(current=>{
        const parts=current[rank.roleId].split(",");
        parts[index]=normalizeHex(value);
        return {...current,[rank.roleId]:parts.join(",")};
      });
      setNotice("");
    }}/>)}
</div></div>)}</fieldset><div className="ld-editor-actions"><button className="londo-button px-5 py-3" disabled={busy}>{busy?"Сохранение…":"Сохранить"}</button><button type="button" className="londo-button-ghost px-4 py-3" disabled={busy} onClick={()=>{setDraft(saved);setNotice("");setError("");}}>Сбросить</button><button type="button" className="londo-button-ghost px-4 py-3" disabled={busy} onClick={()=>{setDraft(defaultRankColors(ranks));setNotice("Стандартные цвета выбраны. Нажмите «Сохранить».");}}>Вернуть стандартные цвета</button></div></form>;
}
