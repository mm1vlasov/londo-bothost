import { BirthdayPicker } from "@/components/profile/birthday-picker";
import { SaveBirthdayButton } from "./save-button";
import { redirect } from "next/navigation";
import { Header } from "@/components/header";
import { getCurrentUser } from "@/lib/auth/session";
import { birthdayTodayIso, safeBirthdayReturnPath } from "@/lib/profile/birthday";
import { saveBirthday } from "./actions";

type Props = { searchParams: Promise<{ error?: string; next?: string }> };

export const dynamic = "force-dynamic";

export default async function BirthdayPage({ searchParams }: Props) {
  const user = await getCurrentUser({ allowIncompleteBirthday: true });
  if (!user) redirect("/");
  const query = await searchParams;
  const next = safeBirthdayReturnPath(query.next);
  const current = user.birthdayYear && user.birthdayMonth && user.birthdayDay
    ? [user.birthdayYear, String(user.birthdayMonth).padStart(2, "0"), String(user.birthdayDay).padStart(2, "0")].join("-")
    : "";

  return <div className="londo-page min-h-screen"><Header user={user} /><main className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6 sm:py-16">
    <section className="londo-card rounded-3xl p-6 sm:p-9">
      <p className="londo-eyebrow">Настройка профиля</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-foreground">{current ? "Изменить дату рождения" : "Когда у тебя день рождения?"}</h1>
      <p className="mt-4 text-sm leading-7 text-muted">Укажи дату рождения, чтобы бот поздравил тебя в Discord и выдал праздничную роль. Дата появится в твоём профиле и составе семьи.</p>
      {query.error === "invalid" && <p role="alert" className="mt-5 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">Проверь дату и попробуй ещё раз.</p>}
      <form action={saveBirthday} className="mt-7 grid gap-5">
        <input type="hidden" name="next" value={next} />
        <BirthdayPicker initial={current} max={birthdayTodayIso()} />
        <SaveBirthdayButton />
      </form>
    </section>
  </main></div>;
}
