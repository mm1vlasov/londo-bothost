"use client";
import {useState} from "react";
import {LondoSelect} from "./londo-select";

const pad = (n:number) => String(n).padStart(2,"0");
const months = "Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь".split(" ");

export function BirthdayPicker({initial,max}:{initial:string;max:string}) {
  const [lastYear,lastMonth] = max.split("-").map(Number);
  const [y,m,d] = (initial || max).split("-").map(Number);
  const [year,setYear] = useState(initial ? String(y) : "");
  const [month,setMonth] = useState(m);
  const [day,setDay] = useState(initial ? d : 0);
  const shownYear = Number(year) || lastYear;
  const count = new Date(shownYear,month,0).getDate();
  const offset = (new Date(shownYear,month-1,1).getDay()+6)%7;
  const iso = (n:number) => shownYear+"-"+pad(month)+"-"+pad(n);
  const [typed,setTyped] = useState<string|null>(null);
  return <fieldset className="ld-bday">
    <legend>Дата рождения</legend>
    <input type="hidden" name="birthday" value={year && day ? iso(day) : ""}/>
    <div className="ld-choices">
      <LondoSelect ariaLabel="Год" placeholder="Выберите год" value={year}
        options={Array.from({length:lastYear-1899},(_,i)=>({value:String(lastYear-i),label:String(lastYear-i)}))}
        onValueChange={value=>{
          setYear(value);
          if (+value === lastYear && month > lastMonth) setMonth(lastMonth);
          setDay(0); setTyped(null);
        }}/>
      <LondoSelect ariaLabel="Месяц" value={String(month)}
        options={months.map((label,i)=>({label,value:String(i+1),disabled:+year===lastYear && i+1>lastMonth}))}
        onValueChange={value=>{setMonth(+value);setDay(0);setTyped(null)}}/>
    </div>
    <div className="ld-days">
      {["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(label=><span key={label}>{label}</span>)}
      {Array.from({length:count},(_,i)=><button type="button" key={i}
        style={i===0?{gridColumnStart:offset+1}:undefined}
        aria-pressed={day===i+1} disabled={!year || iso(i+1)>max}
        onClick={()=>{setDay(i+1);setTyped(null)}}>{i+1}</button>)}
    </div>
    <input className="londo-ui-control w-full text-center" aria-label="Дата рождения в формате ДД.ММ.ГГГГ"
      inputMode="numeric" placeholder="ДД.ММ.ГГГГ" required maxLength={10}
      value={typed ?? (day ? pad(day)+"."+pad(month)+"."+year : "")}
      onChange={event=>{
        const field = event.currentTarget;
        const digits = field.value.replace(/\D/g,"").slice(0,8);
        const dd = Number(digits.slice(0,2)), mm = Number(digits.slice(2,4)), yyyy = Number(digits.slice(4));
        const valid = digits.length===8 && yyyy>=1900 && mm>=1 && mm<=12 && dd>=1 &&
          dd<=new Date(yyyy,mm,0).getDate() && yyyy+"-"+pad(mm)+"-"+pad(dd)<=max;
        setTyped([digits.slice(0,2),digits.slice(2,4),digits.slice(4)].filter(Boolean).join("."));
        setDay(valid ? dd : 0);
        if(valid){setMonth(mm);setYear(String(yyyy))}
      }}
      pattern={day ? "[0-9]{2}\\.[0-9]{2}\\.[0-9]{4}" : "(?!)"} title="Укажите существующую дату рождения в формате ДД.ММ.ГГГГ" />
    <p className="mt-2" aria-live="polite">{typed?.length===10 && !day ? "Проверьте дату рождения" : "Введите дату или выберите год, месяц и день"}</p>
  </fieldset>;
}
