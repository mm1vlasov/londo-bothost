"use client";
import {useEffect, useRef, useId, type ReactNode} from "react";

export function ActionDialog({title, busy, onDismiss, children}: {
  title: string; busy: boolean; onDismiss: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("textarea, button[data-cancel]")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="ld-action" aria-labelledby={id}
    onCancel={event => {event.preventDefault(); if (!busy) onDismiss();}}>
    <header><h2 id={id}>{title}</h2>
      <button type="button" aria-label="Закрыть" disabled={busy} onClick={onDismiss}>×</button>
    </header>
    {children}
  </dialog>;
}
