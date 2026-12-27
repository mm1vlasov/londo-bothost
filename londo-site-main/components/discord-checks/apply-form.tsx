"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { isValidDiscordApplicationNickname, parseApplicationAnswers } from "@/lib/applications/answers";
import { formatApplicationDate } from "@/lib/applications/date";
import { FamilyServerIcon } from "@/components/family-server-icon";
import { Icon } from "@/components/promotions/ui";
import { emptyAnswers, newSubmissionKey, parseDraft, type ApplicationDraft, type DraftAnswers as Answers } from "@/lib/applications/draft";
import { ApplyRequestError, applyRequest } from "./client";

type Family = "MEMPHIS";
type Own = { id: string; family: Family; createdAt: string; status: string; answers: unknown; textUrl?: string | null; voiceUrl?: string | null; rejectionReason?: string | null };
type Consent = "NOT_GRANTED" | "GRANTED" | "REVOKED";

const steps = ["Discord", "Сервер", "О себе", "Интерес", "Проверка"];
const fields = [
  { key: "gameNickname", label: "Никнейм", hint: "Напиши игровой ник. После одобрения заявки бот установит его в Discord.", max: 32, rows: 1 },
  { key: "staticId", label: "Статик", hint: "Укажи свой статик.", max: 30, rows: 1 },
  { key: "oocAge", label: "Возраст вне игры", hint: "Укажи возраст цифрами. Подать заявку можно с 16 лет.", max: 2, rows: 1 },
  { key: "joinReason", label: "Почему хочешь вступить?", hint: "Пары предложений достаточно. Нам важно понять, что ты ищешь в LONDO.", max: 2000, rows: 4 },
  { key: "discoverySource", label: "Как ты узнал о нас?", hint: "Например: друзья, игровой сервер или знакомство в Discord.", max: 1000, rows: 2 },
  { key: "charactersScreenshotUrl", label: "Ссылка на скриншот персонажей", hint: "Подойдёт любая ссылка, начинающаяся с https:// или http://.", max: 500, rows: 1 },
] as const;
const profileFields = fields.slice(0, 3);
const motivationFields = fields.slice(3);
const familyLabel: Record<Family, string> = { MEMPHIS: "Memphis" };
const applicationStatus: Record<string, string> = {
  NEW: "Получена",
  CALL: "Приглашаем на собеседование",
  ACCEPTED: "Одобрена",
  REJECTED: "Не одобрена",
};
const pendingStatuses = new Set(["NEW", "CALL"]);

function getCallbackError(result: string) {
  if (!result || ["granted", "declined"].includes(result)) return "";
  if (result === "account_changed") return "Открыт другой Discord-аккаунт. Вернись и повтори попытку с аккаунтом, под которым вошёл на сайт.";
  if (result === "missing_scopes") return "Discord не предоставил нужные разрешения. Можно повторить проверку позже.";
  if (result === "invalid") return "Ссылка на проверку устарела. Запусти её ещё раз.";
  return "Не получилось получить согласие Discord. Попробуй ещё раз.";
}

