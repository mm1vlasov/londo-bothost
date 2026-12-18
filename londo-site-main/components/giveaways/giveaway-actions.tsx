"use client";
import { useRequestLock } from "@/components/use-request-lock";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function GiveawayActions({ id, status, winners }: { id: string; status: string; winners: Array<{ discordUserId: string; isRerolled: boolean; position: number }> }) {
  const router = useRouter(); const [error, setError] = useState<string | null>(null); const [pending, beginRequest, endRequest] = useRequestLock(); const [finishOpen, setFinishOpen] = useState(false); const [rerollOpen, setRerollOpen] = useState(false); const [deleteOpen, setDeleteOpen] = useState(false); const activeWinners = winners.filter((winner) => !winner.isRerolled);
  useEffect(() => {
    if (status !== "PUBLISHING") return;
    const timer = window.setInterval(() => router.refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [status, router]);

  async function mutate(action: "start" | "finish" | "cancel" | "reroll" | "delete", position?: number) {
    if (!beginRequest(action)) return;
    setError(null);
    try {
      const expectedWinnerId = activeWinners.find(winner => winner.position === position)?.discordUserId;
      const response = await fetch(action === "delete" ? `/api/giveaways/${id}` : `/api/giveaways/${id}/${action}`, {
        method: action === "delete" ? "DELETE" : "POST", headers: { "content-type": "application/json" },
        body: action === "reroll" ? JSON.stringify({ position, expectedWinnerId }) : undefined,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Действие не выполнено.");
      if (action === "delete") { router.push("/giveaways"); return; }
      setRerollOpen(false); setFinishOpen(false); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Проверьте соединение и повторите действие."); }
    finally { endRequest(); }
  }
  return <div className="mt-6 flex flex-wrap gap-3">
    {["DRAFT", "SCHEDULED"].includes(status) ? <button disabled={pending} onClick={() => mutate("start")} className="londo-button h-10 px-4">Запустить</button> : null}
    {status === "ACTIVE" ? <button disabled={pending} onClick={() => setFinishOpen(true)} className="londo-button h-10 px-4">Завершить досрочно</button> : null}
    {["DRAFT", "SCHEDULED", "PUBLISHING", "ACTIVE"].includes(status) ? <button disabled={pending} onClick={() => mutate("cancel")} className="londo-button-ghost h-10 px-4 text-rose-200">Отменить розыгрыш</button> : null}
    {status === "ENDED" && activeWinners.length ? <button disabled={pending} onClick={() => setRerollOpen(true)} className="londo-button-ghost h-10 px-4">Перевыбрать победителя</button> : null}
    {["DRAFT", "CANCELLED", "ENDED"].includes(status) ? <button disabled={pending} onClick={() => setDeleteOpen(true)} className="inline-flex h-10 items-center justify-center rounded-full border border-rose-400/40 px-4 text-sm font-semibold text-rose-200 hover:bg-rose-400/10">Удалить розыгрыш</button> : null}
    {error ? <p className="basis-full text-sm text-rose-200">{error}</p> : null}
    {finishOpen ? <div role="dialog" aria-modal="true" aria-labelledby="finish-giveaway-title" className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4"><section className="londo-card w-full max-w-md rounded-[2rem] p-6"><h2 id="finish-giveaway-title" className="text-xl font-bold">Завершить розыгрыш досрочно?</h2><p className="mt-3 text-sm leading-6 text-muted">Будут выбраны победители среди текущих участников. Изменить результат будет нельзя.</p><div className="ld-dialog-actions mt-6 flex gap-3"><button disabled={pending} onClick={() => setFinishOpen(false)} className="londo-button-ghost h-10 px-4">Отмена</button><button disabled={pending} onClick={() => void mutate("finish")} className="londo-button h-10 px-4">Завершить</button></div></section></div> : null}
    {rerollOpen ? <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4"><section className="londo-card w-full max-w-md rounded-[2rem] p-6"><h2 className="text-xl font-bold">Перевыбрать победителя</h2><p className="mt-2 text-sm text-muted">Выберите текущую позицию победителя.</p><div className="mt-5 grid gap-2">{activeWinners.map((winner) => <button key={winner.position} disabled={pending} onClick={() => void mutate("reroll", winner.position)} className="londo-button-ghost h-11 px-4 text-left">Победитель #{winner.position} — {winner.discordUserId}</button>)}</div><button onClick={() => setRerollOpen(false)} className="ld-dialog-actions mt-5 text-sm text-muted hover:text-foreground">Отмена</button></section></div> : null}
    {deleteOpen ? <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4"><section className="londo-card w-full max-w-md rounded-[2rem] p-6"><h2 className="text-xl font-bold">Удалить розыгрыш?</h2><p className="mt-3 text-sm leading-6 text-muted">Это действие удалит розыгрыш и связанную историю с сайта. Отменить действие будет нельзя.</p><div className="ld-dialog-actions mt-6 flex gap-3"><button onClick={() => setDeleteOpen(false)} className="londo-button-ghost h-10 px-4">Отмена</button><button disabled={pending} onClick={() => void mutate("delete")} className="inline-flex h-10 items-center justify-center rounded-full bg-rose-500 px-4 text-sm font-bold text-foreground">Удалить</button></div></section></div> : null}
  </div>;
}
