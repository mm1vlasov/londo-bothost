"use client";

import { ActionDialog } from "@/components/action-dialog";
import { useActionState, useState } from "react";
import { approveAccessRequest, createAccessRequest, rejectAccessRequest } from "@/lib/access/actions";
import { initialAccessActionState } from "@/lib/access/action-state";

export function RequestAccessButton() {
  const [state, action, pending] = useActionState(createAccessRequest, initialAccessActionState);
  return <form action={action} className="mt-6"><button disabled={pending} className="londo-button px-5 py-2.5 text-sm disabled:opacity-60">{pending ? "Проверяем..." : "Запросить доступ"}</button>{state.message ? <p className={`mt-3 text-sm ${state.ok ? "text-emerald-200" : "text-rose-200"}`} role="status">{state.message}</p> : null}</form>;
}

export function AccessRequestActions({ requestId }: { requestId: string }) {
  const [approveState, approveAction, approving] = useActionState(approveAccessRequest, initialAccessActionState);
  const [rejectState, rejectAction, rejecting] = useActionState(rejectAccessRequest, initialAccessActionState);
  const [rejectOpen, setRejectOpen] = useState(false);
  const state = approveState.message ? approveState : rejectState;
  return <div className="inline-flex max-w-full flex-col items-start gap-2" aria-busy={approving || rejecting}>
    <div className="flex flex-wrap gap-2">
      <form action={approveAction}>
        <input type="hidden" name="requestId" value={requestId} />
        <button disabled={approving || rejecting} className="londo-button-success px-4 py-2 text-sm disabled:opacity-60">{approving ? "Проверяем роли…" : "Одобрить"}</button>
      </form>
      <button type="button" disabled={approving || rejecting} onClick={() => setRejectOpen(true)} className="londo-button-danger px-4 py-2 text-sm disabled:opacity-60">Отклонить</button>
    </div>
    {state.message ? <p className={`max-w-md text-sm ${state.ok ? "text-emerald-200" : "text-rose-200"}`} role="status">{state.message}</p> : null}
    {rejectOpen && <ActionDialog title="Отклонить запрос доступа?" busy={rejecting} onDismiss={() => setRejectOpen(false)}>
      <form action={rejectAction}>
        <input type="hidden" name="requestId" value={requestId} />
        <label htmlFor={`reason-${requestId}`}>Причина отклонения</label>
        <textarea id={`reason-${requestId}`} name="reason" placeholder="Укажите причину, от 3 до 1000 символов" required minLength={3} maxLength={1000} rows={4} />
        {!rejectState.ok && rejectState.message && <p role="alert">{rejectState.message}</p>}
        <div className="ld-dialog-actions">
          <button type="button" disabled={rejecting} onClick={() => setRejectOpen(false)} className="londo-ui-button">Отмена</button>
          <button disabled={rejecting} className="londo-button-danger px-4">{rejecting ? "Отклоняем…" : "Отклонить запрос"}</button>
        </div>
      </form>
    </ActionDialog>}
  </div>;
}
