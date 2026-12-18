import Link from "next/link";
import { FamilyServerIcon } from "@/components/family-server-icon";
import { Header } from "@/components/header";
import { canManageApplications } from "@/lib/applications/access";
import { FAMILY_COPY } from "@/lib/applications/families";
import { getFamilyApplicationCounts } from "@/lib/applications/data";
import { getCurrentUser } from "@/lib/auth/session";

export default async function ApplicationsPage() {
  const user = await getCurrentUser();

  if (!user || !canManageApplications(user, "MEMPHIS")) {
    return (
      <div className="londo-page min-h-screen">
        <Header user={user} />
        <main className="mx-auto flex w-full max-w-2xl px-4 py-20 sm:px-6">
          <section className="londo-card w-full rounded-[2rem] p-8 text-center">
            <p className="londo-eyebrow">Заявки в семьи</p>
            <h1 className="mt-4 text-3xl font-semibold text-foreground">Доступ ограничен</h1>
            <p className="mt-3 leading-7 text-muted">
              Этот раздел доступен только рекрутерам и администрации.
              {user ? " Обратитесь к администратору для получения роли." : " Войдите через Discord, чтобы продолжить."}
            </p>
            <Link data-return="page" href="/" className="londo-button-ghost mt-7 h-11 px-5">
              Вернуться на главную
            </Link>
          </section>
        </main>
      </div>
    );
  }

  const family = "MEMPHIS";
  const copy = FAMILY_COPY[family]!;
  const counts = await getFamilyApplicationCounts(family);

  return (
    <div className="londo-page min-h-screen">
      <Header user={user} />
      <main className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <p className="londo-eyebrow">Работа с заявками</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">Заявки в семьи</h1>
        <article className="londo-card mt-8 min-w-0 p-4 sm:p-8">
          <div className="flex flex-wrap items-center gap-3">
            <FamilyServerIcon family={family} size="large" />
            <h2 className="text-xl font-semibold sm:text-2xl">{family}</h2>
          </div>
          <p className="mt-5 leading-6 text-muted">{copy.description}</p>
          <dl className="mt-7 grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-inset p-3 sm:p-4"><dt className="text-xs text-muted">Новые</dt><dd className="mt-1 text-2xl font-semibold text-foreground">{counts.newCount}</dd></div>
            <div className="rounded-2xl bg-inset p-3 sm:p-4"><dt className="text-xs text-muted">На обзвоне</dt><dd className="mt-1 text-2xl font-semibold text-foreground">{counts.callCount}</dd></div>
          </dl>
          <Link href={`/applications/${copy.slug}`} className="londo-button mt-7 min-h-11 px-5">Открыть заявки</Link>
        </article>
      </main>
    </div>
  );
}
