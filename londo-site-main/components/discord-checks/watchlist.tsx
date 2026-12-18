"use client";
import { useRequestLock } from "@/components/use-request-lock";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { applyRequest } from "./client";


type Entry = { id: string; guildId: string; name: string; inviteUrl: string | null; enabled: boolean; createdAt: string };
type WatchlistValue = { guildId: string; name: string; inviteUrl: string; enabled: boolean };
const empty: WatchlistValue = { guildId: "", name: "", inviteUrl: "", enabled: true };

export function Watchlist() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState<WatchlistValue>(empty);
  const [busy, beginRequest, endRequest] = useRequestLock();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const dialog = useRef<HTMLDialogElement>(null);
  const [formError, setFormError] = useState("");

  function openEditor(row?: Entry) {
    setEditing(row?.id ?? null);
    setValue(row ? { guildId: row.guildId, name: row.name, inviteUrl: row.inviteUrl ?? "", enabled: row.enabled } : empty);
    setFormError("");
    setNotice("");
    setError("");
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }

  async function load() {
    const data = await applyRequest<Entry[]>({ operation: "WATCHLIST" });
    setRows(data);
  }

  useEffect(() => {
    let active = true;
    void applyRequest<Entry[]>({ operation: "WATCHLIST" }).then(data => {
      if (active) setRows(data);
    }).catch(() => {
      if (active) setError("Не удалось загрузить список. Проверьте соединение с ботом и повторите попытку.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function run(body: object, successMessage: string) {
    if (!beginRequest()) return;
    setError("");
    setNotice("");
    try {
      await applyRequest(body);
      dialog.current?.close();
      setEditing(null);
      setValue(empty);
      setNotice(successMessage);
      await load().catch(() => setError("Список не обновился. Перезагрузите страницу."));
    } catch (e) {
      const report = dialog.current?.open ? setFormError : setError;
      report(e instanceof Error ? e.message : "Не удалось выполнить операцию. Повторите попытку.");
    } finally {
      endRequest();
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    void run({ operation: "WATCHLIST_SAVE", id: editing, value }, editing ? "Изменения сохранены." : "Сервер добавлен в список.");
  }

  return <div className="ld-ui-watchlist">
    <div className="ld-ui-watchlistIntro">
      <h2 id="discord-watchlist-title" className="ld-ui-adminSectionTitle">
        Подключённые серверы {!loading && <span className="ld-ui-countBadge">{rows.length}</span>}
      </h2>
      <button type="button" className="ld-ui-primary" disabled={busy} onClick={() => openEditor()}>Добавить сервер</button>
    </div>

    {error && <p className="ld-ui-error" role="alert">{error}</p>}
    {notice && <p className="ld-ui-success" role="status">{notice}</p>}

    <dialog ref={dialog} className="ld-server-editor" aria-labelledby="server-editor-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
    <form onSubmit={save} className="ld-ui-watchlistForm">
      <div className="ld-ui-formHeading">
        <div><h3 id="server-editor-title" className="ld-ui-formTitle">{editing ? "Изменить сервер" : "Добавить сервер"}</h3></div>
      </div>
      <fieldset disabled={busy} className="ld-ui-form">
        <label className="ld-ui-field">ID сервера Discord<input required className="ld-ui-input" value={value.guildId} inputMode="numeric" pattern="[0-9]{17,20}" onChange={e => setValue({ ...value, guildId: e.target.value })} placeholder="Введите 18–20 цифр"/><small>Числовой ID можно скопировать в Discord при включённом режиме разработчика.</small></label>
        <label className="ld-ui-field">Название сервера<input required maxLength={100} className="ld-ui-input" value={value.name} onChange={e => setValue({ ...value, name: e.target.value })} placeholder="Например, LONDO Memphis"/></label>
        <label className="ld-ui-field"><span>Пригласительная ссылка <span className="ld-ui-optionalLabel">необязательно</span></span><input type="url" className="ld-ui-input" value={value.inviteUrl} onChange={e => setValue({ ...value, inviteUrl: e.target.value })} placeholder="https://discord.gg/..."/></label>
        <label className="ld-ui-toggle"><input type="checkbox" checked={value.enabled} onChange={e => setValue({ ...value, enabled: e.target.checked })}/><span><strong>Использовать при проверке</strong><small>Выключенный сервер останется в списке, но учитываться не будет.</small></span></label>
        {formError && <p className="ld-ui-error" role="alert">{formError}</p>}
        <div className="ld-dialog-actions ld-ui-actions"><button className="ld-ui-primary" type="submit" disabled={busy}>{busy ? "Сохраняем…" : editing ? "Сохранить изменения" : "Добавить сервер"}</button><button type="button" className="ld-ui-button" disabled={busy} onClick={() => dialog.current?.close()}>Отмена</button></div>
      </fieldset>
    </form>
    </dialog>

    <section className="ld-ui-serverList" aria-labelledby="discord-watchlist-title">
      {loading ? <p className="ld-ui-emptyState" role="status">Загружаем список серверов…</p> : rows.length ? <div className="ld-ui-entries">{rows.map(row => <article key={row.id} className="ld-ui-entry">
        <div className="ld-ui-entryHeading"><div><h4>{row.name}</h4><p className="ld-ui-entryId">{row.guildId}</p></div><span className={`ld-ui-statusBadge ${row.enabled ? "ld-ui-statusEnabled" : "ld-ui-statusDisabled"}`}>{row.enabled ? "Участвует в проверке" : "Выключен"}</span></div>
        <dl className="ld-ui-entryDetails"><div><dt>Приглашение</dt><dd>{row.inviteUrl ? <a href={row.inviteUrl} target="_blank" rel="noopener noreferrer">Открыть ссылку ↗</a> : "Не добавлено"}</dd></div><div><dt>Добавлен</dt><dd>{new Date(row.createdAt).toLocaleDateString("ru-RU")}</dd></div></dl>
        <div className="ld-ui-actions"><button type="button" disabled={busy} className="ld-ui-button" onClick={() => openEditor(row)}>Изменить</button><button type="button" disabled={busy} className="ld-ui-button" onClick={() => void run({ operation: "WATCHLIST_SAVE", id: row.id, value: { ...row, enabled: !row.enabled } }, row.enabled ? "Сервер исключён из проверок." : "Сервер снова участвует в проверке.")}>{row.enabled ? "Выключить" : "Включить"}</button><button type="button" disabled={busy} className="ld-ui-danger" onClick={() => { if (window.confirm(`Удалить ${row.name} из списка проверки?`)) void run({ operation: "WATCHLIST_DELETE", id: row.id }, "Сервер удалён из списка."); }}>Удалить</button></div>
      </article>)}</div> : <div className="ld-ui-emptyState"><strong>Список пока пуст</strong><span>Добавьте первый Discord-сервер, чтобы проверки могли находить участников.</span></div>}
    </section>
  </div>;
}
