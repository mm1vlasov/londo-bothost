"use client";
import { useRequestLock } from "@/components/use-request-lock";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { applyRequest } from "./client";
import { ROLE_BATCH_LIMIT, ROLE_CACHE_MS, hasFreshRoles, watchlistRoleBatch, type GuildResult } from "@/lib/discord-checks/policy";
import { roleMessage } from "@/lib/discord-checks/role-display";

type Result = {
  candidate: string;
  discordId: string;
  status: string;
  checkedAt: string | null;
  previous: boolean;
  guilds: (GuildResult & { matched: boolean })[];
  matches: number;
};

const messages: Record<string, string> = {
  CONSENT_REQUIRED: "Кандидат не дал согласие, отозвал его или срок согласия истёк.",
  RECONSENT_REQUIRED: "Разрешение Discord истекло или отозвано. Требуется повторное согласие кандидата.",
  RATE_LIMITED: "Discord ограничил частоту запросов. Повторите позже.",
  UNAVAILABLE: "Discord временно недоступен.",
  MISSING_GUILDS_SCOPE: "Нет разрешения на список серверов.",
  SCOPE_UNAVAILABLE: "Discord не предоставил доступ.",
  RUNNING: "Проверка выполняется.",
  NOT_CHECKED: "Проверка ещё не выполнялась.",
  INCOMPLETE_GUILDS: "Не удалось получить весь ответ Discord. Повторите позже.",
};

