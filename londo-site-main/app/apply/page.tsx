import Image from "next/image";
import Link from "next/link";
import { Header } from "@/components/header";
import { getCurrentUser } from "@/lib/auth/session";
import { ApplyForm } from "@/components/discord-checks/apply-form";

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ consent?: string; membership?: string; family?: string }> }) {
  const user = await getCurrentUser();
  const params = await searchParams;

  return (
    <div className="londo-page min-h-screen">
      <Header user={user} />
      <main className="ld-ui-page">
        <header className="ld-ui-pageIntro">
          <div>
            <p className="ld-ui-pageEyebrow">LONDO · Заявка</p>
            <h1 className="ld-ui-title">Давай знакомиться.</h1>
            <p className="ld-ui-introText">Пять коротких шагов: подтвердить выбор сервера Memphis и рассказать немного о себе. Особые роли в Discord не нужны.</p>
          </div>
          <Link href="/about" className="ld-ui-aboutLink">Познакомиться с LONDO <span aria-hidden="true">↗</span></Link>
        </header>
        {user ? (
          <>
            <section className="ld-ui-accountStrip" aria-label="Вы вошли через Discord">
              {user.avatarUrl ? <Image src={user.avatarUrl} alt="" width={44} height={44} className="ld-ui-accountAvatar" /> : <span className="ld-ui-accountAvatarFallback">{user.displayName.slice(0, 1).toUpperCase()}</span>}
              <div className="ld-ui-accountDetails">
                <span className="ld-ui-accountName">{user.displayName}</span>
                <span className="ld-ui-accountHandle">@{user.username}</span>
              </div>
              <span className="ld-ui-accountConnected"><span aria-hidden="true">✓</span> Discord подключён</span>
            </section>
            <ApplyForm key={user.discordId} accountId={user.discordId} consentResult={params.consent ?? ""} membershipResult={params.membership ?? ""} initialFamily={params.family === "MEMPHIS" ? params.family : ""} />
          </>
        ) : (
          <section className="ld-ui-signInPanel">
            <span className="ld-ui-signInMark" aria-hidden="true">↗</span>
            <div><h2>Сначала подключи Discord</h2><p>Мы проверим только, что ты уже состоишь на сервере LONDO. Роли и дополнительные права не нужны.</p></div>
            <a className="ld-ui-signInButton" href="/api/auth/discord?next=/apply">
              Продолжить через Discord <span aria-hidden="true">→</span>
            </a>
            <p className="ld-ui-signInFootnote">Авторизация безопасна: сайт не получает твой пароль от Discord.</p>
          </section>
        )}
      </main>
    </div>
  );
}
