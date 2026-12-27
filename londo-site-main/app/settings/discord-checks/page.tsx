import {Header} from "@/components/header";
import {requireFeaturePage} from "@/lib/permissions/guards";
import {Watchlist} from "@/components/discord-checks/watchlist";

import {FamilySettingsLayout} from "@/components/family-settings-layout";
export default async function WatchlistPage(){const user=await requireFeaturePage("discordChecks");return <div className="londo-page min-h-screen"><Header user={user}/><FamilySettingsLayout access={user.effectiveAccess} pathname="/settings/discord-checks"/><main className="ld-ui-adminPage ld-admin-page"><header className="londo-admin-heading"><h1 className="londo-admin-title">Проверка Discord</h1><p className="londo-admin-description">Перед подачей заявки в семью Londo на сервере Memphis проверяется участие в выбранных Discord-серверах.</p></header><Watchlist/></main></div>;}
