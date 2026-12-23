"use client";
import { useRequestLock } from "@/components/use-request-lock";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Badge, Field, Section, type Family, type Rank } from "./ui";
import { LondoSelect, type LondoOption } from "@/components/profile/londo-select";

type MemberFamily = { family: Family; currentRank: string | null; enabled: boolean; settings: { title: string; description: string } | null };
type UserApplication = { id: string; family: Family; rankName: string; currentRank: string | null; status: string; createdAt: string; reviewedAt: string | null; reviewedByDiscordId: string | null; rejectionReason: string | null; lastError: string | null; answers: { label: string; value: string }[] };
type ApplicantRank = Omit<Rank, "id" | "questions"> & { id: string; version: number; questions: (Rank["questions"][number] & { id: string })[] };
type Catalog = { families: MemberFamily[]; ranks: ApplicantRank[]; applications: UserApplication[] };

async function fetchCatalog(signal?: AbortSignal): Promise<Catalog> {
  const response = await fetch("/api/promotions/apply", { cache: "no-store", signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Не удалось загрузить данные.");
  return body;
}

export function PromotionApplyClient() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [family, setFamily] = useState<Family | "">("");
  const [rankId, setRankId] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, beginRequest, endRequest] = useRequestLock();
  const [loading, setLoading] = useState(true);

  const applyCatalog = useCallback((data: Catalog) => {
    setCatalog(data);
    setFamily(current => data.families.some(item => item.family === current && item.enabled)
      ? current : data.families.find(item => item.enabled)?.family ?? "");
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetchCatalog(controller.signal).then(data => {
      if (!controller.signal.aborted) applyCatalog(data);
    }).catch(error => {
      if (!controller.signal.aborted) setMessage({ text: error instanceof Error ? error.message : "Ошибка загрузки.", error: true });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [applyCatalog]);

  const selectedFamily = catalog?.families.find(item => item.family === family);
  const ranks = useMemo(() => catalog?.ranks.filter(item => item.family === family) ?? [], [catalog, family]);
  const rank = ranks.find(item => item.id === rankId);
  const familyOptions = useMemo<LondoOption<Family | "">[]>(() => [
    { value: "", label: "Выберите сервер", disabled: true },
    ...(catalog?.families.map(item => ({ value: item.family, label: `${item.family}${!item.enabled ? " · приём закрыт" : ""}`, disabled: !item.enabled })) ?? []),
  ], [catalog]);
  const rankOptions = useMemo<LondoOption<string>[]>(() => [
    { value: "", label: "Выберите ранг", disabled: true },
    ...ranks.map(item => ({ value: item.id, label: item.name })),
  ], [ranks]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!family || !rank) return;
    if (!beginRequest("save")) return; setMessage(null);
    try {
      const response = await fetch("/api/promotions/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ family, rankId, version: rank.version, answers }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Не удалось отправить заявку.");
      setMessage({ text: "Заявка отправлена на рассмотрение. Результат придёт в личные сообщения Discord.", error: false });
      setRankId(""); setAnswers({}); applyCatalog(await fetchCatalog());
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : "Не удалось отправить заявку.", error: true }); }
    finally { endRequest(); }
  }

  return <div className="ld-promotions-root ld-apply" aria-busy={busy || loading}>
    <Link data-return="page" className="ld-promotions-back" href="/profile">← Профиль</Link>
    <header className="ld-promotions-hero"><div className="ld-promotions-heroCopy"><p className="ld-promotions-eyebrow">LONDO · РАЗВИТИЕ</p><h1>Заявка на повышение</h1><p>Выберите желаемый ранг. Рекрутеры рассмотрят заявку на сайте.</p></div></header>
    {message && <p className="ld-promotions-notice" data-tone={message.error ? "error" : "info"} role={message.error ? "alert" : "status"}>{message.text}</p>}
    {loading ? <p className="ld-promotions-loading" role="status">Загружаем доступные ранги…</p> : !catalog?.families.length ? <div className="ld-promotions-empty"><h2>Нет активного членства в семье</h2><p>Форма повышения доступна участникам MEMPHIS с активным членством.</p></div> : <>
      <Section title="Новая заявка" description={selectedFamily?.settings?.description || "Требования и вопросы настраиваются отдельно для каждого ранга."}>
        {!catalog.families.some(item => item.enabled) ? <p className="ld-promotions-smallText">Приём заявок на повышение сейчас отключён.</p> : <form className="ld-promotions-formStack" onSubmit={submit}>
          <div className="ld-choices">
          <LondoSelect value={family} options={familyOptions} onValueChange={value => { setFamily(value); setRankId(""); setAnswers({}); }} ariaLabel="Сервер" placeholder="Выберите сервер" accent="#E6B77A" disabled={!catalog.families.some(item => item.enabled)} />
          <LondoSelect value={rankId} options={rankOptions} onValueChange={value => { setRankId(value); setAnswers({}); }} ariaLabel="Ранг или должность" placeholder="Выберите ранг" accent="#E6B77A" disabled={!family || !ranks.length} />
          </div>
          {rank && <>
            <div className="ld-promotions-panelPreview"><h3>Требования · {rank.name}</h3>{rank.description && <p>{rank.description}</p>}{rank.criteria.length > 0 && <><ul>{rank.criteria.map((item, index) => <li key={`${item.text}-${index}`}><span>{item.text}</span>{item.isRequired && <small>Обязательно</small>}</li>)}</ul></>}</div>
            {rank.questions.map(question => <Field key={question.id} title={question.label + (question.required ? " *" : " (необязательно)")} hint={question.placeholder || undefined}>{question.type === "SHORT" ? <input required={question.required} minLength={question.minLength || undefined} maxLength={question.maxLength || undefined} value={answers[question.id] ?? ""} onChange={event => setAnswers({ ...answers, [question.id]: event.target.value })} /> : <textarea required={question.required} minLength={question.minLength || undefined} maxLength={question.maxLength || undefined} rows={4} value={answers[question.id] ?? ""} onChange={event => setAnswers({ ...answers, [question.id]: event.target.value })} />}</Field>)}
            <div className="ld-promotions-formFooter"><button className="ld-promotions-primary" disabled={busy}>{busy ? "Отправка…" : "Отправить заявку"}</button></div>
          </>}
        </form>}
      </Section>
      <Section title="Мои заявки" description="Здесь отображается история отправленных заявок.">
        {!catalog.applications.length ? <p className="ld-promotions-smallText">Вы ещё не подавали заявки на повышение.</p> : <div className="ld-promotions-cards">{catalog.applications.map(application => <article className="ld-promotions-card" key={application.id}><div className="ld-promotions-cardTop"><div><p className="ld-promotions-eyebrow">{application.family}</p><h2>{application.rankName}</h2><p>{new Date(application.createdAt).toLocaleString("ru-RU")}</p></div><Badge status={application.status} /></div>{application.status === "REJECTED" && application.rejectionReason && <span className="ld-promotions-notice" data-tone="error">Причина отказа: {application.rejectionReason}</span>}{application.status === "APPROVING" && <p className="ld-promotions-smallText">Решение принято, бот завершает выдачу роли.</p>}</article>)}</div>}
      </Section>
    </>}
  </div>;
}