export function CheckDialog({ applicationId, finalized }: { applicationId: string; finalized: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Result | null>(null);
  const [busy, beginRequest, endRequest] = useRequestLock();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("Все");
  const [loadingRoles, setLoadingRoles] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!data) return;
    const time = now;
    const deadlines = data.guilds.flatMap(g => [
      g.roleStatus === "AVAILABLE" ? Date.parse(g.roleCheckedAt ?? "") + ROLE_CACHE_MS : 0,
      Date.parse(g.roleRetryAt ?? ""),
    ]).filter(deadline => deadline > time);
    if (!deadlines.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(...deadlines) - time + 1));
    return () => clearTimeout(timer);
  }, [data, now]);

  const eligible = data ? watchlistRoleBatch(data.guilds, now) : [];
  function ready(guild: GuildResult) {
    return !(Date.parse(guild.roleRetryAt ?? "") > now) &&
      !hasFreshRoles(guild, now);
  }

  async function load(fresh: boolean) {
    if (!beginRequest(fresh ? "check" : undefined)) return;
    setError("");
    try {
      let result = await applyRequest<Result>({ operation: fresh ? "CHECK" : "RESULT", applicationId });
      if (!fresh && !finalized && result.status === "NOT_CHECKED") {
        result = await applyRequest<Result>({ operation: "CHECK", applicationId });
      }
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка проверки");
      if (fresh) {
        try { setData(await applyRequest<Result>({ operation: "RESULT", applicationId })); }
        catch { setData(null); }
      }
    } finally {
      setNow(Date.now());
      endRequest();
    }
  }

  async function roles(guildId?: string) {
    if (finalized || !data) return;
    if (guildId ? !data.guilds.some(g => g.id === guildId && ready(g)) : !eligible.length) return;
    if (!beginRequest(guildId ?? "batch")) return;
    setError("");
    setLoadingRoles(guildId ? [guildId] : eligible.map((guild) => guild.id));
    try {
      setData(await applyRequest<Result>({ operation: guildId ? "ROLES" : "WATCHLIST_ROLES", applicationId, ...(guildId ? { guildId } : {}) }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Ошибка загрузки ролей.");
    } finally {
      setNow(Date.now());
      endRequest();
      setLoadingRoles([]);
    }
  }

  const filteredGuilds = data?.guilds.filter((guild) =>
    guild.name.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "Все" || (filter === "Совпадения" ? guild.matched : !guild.matched)),
  ) ?? [];

  return (
    <div className="mt-4">
      <button className="ld-ui-button" disabled={busy} onClick={() => { dialog.current?.showModal(); void load(false); }}>Проверить Discord</button>
      <dialog ref={dialog} className="ld-ui-dialog" aria-labelledby="discord-check-title">
        <header className="ld-ui-dialogHeader">
          <div>
            <p className="ld-ui-dialogEyebrow">Панель рекрута · Проверка кандидата</p>
            <h2 id="discord-check-title">Проверка Discord</h2>
          </div>
          <button className="ld-ui-closeButton" onClick={() => dialog.current?.close()}>Закрыть</button>
        </header>
        <div className="ld-ui-dialogScroll">
          {error && <p className="ld-ui-error" role="status">{error}</p>}
          {data && <div className="ld-ui-dialogContent">
            <section className="ld-ui-candidateCard">
              <span className="ld-ui-candidateAvatar" aria-hidden="true">{data.candidate.slice(0, 1).toUpperCase()}</span>
              <div className="ld-ui-candidateInfo">
                <h3>{data.candidate}</h3>
                <p>Discord ID <span>{data.discordId}</span></p>
              </div>
              <span className={data.status === "SUCCESS" ? "ld-ui-statusSuccess" : "ld-ui-statusNeutral"}>
                {messages[data.status] ?? (data.status === "SUCCESS" ? "Проверка выполнена" : "Проверка недоступна")}
              </span>
            </section>

            <section className="ld-ui-summaryGrid" aria-label="Итоги проверки">
              <div><span>{data.previous ? "Предыдущая проверка" : "Дата проверки"}</span><strong>{data.checkedAt ? new Date(data.checkedAt).toLocaleString("ru-RU") : "Не проводилась"}</strong></div>
              <div><span>Серверов проверено</span><strong>{data.guilds.length}</strong></div>
              <div><span>Совпадений со списком</span><strong>{data.matches}</strong></div>
            </section>

            <p className="ld-ui-helpBox">Здесь показаны данные, которые вернул Discord API. Совпадение помогает рекрутеру при рассмотрении заявки, но не принимает решение автоматически. Роли загружаются отдельно по запросу; кэш действует 5 минут.</p>

            <div className="ld-ui-toolbar">
              <div className="ld-ui-actionGroup">
                <button className="ld-ui-primaryButton" disabled={busy || finalized} onClick={() => void load(true)}>{busy ? "Проверка…" : "Обновить данные"}</button>
                <button className="ld-ui-button" disabled={busy || finalized || !eligible.length} onClick={() => void roles()}>Проверить роли совпадений</button>
              </div>
              <span className="ld-ui-muted">До {ROLE_BATCH_LIMIT} серверов за запрос.{finalized ? " Заявка завершена." : ""}</span>
            </div>

            <div className="ld-ui-listTools">
              <label className="ld-ui-searchField">Поиск сервера<input className="ld-ui-input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Начните вводить название" /></label>
              <div className="ld-ui-filterGroup" aria-label="Фильтр серверов">
                {["Все", "Совпадения", "Остальные"].map((item) => <button key={item} className={filter === item ? "ld-ui-filterSelected" : "ld-ui-filterButton"} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}
              </div>
            </div>

            <div className="ld-ui-guildGrid">
              {filteredGuilds.map((guild) => <article className={guild.matched ? `ld-ui-guildCard ld-ui-guildMatched` : "ld-ui-guildCard"} key={guild.id}>
                <div className="ld-ui-guildHeading">
                  {guild.icon ? <Image unoptimized src={guild.icon} width={44} height={44} alt="" className="ld-ui-guildIcon" /> : <span className="ld-ui-guildIconFallback">{guild.name.slice(0, 1).toUpperCase()}</span>}
                  <div><h3>{guild.name}</h3><p>ID сервера · {guild.id}</p></div>
                  {guild.matched && <span className="ld-ui-matchBadge">В списке проверки</span>}
                </div>
                <p className="ld-ui-muted">Администратор сервера: {guild.administrator === undefined ? "неизвестно" : guild.administrator ? "да" : "нет"}</p>
                <p className="ld-ui-roleStatus" role="status">{loadingRoles.includes(guild.id) ? "Загружаем роли…" : roleMessage(guild)}</p>
                <div className="ld-ui-guildFooter">
                  <button className="ld-ui-button" disabled={busy || finalized || !ready(guild)} onClick={() => void roles(guild.id)}>{loadingRoles.includes(guild.id) ? "Загрузка…" : ready(guild) ? "Показать роли" : guild.roleStatus === "AVAILABLE" ? "Роли загружены" : "Повтор позже"}</button>
                  <div className="ld-ui-roleMeta">
                    {guild.roleCheckedAt && <span>Обновлено {new Date(guild.roleCheckedAt).toLocaleString("ru-RU")}</span>}
                    {guild.roleRetryAt && <span>Повтор доступен {new Date(guild.roleRetryAt).toLocaleString("ru-RU")}</span>}
                    {guild.roleSource === "BOT" && <span>Данные предоставлены ботом LONDO</span>}
                  </div>
                </div>
              </article>)}
              {!filteredGuilds.length && <p className="ld-ui-emptyResults">Серверы по заданным условиям не найдены.</p>}
            </div>
          </div>}
        </div>
      </dialog>
    </div>
  );
}
