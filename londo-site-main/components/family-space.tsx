import Link from "next/link";
import Image from "next/image";
import { Header } from "@/components/header";
import type { SessionUser } from "@/lib/auth/session";

import { canUseFeature } from "@/lib/permissions/features";

type Family = "MEMPHIS";
type FamilySpaceProps = {
  applicationsHref: string;
  family: Family;
  stats: { members: number; onLeave: number };
  user: SessionUser;
};

const sections = [
  { title: "Заявки", description: "Новые кандидаты и этапы рассмотрения", category: "ПРИЁМ В СЕМЬЮ", href: "applications", icon: "applications" },
  { title: "Состав", description: "Участники, ранги и активность семьи", category: "УЧАСТНИКИ", href: "roster", icon: "roster" },
  { title: "Отпуск", description: "Заявки и текущие периоды отсутствия", category: "УЧАСТНИКИ", href: "afk", icon: "leave" },
  { title: "Повышения", description: "Заявки на следующий ранг и должности", category: "РАЗВИТИЕ", href: "promotions", icon: "promotions" },
] as const;

function SectionIcon({ name }: { name: "applications" | "roster" | "leave" | "promotions" | "statistics" }) {
  const paths = {
    applications: <><path d="M8 3.75h6l4 4V20a.75.75 0 0 1-.75.75h-9.5A.75.75 0 0 1 7 20V4.5a.75.75 0 0 1 .75-.75Z"/><path d="M14 4v4h4M10 12h5M10 15.5h5"/></>,
    roster: <><circle cx="9" cy="8" r="3"/><path d="M3.75 19v-1.25A4.75 4.75 0 0 1 8.5 13h1a4.75 4.75 0 0 1 4.75 4.75V19M16 5.5a3 3 0 0 1 0 5.75M17 14a4.5 4.5 0 0 1 3.25 4.25V19"/></>,
    leave: <><path d="M12 3.5v8.75l5.25 3.25"/><circle cx="12" cy="12" r="8.5"/></>,
    promotions: <><path d="m4 17 5-5 3 3 7-8"/><path d="M14.5 7H19v4.5"/><path d="M4 20h16"/></>,
    statistics: <><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 6-7"/><path d="M16 6h4v4"/></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

import {reviewKinds} from "@/lib/team/access";
export async function FamilySpace({ applicationsHref, family, stats, user }: FamilySpaceProps) {
  const teams=await reviewKinds(user).catch(()=>[]);
  const baseSections=[...sections,...teams.map(kind=>({
    title:kind==="recruit"?"Заявки на рекрута":"Заявки на медиа",
    description:kind==="recruit"?"Анкеты кандидатов и обзвоны":"Портфолио и заявки авторов",
    href:"team?kind="+kind, icon:"applications" as const
  }))];
  const visibleSections = canUseFeature(user.effectiveAccess, "recruitStatistics")
    ? [...baseSections, { title: "Статистика рекрутов", description: "Вклад рекрутов, обработанные заявки и общий лидерборд.", category: "КОМАНДА", href: "recruit-statistics", icon: "statistics" as const }]
    : baseSections;
  return (
    <div className="londo-page min-h-screen" data-ui-page="family-space" data-family={family.toLowerCase()}>
      <Header user={user} />
      <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="ld-family-space-topbar">
          <Link data-return="page" href="/profile" className="londo-ui-button"><span aria-hidden="true">←</span> Мой профиль</Link>
          <span className="londo-ui-eyebrow">Пространство семьи</span>
        </div>

        <section className="ld-family-space-shell" aria-labelledby="family-title">
          <header className="ld-family-space-hero">
            <div className="ld-family-space-heroCopy">
              <p className="londo-ui-eyebrow">Управление семьёй</p>
              <h1 id="family-title">{family}</h1>
            </div>
            <div className="ld-family-space-familyMark" data-family={family} aria-label={`Сервер ${family}`}>
              <Image
                src={`/branding/${family.toLowerCase()}-server.png`}
                alt={`Логотип ${family}`}
                width={64}
                height={64}
                className="ld-family-space-familyLogo"
                priority
              />
            </div>
          </header>

          <div className="ld-family-space-stats" aria-label="Сводка по семье">
            <div className="ld-family-space-stat"><span>Участники</span><strong>{stats.members}</strong></div>
            <div className="ld-family-space-stat"><span>В отпуске</span><strong>{stats.onLeave}</strong></div>
            <div className="ld-family-space-stat"><span>Разделы</span><strong>{String(visibleSections.length).padStart(2, "0")}</strong></div>
          </div>

          <div className="ld-family-space-sectionHeading">
            <h2>Разделы</h2>
          </div>

          <nav className="ld-family-space-sectionGrid" aria-label={`Разделы семьи Londo на сервере ${family}`}>
            {visibleSections.map((section) => (
              <Link key={section.href} href={section.href === "applications" ? applicationsHref : section.href === "recruit-statistics" ? "/recruit-statistics" : `/${family.toLowerCase()}/${section.href}`} className={`londo-ui-surface ld-family-space-sectionCard`}>
                <span className="ld-family-space-cardIcon"><SectionIcon name={section.icon} /></span>
                <h3>{section.title}</h3>
                <p>{section.description}</p>
                <span className="ld-family-space-cardAction" aria-hidden="true">↗</span>
              </Link>
            ))}
          </nav>
        </section>
      </main>
    </div>
  );
}
