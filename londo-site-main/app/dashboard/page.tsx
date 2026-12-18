import {requireFeaturePage} from "@/lib/permissions/guards";
import Image from "next/image";
import Link from "next/link";
import { Header } from "@/components/header";
import { canAccessFamilySpace } from "@/lib/families/access";

const families = [
  { description: "Открыть панель сервера MEMPHIS", href: "/memphis", logo: "/branding/memphis-server.png", name: "MEMPHIS" },
] as const;

export default async function DashboardPage() {
  const user = await requireFeaturePage("dashboard");

  const visibleFamilies = families.filter(family => canAccessFamilySpace(user, family.name));
  const canChooseFamilies = visibleFamilies.length > 0;

  return (
    <div className="londo-page min-h-screen" data-ui-page="dashboard">
      <Header user={user} />
    <main className="ld-dashboard-main">
      <section className="ld-dashboard-welcome">
        <div>
          <p className="ld-dashboard-eyebrow">Личный кабинет</p>
          <h1>Привет, <span>{user.displayName || user.username}</span></h1>
          <p className="ld-dashboard-welcomeText">{canChooseFamilies ? "Открой сервер, чтобы перейти к составу и заявкам." : "Твои права доступа пока настраиваются. Проверь статус — там будет следующий шаг."}</p>
        </div>
        <Image src="/branding/londo-logo.png" alt="" aria-hidden="true" width={280} height={280} priority sizes="(max-width: 767px) 155px, 250px" className="ld-dashboard-welcomeLogo" />
      </section>

      <section className="ld-dashboard-familySection" aria-labelledby="family-heading">
        <div className="ld-dashboard-sectionHeading">
          <div><h2 id="family-heading">Мои серверы</h2></div>
        </div>
        {canChooseFamilies ? (
          <div className="ld-dashboard-familyList">
            {visibleFamilies.map((family) => (
              <Link key={family.name} href={family.href} className={`ld-dashboard-familyLink ld-dashboard-memphis`}>
                <Image src={family.logo} alt="" width={78} height={78} sizes="78px" className="ld-dashboard-familyLogo" />
                <span className="ld-dashboard-familyDetails"><strong>{family.name}</strong><small>{family.description}</small></span>
                <span className="ld-dashboard-openFamily">Открыть <span aria-hidden="true">↗</span></span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="ld-dashboard-noFamily">
            <div><h3>Доступ к семьям ещё не настроен</h3><p>Открой раздел доступа, чтобы посмотреть свой статус или запросить права.</p></div>
            <Link href="/access" className="ld-dashboard-actionLink">Посмотреть статус <span aria-hidden="true">→</span></Link>
          </div>
        )}
      </section>

      <nav className="ld-dashboard-shortcuts" aria-label="Дополнительные разделы">
        <Link href="/access">Доступ и заявки <span aria-hidden="true">↗</span></Link>
        <Link href="/about">О семье LONDO <span aria-hidden="true">↗</span></Link>
        <Link href="/profile">Мой профиль <span aria-hidden="true">↗</span></Link>
      </nav>
    </main>
    </div>
  );
}
