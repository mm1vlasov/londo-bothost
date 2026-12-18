import {redirect} from "next/navigation";
import {Header} from "@/components/header";
import {getCurrentUser} from "@/lib/auth/session";
import {canManageRankColors} from "@/lib/rank-appearance/rules";
import {getRankColors} from "@/lib/rank-appearance/service";
import {FAMILY_RANKS} from "@/lib/rank-appearance/catalog";
import {RankColorsEditor} from "./editor";
import {FamilySettingsLayout} from "@/components/family-settings-layout";
import { FAMILY_RANK_METADATA } from "@/lib/rank-appearance/metadata";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await getCurrentUser();
  if (!canManageRankColors(user)) redirect("/dashboard");
  return (
    <div className="londo-page min-h-screen">
      <Header user={user} />
      <FamilySettingsLayout access={user?.effectiveAccess ?? ""} pathname="/settings/rank-colors" />
      <main className="ld-admin-page">
        <header className="londo-admin-heading">
          <h1 className="londo-admin-title">Цвета рангов</h1>
          <p className="londo-admin-description">Цвет каждого ранга применяется на всех страницах LONDO.</p>
        </header>
        {FAMILY_RANKS.length ? (
          <RankColorsEditor initial={await getRankColors()} ranks={FAMILY_RANKS} />
        ) : (
          <section className="ld-ranks-setup">
            <h2>Настройте роли Discord</h2>
            <p>Редактор появится, когда в настройках сайта для каждого ранга будет указан отдельный ID роли Discord.</p>
            <details>
              <summary>Ранги и переменные окружения ({FAMILY_RANK_METADATA.length})</summary>
              <dl>{FAMILY_RANK_METADATA.map(rank => (
                <div key={rank.key}><dt>{rank.label}</dt><dd><code>{rank.envName}</code></dd></div>
              ))}</dl>
            </details>
          </section>
        )}
      </main>
    </div>
  );
}