export function ApplyForm({ accountId, consentResult, membershipResult = "", initialFamily = "" }: { accountId: string; consentResult: string; membershipResult?: string; initialFamily?: Family | "" }) {
  const [applications, setApplications] = useState<Own[]>([]);
  const [applicationsLoading, setApplicationsLoading] = useState(true);
  const [applicationsError, setApplicationsError] = useState("");
  const [consent, setConsent] = useState<Consent>("NOT_GRANTED");
  const [needsRoleConsent, setNeedsRoleConsent] = useState(false);
  const [member, setMember] = useState(false);
  const [family, setFamily] = useState<Family | "">(initialFamily);
  const [step, setStep] = useState(1);
  const [answers, setAnswers] = useState<Answers>(emptyAnswers);
  const [checking, setChecking] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(() => membershipResult === "declined" ? "Ты отменил подтверждение участия в Discord. Можно попробовать ещё раз." :
    membershipResult === "connected" ? "" : getCallbackError(membershipResult));
  const handledMembershipReturn = useRef(false);
  const [notice, setNotice] = useState("");
  const declined = consentResult === "declined";
  const consentInFlight = useRef(false);
  const submissionInFlight = useRef(false);
  const submissionKey = useRef("");
  const [draftReady, setDraftReady] = useState(false);
  const storageKey = "londo-application-draft:" + accountId;
  const callbackError = getCallbackError(consentResult);
  const progress = (step / steps.length) * 100;

  const loadApplications = useCallback(async (signal?: AbortSignal) => {
    setApplicationsLoading(true);
    setApplicationsError("");
    try {
      const response = await fetch("/api/apply", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Не удалось загрузить список заявок.");
      const data = await response.json();
      setApplications(data.applications);
      setConsent(data.consent);
      setNeedsRoleConsent(Boolean(data.needsRoleConsent));
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setApplicationsError(cause instanceof Error ? cause.message : "Не удалось загрузить список заявок.");
    } finally {
      if (!signal?.aborted) setApplicationsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => { if (!controller.signal.aborted) return loadApplications(controller.signal); });
    return () => controller.abort();
  }, [loadApplications]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      submissionKey.current = newSubmissionKey();
      try {
        const draft = parseDraft(sessionStorage.getItem(storageKey));
        if (draft) {
          submissionKey.current = draft.submissionKey;
          setFamily(draft.family);
          setStep(draft.step);
          setAnswers(draft.answers);
          setMember(draft.member);
          setNotice(consentResult === "granted" ? "Проверка Discord подключена. Анкета восстановлена." : "Черновик восстановлен. Можно продолжить с этого шага.");
        }
      } catch { /* The form also works when browser storage is disabled. */ }
      setDraftReady(true);
    });
    return () => { active = false; };
  }, [storageKey, consentResult]);

  useEffect(() => {
    if (!draftReady) return;
    try {
      if (step === 1 && !family && !Object.values(answers).some(Boolean)) {
        sessionStorage.removeItem(storageKey);
      } else {
        sessionStorage.setItem(storageKey, JSON.stringify({ family, step, answers, member, submissionKey: submissionKey.current, savedAt: Date.now() } satisfies ApplicationDraft));
      }
    } catch { /* Answers stay in memory for this visit. */ }
  }, [draftReady, storageKey, family, step, answers, member]);

  const goTo = useCallback((nextStep: number) => {
    setError("");
    setNotice("");
    setStep(nextStep);
    requestAnimationFrame(() => document.getElementById("application-step")?.focus({ preventScroll: true }));
    document.getElementById("application-step")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const resumeReview = Boolean(family && parseApplicationAnswers(answers));
  const checkMembership = useCallback(async (canRedirect = true) => {
    setChecking(true);
    setError("");
    setNotice("");
    try {
      const result = await applyRequest<{ status: string; url?: string }>({ operation: "MEMBERSHIP" });
      if (result.status === "AUTHORIZE") {
        if (!canRedirect || !result.url) throw new Error("Разрешение Discord истекло. Нажми «Проверить и продолжить» ещё раз.");
        window.location.assign(result.url);
        return;
      }
      if (result.status === "GUILD_NOT_CONFIGURED") throw new Error("У тестового сайта не указан сервер. Добавь DISCORD_GUILD_ID и ID сервера в discord-test.txt, затем запусти FamQ-Test.cmd с параметром -VariablesFile ещё раз.");
      if (result.status === "GUILD_UNREACHABLE") throw new Error("Discord не открыл настроенный сервер. Проверь, что ты вступил в него с этим аккаунтом и что DISCORD_GUILD_ID совпадает с ID сервера.");
      if (result.status !== "MEMBER") {
        throw new Error(result.status === "NOT_MEMBER"
          ? "Не нашли твой аккаунт на сервере. Проверь, что вошёл с нужного аккаунта и уже присоединился к серверу."
          : "Проверка Discord сейчас недоступна. Попробуй немного позже.");
      }
      setMember(true);
      goTo(resumeReview ? 5 : 2);
      setNotice(resumeReview ? "Участие подтверждено. Проверь ответы и отправь заявку." : "Участие подтверждено. Теперь выбери сервер.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось проверить Discord. Попробуй ещё раз.");
    } finally {
      setChecking(false);
    }
  }, [goTo, resumeReview]);

  useEffect(() => {
    if (!draftReady || membershipResult !== "connected" || handledMembershipReturn.current) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      handledMembershipReturn.current = true;
      window.history.replaceState(window.history.state, "", "/apply");
      void checkMembership(false);
    });
    return () => { active = false; };
  }, [draftReady, membershipResult, checkMembership]);

  async function beginConsent() {
    if (consentInFlight.current || consentBusy) return;
    consentInFlight.current = true;
    setConsentBusy(true);
    setError("");
    try {
      const result = await applyRequest<{ url: string }>({ operation: "CONSENT" });
      if (step > 1 || Object.values(answers).some(Boolean)) {
        try {
          sessionStorage.setItem(storageKey, JSON.stringify({ family, step, answers, member, submissionKey: submissionKey.current, savedAt: Date.now() } satisfies ApplicationDraft));
        } catch {
          throw new Error("Браузер не даёт сохранить ответы перед переходом в Discord. Можно продолжить подачу без дополнительной проверки.");
        }
      }
      window.location.assign(result.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось открыть Discord. Попробуй ещё раз.");
    } finally {
      consentInFlight.current = false;
      setConsentBusy(false);
    }
  }

  async function revokeConsent() {
    setSubmitting(true);
    setError("");
    try {
      await applyRequest({ operation: "REVOKE" });
      await loadApplications();
      setNotice("Согласие отозвано, сохранённые результаты проверки удалены.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось отозвать согласие.");
    } finally {
      setSubmitting(false);
    }
  }

  function collectAnswers(event: FormEvent<HTMLFormElement>, nextStep: number) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form)) as Partial<Answers>;
    const updatedAnswers = { ...answers, ...values };
    if (nextStep === 4) {
      const age = Number(updatedAnswers.oocAge);
      if (!/^\d{1,2}$/.test(updatedAnswers.oocAge) || age < 16 || age > 99) {
        setError("Укажи возраст от 16 до 99 лет.");
        form.querySelector<HTMLInputElement>("#application-oocAge")?.focus();
        return;
      }
    }
    if (nextStep === 5) {
      const parsedAnswers = parseApplicationAnswers(updatedAnswers);
      if (!parsedAnswers) {
        setError("Проверь ответы и ссылку на скриншот — она должна начинаться с http:// или https://.");
        return;
      }
      if (!isValidDiscordApplicationNickname(parsedAnswers)) {
        setError("Игровой никнейм вместе со статиком должен занимать не более 32 символов — это ограничение Discord.");
        return;
      }
    }
    setAnswers(updatedAnswers);
    setError("");
    goTo(nextStep);
  }

  async function submitApplication() {
    if (!draftReady || !family || submissionInFlight.current) return;
    submissionInFlight.current = true;
    setSubmitting(true);
    setError("");
    try {
      const receipt = await applyRequest<{ id: string; replayed: boolean }>({
        operation: "SUBMIT", family, answers, submissionKey: submissionKey.current,
      });
      if (!receipt.id) throw new Error("Сайт не подтвердил отправку. Попробуй ещё раз.");
      submissionKey.current = newSubmissionKey();
      try { sessionStorage.removeItem(storageKey); } catch { /* Submission is already committed. */ }
      setNotice(receipt.replayed ? "Сайт уже получил эту заявку. Её статус — в «Моих заявках»." : "Заявка отправлена. Статус можно посмотреть ниже.");
      setStep(1);
      setFamily("");
      setMember(false);
      setAnswers(emptyAnswers);
      await loadApplications();
      document.getElementById("my-applications")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось подтвердить отправку. Попробуй ещё раз.");
      if (cause instanceof ApplyRequestError && cause.code === "ACTIVE_APPLICATION") await loadApplications();
      if (cause instanceof ApplyRequestError && ["NOT_MEMBER", "MEMBERSHIP_AUTHORIZE"].includes(cause.code ?? "")) { setMember(false); setStep(1); }
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  }

  const currentFamilyApplication = applications.find((application) => application.family === family && pendingStatuses.has(application.status));
  const visibleErrors = error;

  return (
    <div className="ld-ui-flow">
      <div className="ld-ui-flowLayout">
        <section className="ld-ui-flowMain" aria-label="Заявка в LONDO">
          <div className="ld-ui-progressHead">
            <div>
              <p className="ld-ui-kicker">Заявка · шаг {step} из {steps.length}</p>
              <p className="ld-ui-progressCaption">{steps[step - 1]}</p>
            </div>
            <span className="ld-ui-estimatedTime">Займёт около 3 минут</span>
          </div>
          <div className="ld-ui-progressTrack" role="progressbar" aria-label="Прогресс заявки" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step}>
            <span style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
          <ol className="ld-ui-stepList" aria-label="Этапы заявки">
            {steps.map((label, index) => {
              const number = index + 1;
              const complete = number < step;
              const current = number === step;
              return (
                <li className={`ld-ui-stepItem ${current ? "ld-ui-stepCurrent" : ""} ${complete ? "ld-ui-stepComplete" : ""}`} key={label} aria-current={current ? "step" : undefined}>
                  <span className="ld-ui-stepNumber">{complete ? "✓" : number}</span>
                  <span className="ld-ui-stepLabel">{label}</span>
                </li>
              );
            })}
          </ol>

          {visibleErrors && <div className="ld-ui-alertError" role="alert">{visibleErrors}</div>}
          {notice && <div className="ld-ui-alertSuccess" role="status">{notice}</div>}

          <div id="application-step" className="ld-ui-stepContent" tabIndex={-1} aria-live="polite">
            {step === 1 && (
              <section className="ld-ui-stepPanel">
                <p className="ld-ui-stepEyebrow">Начинаем с простого</p>
                <h2 className="ld-ui-stepTitle">Уже в Discord LONDO?</h2>
                <p className="ld-ui-stepDescription">Для заявки достаточно состоять на сервере. Роли, стаж и особые права не нужны — проверим только участие.</p>
                <div className="ld-ui-discordCheck">
                  <span className="ld-ui-discordIcon" aria-hidden="true"><Icon name="discord" size={23} /></span>
                  <div className="ld-ui-discordCopy">
                    <strong>Проверим твой аккаунт</strong>
                    <span>Это займёт несколько секунд. Пароль Discord нам недоступен.</span>
                  </div>
                  {member && <span className="ld-ui-checkBadge">Участие подтверждено</span>}
                </div>
                <button type="button" className="ld-ui-primaryAction" onClick={() => void checkMembership()} disabled={checking} aria-busy={checking}>
                  {checking ? <><span className="ld-ui-spinner" aria-hidden="true" />Проверяем участие…</> : "Проверить и продолжить"}
                  {!checking && <span aria-hidden="true">→</span>}
                </button>
                <p className="ld-ui-privacyNote">Если проверка временно недоступна, это не значит, что тебя нет на сервере. Попробуй ещё раз немного позже.</p>
              </section>
            )}

            {step === 2 && (
              <section className="ld-ui-stepPanel">
                <p className="ld-ui-stepEyebrow">Шаг 2 · выбери направление</p>
                <h2 className="ld-ui-stepTitle">На каком сервере играешь?</h2>
                <p className="ld-ui-stepDescription">Заявки принимаются в семью Londo на сервере Memphis. Подробности — <a href="/about" className="ld-ui-inlineLink">на странице о LONDO</a>.</p>
                <div className="ld-ui-familyChoices">
                  {(["MEMPHIS"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`ld-ui-familyChoice ${family === option ? "ld-ui-familySelected" : ""} ld-ui-memphisChoice`}
                      onClick={() => { setFamily(option); setError(""); }}
                      aria-pressed={family === option}
                    >
                      <FamilyServerIcon family={option} size="large" />
                      <span className="ld-ui-familyChoiceText">
                        <strong>{familyLabel[option]}</strong>
                        <small>Семья LONDO на сервере Memphis</small>
                      </span>
                      <span className="ld-ui-radioMark" aria-hidden="true">{family === option ? "✓" : ""}</span>
                    </button>
                  ))}
                </div>
                {currentFamilyApplication && <p className="ld-ui-inlineNotice">У тебя уже есть активная заявка в <FamilyServerIcon family={currentFamilyApplication.family} size="inline" /> {familyLabel[currentFamilyApplication.family]}. Её статус отображается ниже.</p>}
                <div className="ld-ui-stepActions">
                  <button data-return="step" type="button" className="ld-ui-secondaryAction" onClick={() => goTo(1)}>← Назад</button>
                  {currentFamilyApplication ? (
                    <a className="ld-ui-primaryAction" href="#my-applications">Посмотреть заявку <span aria-hidden="true">↓</span></a>
                  ) : (
                    <button type="button" className="ld-ui-primaryAction" disabled={!family} onClick={() => goTo(3)}>Продолжить <span aria-hidden="true">→</span></button>
                  )}
                </div>
              </section>
            )}

            {step === 3 && (
              <section className="ld-ui-stepPanel">
                <p className="ld-ui-stepEyebrow">Шаг 3 · немного о тебе {family && <>· <FamilyServerIcon family={family} size="inline" /> {familyLabel[family]}</>}</p>
                <h2 className="ld-ui-stepTitle">Как к тебе обращаться?</h2>
                <p className="ld-ui-stepDescription">Укажи игровой ник и возраст вне игры. Команда увидит ответы только для рассмотрения заявки.</p>
                <form className="ld-ui-answerForm" onSubmit={(event) => collectAnswers(event, 4)}>
                  {profileFields.map((field) => {
                    const value = answers[field.key];
                    const isLong = field.key === "joinReason" || field.key === "discoverySource";
                    return (
                      <label className="ld-ui-field" key={field.key} htmlFor={`application-${field.key}`}>
                        <span className="ld-ui-fieldLabel">{field.label}<span className="ld-ui-required">Обязательно</span></span>
                        {isLong ? (
                          <textarea
                            id={`application-${field.key}`}
                            name={field.key}
                            required
                            maxLength={field.max}
                            rows={field.rows}
                            value={value}
                            onChange={(event) => setAnswers((previous) => ({ ...previous, [field.key]: event.target.value }))}
                            placeholder={field.key === "joinReason" ? "Напиши несколько слов о себе и о том, почему тебе близка LONDO…" : "Расскажи, где впервые услышал о LONDO…"}
                            aria-describedby={`${field.key}-hint`}
                          />
                        ) : (
                          <input
                            id={`application-${field.key}`}
                            name={field.key}
                            required
                            maxLength={field.max}
                            value={value}
                            type={field.key === "charactersScreenshotUrl" ? "url" : "text"}
                            min={field.key === "oocAge" ? 16 : undefined}
                            max={field.key === "oocAge" ? 99 : undefined}
                            inputMode={field.key === "oocAge" ? "numeric" : undefined}
                            pattern={field.key === "oocAge" ? "[0-9]{1,2}" : undefined}
                            onChange={(event) => setAnswers((previous) => ({ ...previous, [field.key]: event.target.value }))}
                            placeholder={field.key === "gameNickname" ? "Например, Londo_Family" : field.key === "staticId" ? "Например, 566" : field.key === "oocAge" ? "Например, 18" : "https://…"}
                            aria-describedby={`${field.key}-hint`}
                          />
                        )}
                        <span className="ld-ui-fieldMeta" id={`${field.key}-hint`}>
                          <span>{field.hint}</span>
                          {(isLong || field.key === "charactersScreenshotUrl") && <span>{value.length}/{field.max}</span>}
                        </span>
                      </label>
                    );
                  })}
                  <div className="ld-ui-stepActions">
                    <button data-return="step" type="button" className="ld-ui-secondaryAction" onClick={() => goTo(2)}>← К выбору сервера</button>
                    <button type="submit" className="ld-ui-primaryAction">Продолжить <span aria-hidden="true">→</span></button>
                  </div>
                </form>
              </section>
            )}

            {step === 4 && (
              <section className="ld-ui-stepPanel">
                <p className="ld-ui-stepEyebrow">Шаг 4 · твой интерес к LONDO</p>
                <h2 className="ld-ui-stepTitle">Почему хочешь к нам?</h2>
                <p className="ld-ui-stepDescription">Пара предложений поможет команде понять, что тебе интересно. Здесь нет правильных или неправильных ответов.</p>
                <form className="ld-ui-answerForm" onSubmit={(event) => collectAnswers(event, 5)}>
                  {motivationFields.map((field) => {
                    const value = answers[field.key];
                    const isLong = field.key === "joinReason" || field.key === "discoverySource";
                    return (
                      <label className="ld-ui-field" key={field.key} htmlFor={`application-${field.key}`}>
                        <span className="ld-ui-fieldLabel">{field.label}<span className="ld-ui-required">Обязательно</span></span>
                        {isLong ? (
                          <textarea
                            id={`application-${field.key}`}
                            name={field.key}
                            required
                            maxLength={field.max}
                            rows={field.rows}
                            value={value}
                            onChange={(event) => setAnswers((previous) => ({ ...previous, [field.key]: event.target.value }))}
                            placeholder={field.key === "joinReason" ? "Напиши несколько слов о себе и о том, почему тебе близка LONDO…" : "Расскажи, где впервые услышал о LONDO…"}
                            aria-describedby={`${field.key}-hint`}
                          />
                        ) : (
                          <input
                            id={`application-${field.key}`}
                            name={field.key}
                            required
                            maxLength={field.max}
                            value={value}
                            type="url"
                            onChange={(event) => setAnswers((previous) => ({ ...previous, [field.key]: event.target.value }))}
                            placeholder="https://…"
                            aria-describedby={`${field.key}-hint`}
                          />
                        )}
                        <span className="ld-ui-fieldMeta" id={`${field.key}-hint`}>
                          <span>{field.hint}</span>
                          <span>{value.length}/{field.max}</span>
                        </span>
                      </label>
                    );
                  })}
                  <div className="ld-ui-stepActions">
                    <button data-return="step" type="button" className="ld-ui-secondaryAction" onClick={() => goTo(3)}>← Назад</button>
                    <button type="submit" className="ld-ui-primaryAction">К проверке <span aria-hidden="true">→</span></button>
                  </div>
                </form>
              </section>
            )}

            {step === 5 && family && (
              <section className="ld-ui-stepPanel">
                <p className="ld-ui-stepEyebrow">Шаг 5 · последний перед отправкой</p>
                <h2 className="ld-ui-stepTitle">Проверь заявку</h2>
                <p className="ld-ui-stepDescription">Убедись, что всё указано верно. Если нужно, вернись и измени ответы.</p>
                <dl className="ld-ui-reviewList">
                  <div><dt>Сервер</dt><dd><FamilyServerIcon family={family} size="inline" /> {familyLabel[family]}</dd></div>
                  {fields.map((field) => (
                    <div key={field.key}><dt>{field.label}</dt><dd>{answers[field.key]}</dd></div>
                  ))}
                </dl>
                <div className="ld-ui-reviewPrivacy">После отправки статус появится в разделе «Мои заявки». Команда свяжется с тобой в Discord.</div>
                <div className="ld-ui-stepActions">
                  <button data-return="step" type="button" className="ld-ui-secondaryAction" onClick={() => goTo(4)}>← Изменить ответы</button>
                  <button type="button" className="ld-ui-primaryAction" onClick={() => void submitApplication()} disabled={submitting || !draftReady} aria-busy={submitting}>
                    {submitting ? <><span className="ld-ui-spinner" aria-hidden="true" />Отправляем…</> : "Отправить заявку"}
                  </button>
                </div>
              </section>
            )}
          </div>

          <details className="ld-ui-optionalCheck" open={Boolean(callbackError || consentResult === "granted" || consentResult === "declined")}>
            <summary>
              <span><strong>Дополнительная проверка Discord</strong><small>Необязательно для подачи заявки</small></span>
              <span className="ld-ui-optionalChevron" aria-hidden="true">⌄</span>
            </summary>
            <div className="ld-ui-optionalBody">
              <p>Можно разрешить команде проверить список серверов и роли Discord, чтобы ускорить рассмотрение. Без этого разрешения заявку всё равно можно отправить.</p>
              {needsRoleConsent && <p className="ld-ui-inlineNotice">Разрешение на просмотр ролей истекло — его можно обновить.</p>}
              {callbackError && <p className="ld-ui-alertError" role="alert">{callbackError}</p>}
              {consent === "GRANTED" ? (
                <div className="ld-ui-optionalActions">
                  <span className="ld-ui-checkBadge">Разрешение активно</span>
                  <button type="button" className="ld-ui-textAction" onClick={() => void revokeConsent()} disabled={submitting}>Отозвать разрешение</button>
                </div>
              ) : (
                <button type="button" className="ld-ui-secondaryAction" onClick={() => void beginConsent()} disabled={consentBusy} aria-busy={consentBusy}>
                  {consentBusy ? "Открываем Discord…" : declined ? "Разрешить проверку" : "Подключить проверку"}
                </button>
              )}
              <p className="ld-ui-privacyNote">Если согласие будет предоставлено, проверочные данные хранятся до 30 дней. Разрешение можно отозвать здесь.</p>
            </div>
          </details>
        </section>

      </div>

      <section className="ld-ui-applicationsSection" id="my-applications">
        <div className="ld-ui-applicationsHeading">
          <div><p className="ld-ui-kicker">Твой статус</p><h2>Мои заявки</h2><p className="ld-ui-applicationsIntro">Здесь появятся решения и следующий шаг по каждой заявке.</p></div>
          <button type="button" className="ld-ui-refreshButton" onClick={() => void loadApplications()} disabled={applicationsLoading} aria-label="Обновить список заявок">Обновить</button>
        </div>
        {applicationsLoading ? (
          <div className="ld-ui-listLoading" role="status">Загружаем заявки…</div>
        ) : applicationsError ? (
          <div className="ld-ui-emptyState">
            <p>{applicationsError}</p>
            <button type="button" className="ld-ui-textAction" onClick={() => void loadApplications()}>Попробовать ещё раз</button>
          </div>
        ) : applications.length ? (
          <div className="ld-ui-applicationList">
            {applications.map((application) => {
              const parsed = parseApplicationAnswers(application.answers);
              const statusCopy: Record<string, string> = {
                NEW: "Команда рекрутов рассматривает заявку. Следи за сообщениями в Discord.",
                CALL: application.textUrl || application.voiceUrl ? "Рекрутер пригласил тебя на собеседование. Каналы открыты в Discord." : "Рекрутер пригласил тебя на собеседование. Проверь сообщения в Discord.",
                ACCEPTED: "Заявка одобрена. Проверь Discord — там появится дальнейшая информация.",
                REJECTED: "Решение уже принято. Если появятся вопросы, свяжись с командой рекрутов LONDO в Discord.",
              };
              return (
                <article className="ld-ui-applicationCard" key={application.id}>
                  <div className="ld-ui-applicationTop">
                    <div><span className="ld-ui-applicationFamily"><FamilyServerIcon family={application.family} size="inline" /> {familyLabel[application.family]}</span><p className="ld-ui-applicationDate">Подана {formatApplicationDate(application.createdAt, false)}</p></div>
                    <span className={`ld-ui-applicationStatus ${application.status === "ACCEPTED" ? "ld-ui-statusAccepted" : application.status === "REJECTED" ? "ld-ui-statusRejected" : ""}`}>{applicationStatus[application.status] ?? "На рассмотрении"}</span>
                  </div>
                  <div className="ld-ui-applicationNext"><span className={`ld-ui-nextMark ${application.status === "ACCEPTED" ? "ld-ui-nextAccepted" : ""}`} aria-hidden="true">{application.status === "ACCEPTED" ? "✓" : application.status === "REJECTED" ? "i" : "·"}</span><p>{statusCopy[application.status] ?? "Статус заявки обновится здесь."}</p></div>
                  {application.status === "CALL" && (application.textUrl || application.voiceUrl) && (
                    <div className="ld-ui-interviewLinks">
                      {application.textUrl && <a className="ld-ui-textAction" href={application.textUrl} target="_blank" rel="noopener noreferrer">Открыть чат обзвона ↗</a>}
                      {application.voiceUrl && <a className="ld-ui-textAction" href={application.voiceUrl} target="_blank" rel="noopener noreferrer">Открыть голосовой канал ↗</a>}
                    </div>
                  )}
                  {application.status === "REJECTED" && application.rejectionReason && <p className="ld-ui-decisionReason"><strong>Причина отказа</strong><br />{application.rejectionReason}</p>}
                  {parsed && <p className="ld-ui-applicationNickname">Игровой ник: {parsed.gameNickname} · статик {parsed.staticId}</p>}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="ld-ui-emptyState">
            <span className="ld-ui-emptyMark" aria-hidden="true">↗</span>
            <h3>Заявок пока нет</h3>
            <p>Пройди короткие шаги выше — и здесь появится статус рассмотрения.</p>
          </div>
        )}
      </section>
    </div>
  );
}
